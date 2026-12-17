"use server";

import { requireVerifiedUser } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { checkRateLimit } from "@/lib/rate-limit";
import { isUniqueConstraintError } from "@/lib/prisma-errors";
import { isBlockedEitherWay } from "@/lib/blocks";
import {
  gameMatchInviteSchema,
  gameMatchListSchema,
  gameMatchMoveSchema,
  gameMatchOpponentsSchema,
  gameMatchRefSchema,
  gameMatchRespondSchema,
} from "@/lib/validations";
import {
  MATCH_INVITE_TTL_MS,
  MATCH_MAX_OPEN_INVITES,
  decideMove,
  matchPairKey,
  matchPlayerOf,
  opponentOf,
  seenWriteDue,
  type MatchError,
  type MatchGame,
  type MoveRefusal,
  type MatchPerson,
  type MatchSpaceView,
  type MatchView,
} from "@/lib/games/matches";
import {
  countOpenInvitesFrom,
  deleteInviteNotifications,
  endUnavailableMatch,
  listMatchesFor,
  listOpponentsFor,
  listSpacesFor,
  loadMatch,
  lockedPeerIds,
  markMatchNotificationsRead,
  markMatchSeen,
  matchContext,
  memberOfSpace,
  notifyMatchInvite,
  notifyMatchTurn,
  pairPlayable,
  settleLapsedMatch,
  signalPlayers,
  spaceOfMatch,
  viewOf,
} from "@/lib/games/matches-data";
import { newWordTilesMatchSecret } from "@/lib/games/word-tiles/match-random";

// Shared Games hub matches (Phase 3: Four in a Row head-to-head; Phase 4: Chess on the same actions; rules and framing src/lib/games/matches.ts, server
// half src/lib/games/matches-data.ts). Every action re-derives the player from the session first (requireVerifiedUser:
// never a guest, never an unverified or inactive account), validates its input with Zod, then applies its limiter, and
// decides everything on the server: who the two players are, which disc each has, whose turn it is, whether a column is
// legal and whether the game is over (the same pure rules as the board, four/rules.ts and chess/rules.ts through
// matches.ts MATCH_RULES). On every action that touches
// a match the two must still be able to play each other in the match's space (pairPlayable: both still members, no
// block either way, both accounts active and verified); if not, the match ends with no result and the answer is
// "unavailable". A match with a hidden-chat peer answers "hidden_locked" until the PIN unlock is live. Moves are
// written guarded on the move count the player's board showed (optimistic concurrency): a double tap or a stale board
// gets "stale" and reloads. Browsers get MatchView only (two names, a space name, the moves): never a User row.
// Matches never change anyone's solo levels (GameProgress), and nothing ranks, totals or compares anyone.
// Word Tiles (Phase 6) keeps hidden information on the server: the invite is created with a random secret its bag comes
// from (word-tiles/match-random.ts), every move is checked against the dictionary here, and each player's view carries
// only their own rack and the bag's count (matches.ts buildMatchView). A refused word answers illegal_move with the
// rule broken and the words that aren't in the word list; the player keeps their turn.

type Result<T = object> = ({ error: null } & T) | { error: MatchError; matchId?: string; refusal?: MoveRefusal };

/**
 * A match `userId` plays in, as it is now (a lapse applied), or an error. Across a block either way it doesn't exist
 * for them (blockUser already ended it); with a hidden-chat peer it stays behind the PIN.
 */
async function playerMatch(userId: string, matchId: string, now: Date) {
  const found = await loadMatch(matchId);
  if (!found || !matchPlayerOf(found, userId)) return { error: "not_found" as const };
  const otherId = opponentOf(found, userId);
  if (await isBlockedEitherWay(userId, otherId)) return { error: "not_found" as const };
  if ((await lockedPeerIds(userId)).has(otherId)) return { error: "hidden_locked" as const };
  const match = await settleLapsedMatch(found, now);
  return { error: null, match };
}

/** The view of `matchId` for `userId` (after a write), or not_found. */
async function freshView(matchId: string, userId: string): Promise<Result<{ match: MatchView }>> {
  const match = await loadMatch(matchId);
  const view = match ? viewOf(match, userId) : null;
  return view ? { error: null, match: view } : { error: "not_found" };
}

/** The hub's list: this person's open invites and matches and their most recent finished ones (of one game if asked). */
export async function getGameMatches(input: { game?: MatchGame } = {}): Promise<Result<{ matches: MatchView[] }>> {
  const user = await requireVerifiedUser();
  const parsed = gameMatchListSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameMatchRead", user.id))) return { error: "rate_limited" };
  return { error: null, matches: await listMatchesFor(user.id, new Date(), parsed.data.game) };
}

/**
 * One match, for its board. Looking at it counts as seeing it: the player's last-seen time is written (throttled), so
 * the other player's moves aren't pushed to them while they watch, and their bell rows about it are marked read.
 */
export async function getGameMatch(input: { matchId: string }): Promise<Result<{ match: MatchView }>> {
  const user = await requireVerifiedUser();
  const parsed = gameMatchRefSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameMatchRead", user.id))) return { error: "rate_limited" };
  const now = new Date();
  const found = await playerMatch(user.id, parsed.data.matchId, now);
  if (found.error) return { error: found.error };
  const { match } = found;
  const seenAt = match.inviterId === user.id ? match.inviterSeenAt : match.inviteeSeenAt;
  if (seenWriteDue(seenAt, now)) await markMatchSeen(match, user.id, now);
  await markMatchNotificationsRead(match.id, user.id);
  const view = viewOf(match, user.id);
  return view ? { error: null, match: view } : { error: "not_found" };
}

/** The Circles and Collabs this person can start a match in. */
export async function getMatchSpaces(): Promise<Result<{ spaces: MatchSpaceView[] }>> {
  const user = await requireVerifiedUser();
  if (!(await checkRateLimit("gameMatchRead", user.id))) return { error: "rate_limited" };
  return { error: null, spaces: await listSpacesFor(user.id) };
}

/** Members of a space the viewer belongs to whom they could invite (searchable by name or username). */
export async function searchMatchOpponents(input: {
  space: { kind: "CIRCLE" | "COLLAB"; id: string };
  query?: string;
}): Promise<Result<{ people: MatchPerson[] }>> {
  const user = await requireVerifiedUser();
  const parsed = gameMatchOpponentsSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameMatchRead", user.id))) return { error: "rate_limited" };
  if (!(await memberOfSpace(user.id, parsed.data.space))) return { error: "unavailable" };
  return { error: null, people: await listOpponentsFor(user, parsed.data.space, parsed.data.query) };
}

/**
 * Invites a member of a shared Circle or Collab to a match. Refused for oneself, anyone the two can't play (see the
 * header: one generic "unavailable"), a hidden-chat peer while locked, too many unanswered invites, or a pair that
 * already has an open match of this game (already_open, with its id when the inviter may open it). The invitee gets a
 * bell row and a push (matches-data notifyMatchInvite); the invite expires unanswered after MATCH_INVITE_TTL_MS.
 */
export async function inviteToMatch(input: {
  game: MatchGame;
  space: { kind: "CIRCLE" | "COLLAB"; id: string };
  inviteeId: string;
}): Promise<Result<{ matchId: string }>> {
  const user = await requireVerifiedUser();
  const parsed = gameMatchInviteSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { game, space, inviteeId } = parsed.data;
  if (inviteeId === user.id) return { error: "self" };
  if (!(await checkRateLimit("gameMatchInvite", user.id))) return { error: "rate_limited" };
  if (!(await pairPlayable(user, inviteeId, space))) return { error: "unavailable" };
  if ((await lockedPeerIds(user.id)).has(inviteeId)) return { error: "hidden_locked" };
  if ((await countOpenInvitesFrom(user.id)) >= MATCH_MAX_OPEN_INVITES) return { error: "too_many_invites" };
  if (!(await checkRateLimit("gameMatchInvitePair", `${user.id}:${inviteeId}`))) return { error: "rate_limited" };

  const openPairKey = matchPairKey(game, user.id, inviteeId);
  const now = new Date();
  let matchId: string;
  try {
    const created = await prisma.gameMatch.create({
      data: {
        gameKey: game,
        spaceKind: space.kind,
        circleId: space.kind === "CIRCLE" ? space.id : null,
        collabId: space.kind === "COLLAB" ? space.id : null,
        inviterId: user.id,
        inviteeId,
        firstMoverId: inviteeId,
        openPairKey,
        inviteExpiresAt: new Date(now.getTime() + MATCH_INVITE_TTL_MS),
        inviterSeenAt: now,
        ...(game === "wordTiles" ? { secretSeed: newWordTilesMatchSecret() } : {}),
      },
      select: { id: true },
    });
    matchId = created.id;
  } catch (err) {
    // The two already have an open match of this game (or are inviting each other at this moment): the unique
    // openPairKey let exactly one through.
    if (!isUniqueConstraintError(err)) throw err;
    const open = await prisma.gameMatch.findUnique({ where: { openPairKey }, select: { id: true } });
    return { error: "already_open", ...(open ? { matchId: open.id } : {}) };
  }
  await notifyMatchInvite(matchId, { id: user.id, name: user.name }, inviteeId);
  await signalPlayers([user.id, inviteeId]);
  return { error: null, matchId };
}

/**
 * The invitee accepts (the match starts; they have the first disc and move first) or declines. Accepting re-checks
 * that the two can still play in that space; if not, the invite is cancelled and the answer is "unavailable".
 */
export async function respondToMatchInvite(input: { matchId: string; accept: boolean }): Promise<Result<{ match: MatchView }>> {
  const user = await requireVerifiedUser();
  const parsed = gameMatchRespondSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameMatchManage", user.id))) return { error: "rate_limited" };
  const now = new Date();
  const found = await playerMatch(user.id, parsed.data.matchId, now);
  if (found.error) return { error: found.error };
  const { match } = found;
  if (match.inviteeId !== user.id) return { error: "not_found" };
  if (match.status === "EXPIRED") return { error: "expired" };
  if (match.status !== "INVITED") return { error: "stale" };
  if (parsed.data.accept) {
    const space = spaceOfMatch(match);
    if (!space || !(await pairPlayable(user, match.inviterId, space))) {
      await endUnavailableMatch(match, now);
      return { error: "unavailable" };
    }
  }
  const updated = await prisma.gameMatch.updateMany({
    where: { id: match.id, status: "INVITED" },
    data: parsed.data.accept
      ? { status: "ACTIVE", respondedAt: now, inviteeSeenAt: now }
      : { status: "DECLINED", respondedAt: now, finishedAt: now, openPairKey: null },
  });
  if (updated.count === 0) return { error: "stale" };
  await markMatchNotificationsRead(match.id, user.id);
  await signalPlayers([match.inviterId, match.inviteeId]);
  return freshView(match.id, user.id);
}

/** The inviter takes back an invite that hasn't been answered (the invitee's bell row is deleted). */
export async function cancelMatchInvite(input: { matchId: string }): Promise<Result> {
  const user = await requireVerifiedUser();
  const parsed = gameMatchRefSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameMatchManage", user.id))) return { error: "rate_limited" };
  const now = new Date();
  const found = await playerMatch(user.id, parsed.data.matchId, now);
  if (found.error) return { error: found.error };
  const { match } = found;
  if (match.inviterId !== user.id) return { error: "not_found" };
  if (match.status !== "INVITED") return { error: "stale" };
  const updated = await prisma.gameMatch.updateMany({
    where: { id: match.id, status: "INVITED" },
    data: { status: "CANCELLED", finishedAt: now, openPairKey: null },
  });
  if (updated.count === 0) return { error: "stale" };
  await deleteInviteNotifications(match.id, match.inviteeId);
  await signalPlayers([match.inviterId, match.inviteeId]);
  return { error: null };
}

/**
 * Plays the player's move: a disc into `column` (Four in a Row) or a UCI `move` (Chess; exactly one of the two). Checked
 * with the board's own rules (decideMove: their turn, a legal move of the match's game, the game not over) against the
 * stored moves, then written guarded on `expectedMoveCount` (the count their board showed): a double tap, a second
 * device or a stale board loses and gets "stale". A move that ends the game (four in a row, checkmate, a full board or
 * any chess draw) finishes the match with that result. The other player is told (matches-data notifyMatchTurn: a bell
 * row, and a push only when they aren't looking at the match). There is no takeback.
 */
export async function playMatchMove(input: {
  matchId: string;
  column?: number;
  move?: string;
  expectedMoveCount: number;
}): Promise<Result<{ match: MatchView }>> {
  const user = await requireVerifiedUser();
  const parsed = gameMatchMoveSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameMatchMove", user.id))) return { error: "rate_limited" };
  const now = new Date();
  const found = await playerMatch(user.id, parsed.data.matchId, now);
  if (found.error) return { error: found.error };
  const { match } = found;
  const decision = decideMove(match, user.id, parsed.data.move ?? parsed.data.column!, parsed.data.expectedMoveCount, matchContext(match));
  if (!decision.ok) return { error: decision.error, ...(decision.refusal ? { refusal: decision.refusal } : {}) };
  const otherId = opponentOf(match, user.id);
  const space = spaceOfMatch(match);
  if (!space || !(await pairPlayable(user, otherId, space))) {
    await endUnavailableMatch(match, now);
    return { error: "unavailable" };
  }
  const mySeen = match.inviterId === user.id ? { inviterSeenAt: now } : { inviteeSeenAt: now };
  const finished = decision.finished
    ? { status: "FINISHED" as const, endReason: decision.finished.endReason, winnerId: decision.finished.winnerId, openPairKey: null, finishedAt: now }
    : {};
  const updated = await prisma.gameMatch.updateMany({
    where: { id: match.id, status: "ACTIVE", moveCount: parsed.data.expectedMoveCount },
    data: {
      moves: decision.moves,
      moveCount: decision.moveCount,
      lastMoveAt: now,
      ...mySeen,
      ...finished,
    },
  });
  if (updated.count === 0) return { error: "stale" };
  const otherSeenAt = match.inviterId === otherId ? match.inviterSeenAt : match.inviteeSeenAt;
  await notifyMatchTurn(match.id, { id: user.id, name: user.name }, otherId, otherSeenAt, now);
  await signalPlayers([user.id, otherId]);
  return freshView(match.id, user.id);
}

/** A player resigns an active match: it finishes, and this game goes to the other player. Nobody is notified. */
export async function resignMatch(input: { matchId: string }): Promise<Result<{ match: MatchView }>> {
  const user = await requireVerifiedUser();
  const parsed = gameMatchRefSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameMatchManage", user.id))) return { error: "rate_limited" };
  const now = new Date();
  const found = await playerMatch(user.id, parsed.data.matchId, now);
  if (found.error) return { error: found.error };
  const { match } = found;
  if (match.status !== "ACTIVE") return { error: match.status === "INVITED" ? "not_invited" : "finished" };
  const updated = await prisma.gameMatch.updateMany({
    where: { id: match.id, status: "ACTIVE" },
    data: { status: "FINISHED", endReason: "RESIGNED", winnerId: opponentOf(match, user.id), openPairKey: null, finishedAt: now },
  });
  if (updated.count === 0) return { error: "stale" };
  await signalPlayers([match.inviterId, match.inviteeId]);
  return freshView(match.id, user.id);
}
