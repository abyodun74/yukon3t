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
  firstMoverOf,
  isMatchGame,
  matchMoveNotice,
  matchPairKey,
  matchResignedNotice,
  matchPlayerOf,
  moveHandsOver,
  moveLevelStale,
  needsMatchSecret,
  opponentOf,
  playAgainAllowed,
  playAgainFirstMover,
  seenWriteDue,
  type MatchError,
  type MatchGame,
  type MatchRow,
  type MoveRefusal,
  type MatchPerson,
  type MatchSpaceView,
  type MatchView,
} from "@/lib/games/matches";
import {
  countOpenInvitesFrom,
  deleteInviteNotifications,
  endUnavailableMatch,
  findRematch,
  listConnectionOpponentsFor,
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
  seriesStateOf,
  venueOfMatch,
  viewWithPlayAgain,
  type MatchVenue,
} from "@/lib/games/matches-data";
import { SERIES_BEST_OF, nextSeriesGame, seriesNextFirstMover, type SeriesState } from "@/lib/games/match-series";
import { newMatchSecret } from "@/lib/games/match-random";
import type { GameDifficulty } from "@/lib/games/progress";
import { BOWLING_QUICK_LEVEL, type BowlingMatchFormat } from "@/lib/games/bowling/format";

// Shared Games hub matches (Phase 3: Four in a Row head-to-head; Phase 4: Chess on the same actions; rules and framing src/lib/games/matches.ts, server
// half src/lib/games/matches-data.ts). Every action re-derives the player from the session first (requireVerifiedUser:
// never a guest, never an unverified or inactive account), validates its input with Zod, then applies its limiter, and
// decides everything on the server: who the two players are, which disc each has, whose turn it is, whether a column is
// legal and whether the game is over (the same pure rules as the board, four/rules.ts and chess/rules.ts through
// matches.ts MATCH_RULES). On every action that touches
// a match the two must still be able to play each other in the match's space (pairPlayable: both still members, or for a
// CONNECTION match still connected, no block either way, both accounts active and verified); if not, the match ends with no result and the answer is
// "unavailable". A match with a hidden-chat peer answers "hidden_locked" until the PIN unlock is live. Moves are
// written guarded on the move count the player's board showed (optimistic concurrency): a double tap or a stale board
// gets "stale" and reloads. Browsers get MatchView only (two names, a space name, the moves): never a User row.
// Matches never change anyone's solo levels (GameProgress), and nothing ranks, totals or compares anyone (a best of
// three only counts the games of that one series, worked out when shown).
// Word Tiles (Phase 6) keeps hidden information on the server: the invite is created with a random secret its bag comes
// from (word-tiles/match-random.ts), every move is checked against the dictionary here, and each player's view carries
// only their own rack and the bag's count (matches.ts buildMatchView). A refused word answers illegal_move with the
// rule broken and the words that aren't in the word list; the player keeps their turn.
// Bowling online (part 1, bowling/match.ts) is created with a secret too (needsMatchSecret: a NEW one for every match,
// Play again and Next game included): a move is one aimed throw, which the server releases with a wobble drawn from
// that secret and plays through the physics, so the pins are the server's. A player bowls their whole frame; the other
// player is told only when the turn passes to them or the game ends (moveHandsOver), never after ball 1 of a frame.
// A Bowling invite may be a Quick game instead (format "quick", stored as level BOWLING_QUICK_LEVEL; never a best of
// three): three throws each, alternating, so every throw tells the other player; Play again keeps the format (it copies
// the level), and a Quick game is never part of a series, so no Next game ever starts from one.
// Play again (matches.ts "Play again"): playAgain starts a new match of a finished one (a real result) with the same
// person, game, space and level, as an ordinary invite from the one who asks under the same invite limits; the first
// move alternates. Exactly one play-again match stands per finished match: a second tap, the other device or the other
// player asking at the same moment get that one (the other player's ask accepts it), never a second row.
// Levels (Phase E): a Tic-Tac-Toe invite may carry a level, its board (matches.ts tttVariantOf; none = the Expert 5 x 5
// board as before); Play again and a Next game copy it, and a move on a Beginner or Intermediate match (a board smaller
// than 5 x 5) must send the same level or it is "stale" (moveLevelStale), so a tab built before levels can't put a mark
// on the wrong square; an Expert or no-level match is the 5 x 5 board an old tab draws and takes any move as before.
// Best of three (Phase D, match-series.ts): inviteToMatch with bestOf 3 makes the first game of a series; playAgain on
// a game of a series that isn't over starts its next game at once ("Next game", no invite), and after the series it
// invites to a new one. The series' tally is worked out from its games on every read, never stored.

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

/**
 * Just accepted (by the invitee, `accepter`): when the inviter has the first move (a play-again match, see
 * matches.ts), they are told so on the turn notice ("<name> accepted your game invite: you go first", notifyMatchTurn's
 * game_accepted_you_first variant: their Game notifications switch, the push only when they aren't looking, the neutral
 * push for a hidden chat). When the accepter moves first (every ordinary invite) nobody else needs telling.
 */
async function notifyInviterFirst(
  match: Pick<MatchRow, "id" | "inviterId" | "inviteeId" | "firstMoverId" | "inviterSeenAt">,
  accepter: { id: string; name: string | null },
  now: Date,
) {
  if (firstMoverOf(match) !== match.inviterId) return;
  await notifyMatchTurn(match.id, { id: accepter.id, name: accepter.name }, match.inviterId, match.inviterSeenAt, now, {
    kind: "game_accepted_you_first",
  });
}

/** The view of `matchId` for `userId` (after a write), or not_found. */
async function freshView(matchId: string, userId: string): Promise<Result<{ match: MatchView }>> {
  const match = await loadMatch(matchId);
  const view = match ? await viewWithPlayAgain(match, userId, new Date()) : null;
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
  const view = await viewWithPlayAgain(match, user.id, now);
  return view ? { error: null, match: view } : { error: "not_found" };
}

/** The Circles and Collabs this person can start a match in. */
export async function getMatchSpaces(): Promise<Result<{ spaces: MatchSpaceView[] }>> {
  const user = await requireVerifiedUser();
  if (!(await checkRateLimit("gameMatchRead", user.id))) return { error: "rate_limited" };
  return { error: null, spaces: await listSpacesFor(user.id) };
}

/**
 * Whom the viewer could invite (searchable by name or username): members of a space the viewer belongs to, or (Phase C,
 * CONNECTION) the viewer's own accepted connections.
 */
export async function searchMatchOpponents(input: {
  space: { kind: "CIRCLE" | "COLLAB"; id: string } | { kind: "CONNECTION" };
  query?: string;
}): Promise<Result<{ people: MatchPerson[] }>> {
  const user = await requireVerifiedUser();
  const parsed = gameMatchOpponentsSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameMatchRead", user.id))) return { error: "rate_limited" };
  const { space, query } = parsed.data;
  if (space.kind === "CONNECTION") return { error: null, people: await listConnectionOpponentsFor(user, query) };
  if (!(await memberOfSpace(user.id, space))) return { error: "unavailable" };
  return { error: null, people: await listOpponentsFor(user, space, query) };
}

/**
 * Invites a member of a shared Circle or Collab, or (Phase C, CONNECTION) an accepted connection, to a match. Refused for oneself, anyone the two can't play (see the
 * header: one generic "unavailable"), a hidden-chat peer while locked, too many unanswered invites, or a pair that
 * already has an open match of this game (already_open, with its id when the inviter may open it). The invitee gets a
 * bell row and a push (matches-data notifyMatchInvite); the invite expires unanswered after MATCH_INVITE_TTL_MS.
 * `bestOf` 3 (Phase D) makes it the first game of a best of three (seriesGame 1); left out, or 1, it is a single game
 * exactly as before. Bowling's `format` "quick" (a Quick game, always a single game) is stored as the row's level
 * BOWLING_QUICK_LEVEL; "full" or none writes exactly what a Bowling invite always wrote (no level).
 */
export async function inviteToMatch(input: {
  game: MatchGame;
  space: { kind: "CIRCLE" | "COLLAB"; id: string } | { kind: "CONNECTION" };
  inviteeId: string;
  bestOf?: 1 | 3;
  level?: GameDifficulty;
  format?: BowlingMatchFormat;
}): Promise<Result<{ matchId: string }>> {
  const user = await requireVerifiedUser();
  const parsed = gameMatchInviteSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { game, space, inviteeId, bestOf, level } = parsed.data;
  const quick = parsed.data.format === "quick";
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
        ...(needsMatchSecret(game) ? { secretSeed: newMatchSecret() } : {}),
        ...(bestOf === SERIES_BEST_OF ? { seriesGame: 1 } : {}),
        ...(level ? { level } : {}),
        ...(quick ? { level: BOWLING_QUICK_LEVEL } : {}),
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
    const space = venueOfMatch(match);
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
  if (parsed.data.accept) await notifyInviterFirst(match, user, now);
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
 * device or a stale board loses and gets "stale". A move that ends the game (a line, checkmate, a full board or
 * any chess draw) finishes the match with that result. The other player is told (matches-data notifyMatchTurn: a bell
 * row, and a push only when they aren't looking at the match), worded for the game and, on the last move, how it ended
 * for them (matchMoveNotice); in Bowling only once the turn passes to them or the game ends (moveHandsOver: a player
 * bowls their whole frame). There is no takeback.
 */
export async function playMatchMove(input: {
  matchId: string;
  column?: number;
  move?: string;
  expectedMoveCount: number;
  level?: GameDifficulty;
}): Promise<Result<{ match: MatchView }>> {
  const user = await requireVerifiedUser();
  const parsed = gameMatchMoveSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameMatchMove", user.id))) return { error: "rate_limited" };
  const now = new Date();
  const found = await playerMatch(user.id, parsed.data.matchId, now);
  if (found.error) return { error: found.error };
  const { match } = found;
  // A Tic-Tac-Toe match on a 3 x 3 or 4 x 4 board only takes a move from a screen showing that level (an older tab draws 5 x 5).
  if (moveLevelStale(match, parsed.data.level)) return { error: "stale" };
  const decision = decideMove(match, user.id, parsed.data.move ?? parsed.data.column!, parsed.data.expectedMoveCount, matchContext(match));
  if (!decision.ok) return { error: decision.error, ...(decision.refusal ? { refusal: decision.refusal } : {}) };
  const otherId = opponentOf(match, user.id);
  const space = venueOfMatch(match);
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
  if (moveHandsOver(match, user.id, decision, matchContext(match))) {
    const otherSeenAt = match.inviterId === otherId ? match.inviterSeenAt : match.inviteeSeenAt;
    await notifyMatchTurn(
      match.id,
      { id: user.id, name: user.name },
      otherId,
      otherSeenAt,
      now,
      matchMoveNotice(match.gameKey, user.id, otherId, decision.finished, match.level),
    );
  }
  await signalPlayers([user.id, otherId]);
  return freshView(match.id, user.id);
}

/**
 * A player resigns an active match: it finishes, and this game goes to the other player, who is told on their turn row
 * (notifyMatchTurn with matchResignedNotice: "<name> resigned your game of Chess: it's yours"; their Game notifications
 * switch, the neutral push for a hidden chat, the unread turn row replaced). Only the resign that wins the guarded write
 * notifies, so a double tap or a race sends at most one notice; the resigner is told nothing.
 */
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
  const otherId = opponentOf(match, user.id);
  const updated = await prisma.gameMatch.updateMany({
    where: { id: match.id, status: "ACTIVE" },
    data: { status: "FINISHED", endReason: "RESIGNED", winnerId: otherId, openPairKey: null, finishedAt: now },
  });
  if (updated.count === 0) return { error: "stale" };
  const notice = matchResignedNotice(match.gameKey);
  if (notice) {
    const otherSeenAt = match.inviterId === otherId ? match.inviterSeenAt : match.inviteeSeenAt;
    await notifyMatchTurn(match.id, { id: user.id, name: user.name }, otherId, otherSeenAt, now, notice);
  }
  await signalPlayers([match.inviterId, match.inviteeId]);
  return freshView(match.id, user.id);
}

type StandingRematch = NonNullable<Awaited<ReturnType<typeof findRematch>>>;

/**
 * Answers "Play again" when finished match `previousId` already has a standing play-again match: an invite the other
 * player sent is accepted (exactly as respondToMatchInvite accepts: the pair re-checked, the update guarded on INVITED,
 * the caller's bell rows read, both signalled); anything else (the caller's own invite, a game being played or played)
 * is simply that match.
 */
async function answerRematch(
  user: { id: string; name: string | null; isAppReviewDemo: boolean },
  previousId: string,
  rematch: StandingRematch,
  now: Date,
): Promise<Result<{ matchId: string }>> {
  if (rematch.status !== "INVITED" || rematch.inviteeId !== user.id) return { error: null, matchId: rematch.id };
  const space = venueOfMatch(rematch);
  if (!space || !(await pairPlayable(user, rematch.inviterId, space))) {
    await endUnavailableMatch(rematch, now);
    return { error: "unavailable" };
  }
  const updated = await prisma.gameMatch.updateMany({
    where: { id: rematch.id, status: "INVITED" },
    data: { status: "ACTIVE", respondedAt: now, inviteeSeenAt: now },
  });
  if (updated.count === 0) {
    // Answered at this moment by another tap of theirs (or taken back): whatever stands now.
    const current = await findRematch(previousId, now);
    return current ? { error: null, matchId: current.id } : { error: "stale" };
  }
  await markMatchNotificationsRead(rematch.id, user.id);
  await notifyInviterFirst(rematch, user, now);
  await signalPlayers([rematch.inviterId, rematch.inviteeId]);
  return { error: null, matchId: rematch.id };
}

/**
 * "Next game" in a best of three that isn't over (Phase D; playAgain has already checked the finished game, that no
 * next game stands and that the pair can still play in its venue): the series' next game starts at once, ACTIVE (both
 * agreed to the series when its invite was accepted), with the same game, venue and level, seriesId = the first game,
 * the next number, rematchOfId = the finished game, and the first move to whoever didn't have it in the finished game
 * (Word Tiles gets a new secret, so a new bag). Refused ("unavailable") unless `previous` is the series' latest game and
 * another game may follow (match-series.ts nextSeriesGame). It holds the pair's openPairKey like any open match, so two
 * taps, two devices or both players at once meet on that key or on (seriesId, seriesGame): exactly one row, every
 * caller gets its id; another open match of the pair answers already_open with its id. No invite is made, so the
 * invite limiters and MATCH_MAX_OPEN_INVITES don't apply (gameMatchManage, already applied, does). The other player
 * gets the turn notice ("<name> started the next game of your best of three: you go first", notifyMatchTurn's
 * game_next_you_first variant) only when they move first; either way both hubs are signalled.
 */
async function startNextSeriesGame(
  user: { id: string; name: string | null },
  previous: StandingRematch,
  series: SeriesState,
  otherId: string,
  space: MatchVenue,
  now: Date,
): Promise<Result<{ matchId: string }>> {
  const seriesGame = nextSeriesGame(series, previous);
  if (seriesGame === null || !isMatchGame(previous.gameKey)) return { error: "unavailable" };
  const game = previous.gameKey;
  const firstMoverId = seriesNextFirstMover(previous);
  const openPairKey = matchPairKey(game, user.id, otherId);
  let matchId: string;
  try {
    const created = await prisma.gameMatch.create({
      data: {
        gameKey: game,
        spaceKind: space.kind,
        circleId: space.kind === "CIRCLE" ? space.id : null,
        collabId: space.kind === "COLLAB" ? space.id : null,
        inviterId: user.id,
        inviteeId: otherId,
        firstMoverId,
        level: previous.level,
        rematchOfId: previous.id,
        seriesId: series.rootId,
        seriesGame,
        isGroup: false,
        status: "ACTIVE",
        openPairKey,
        inviteExpiresAt: now,
        respondedAt: now,
        inviterSeenAt: now,
        ...(needsMatchSecret(game) ? { secretSeed: newMatchSecret() } : {}),
      },
      select: { id: true },
    });
    matchId = created.id;
  } catch (err) {
    // The other player (or another tap) started this next game at this moment: answer theirs. Otherwise the pair has
    // another open match of this game (already_open, with its id, as inviteToMatch answers).
    if (!isUniqueConstraintError(err)) throw err;
    const raced = await findRematch(previous.id, now);
    if (raced) return { error: null, matchId: raced.id };
    const open = await prisma.gameMatch.findUnique({ where: { openPairKey }, select: { id: true } });
    return { error: "already_open", ...(open ? { matchId: open.id } : {}) };
  }
  if (firstMoverId === otherId) {
    const otherSeenAt = previous.inviterId === otherId ? previous.inviterSeenAt : previous.inviteeSeenAt;
    await notifyMatchTurn(matchId, { id: user.id, name: user.name }, otherId, otherSeenAt, now, { kind: "game_next_you_first" });
  }
  await signalPlayers([user.id, otherId]);
  return { error: null, matchId };
}

/**
 * "Play again" on a finished match with a real result (matches.ts playAgainAllowed; otherwise "unavailable"): a new
 * match of the same game with the same person, in the same Circle or Collab (or again as connections), at the same level, the caller inviting and
 * whoever did not move first last time moving first (Word Tiles gets a new secret, so a new bag). Idempotent: when a
 * play-again match already stands it is answered instead (answerRematch: the other player's invite is accepted, any
 * other is just returned), and two asks at the same moment meet on the pair's openPairKey, the loser answering the
 * winner's row. The pair must still be able to play there, and a new invite counts against the same limits as
 * inviteToMatch (rate limits, MATCH_MAX_OPEN_INVITES). The other player is notified like any invite.
 * Best of three (Phase D): on a game of a series that isn't over it is "Next game" (startNextSeriesGame: the next game
 * starts at once, no invite); once the series is over or ended early it invites to a NEW best of three (its first game,
 * seriesGame 1, everything else as above). A single game stays a single game.
 */
export async function playAgain(input: { matchId: string }): Promise<Result<{ matchId: string }>> {
  const user = await requireVerifiedUser();
  const parsed = gameMatchRefSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameMatchManage", user.id))) return { error: "rate_limited" };
  const now = new Date();
  const found = await playerMatch(user.id, parsed.data.matchId, now);
  if (found.error) return { error: found.error };
  const previous = found.match;
  if (!playAgainAllowed(previous) || !isMatchGame(previous.gameKey)) return { error: "unavailable" };
  const standing = await findRematch(previous.id, now);
  if (standing) return answerRematch(user, previous.id, standing, now);

  const game = previous.gameKey;
  const otherId = opponentOf(previous, user.id);
  const space = venueOfMatch(previous);
  if (!space || !(await pairPlayable(user, otherId, space))) return { error: "unavailable" };
  // Best of three (Phase D): while the series goes on, this is "Next game"; once it is over, a NEW best of three.
  const series = await seriesStateOf(previous, now);
  if (series && !series.over) return startNextSeriesGame(user, previous, series, otherId, space, now);
  if (!(await checkRateLimit("gameMatchInvite", user.id))) return { error: "rate_limited" };
  if ((await countOpenInvitesFrom(user.id)) >= MATCH_MAX_OPEN_INVITES) return { error: "too_many_invites" };
  if (!(await checkRateLimit("gameMatchInvitePair", `${user.id}:${otherId}`))) return { error: "rate_limited" };

  const openPairKey = matchPairKey(game, user.id, otherId);
  let matchId: string;
  try {
    const created = await prisma.gameMatch.create({
      data: {
        gameKey: game,
        spaceKind: space.kind,
        circleId: space.kind === "CIRCLE" ? space.id : null,
        collabId: space.kind === "COLLAB" ? space.id : null,
        inviterId: user.id,
        inviteeId: otherId,
        firstMoverId: playAgainFirstMover(previous),
        level: previous.level,
        rematchOfId: previous.id,
        isGroup: false,
        openPairKey,
        inviteExpiresAt: new Date(now.getTime() + MATCH_INVITE_TTL_MS),
        inviterSeenAt: now,
        ...(needsMatchSecret(game) ? { secretSeed: newMatchSecret() } : {}),
        ...(series ? { seriesGame: 1 } : {}),
      },
      select: { id: true },
    });
    matchId = created.id;
  } catch (err) {
    // The pair already has an open match of this game: the other player's play-again ask landing at this moment (then
    // answer it), or another open match of theirs (already_open, with its id, as inviteToMatch answers).
    if (!isUniqueConstraintError(err)) throw err;
    const raced = await findRematch(previous.id, now);
    if (raced) return answerRematch(user, previous.id, raced, now);
    const open = await prisma.gameMatch.findUnique({ where: { openPairKey }, select: { id: true } });
    return { error: "already_open", ...(open ? { matchId: open.id } : {}) };
  }
  await notifyMatchInvite(matchId, { id: user.id, name: user.name }, otherId);
  await signalPlayers([user.id, otherId]);
  return { error: null, matchId };
}
