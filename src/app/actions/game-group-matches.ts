"use server";

import { requireVerifiedUser } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { checkRateLimit } from "@/lib/rate-limit";
import { isUniqueConstraintError } from "@/lib/prisma-errors";
import { gameMatchRefSchema, gameMatchRespondSchema, wordTilesGroupCreateSchema, wordTilesGroupMoveSchema } from "@/lib/validations";
import { MATCH_INVITE_TTL_MS, seenWriteDue, type MatchError, type MoveRefusal } from "@/lib/games/matches";
import { lockedPeerIds, markMatchNotificationsRead, notifyMatchInvite, signalPlayers } from "@/lib/games/matches-data";
import {
  appendGroupTokens,
  changeLobby,
  countOpenGroupsHostedBy,
  groupAccess,
  groupHiddenPeople,
  groupProblems,
  groupStateOf,
  groupViewOf,
  listGroupsFor,
  loadGroup,
  markGroupSeen,
  playerRow,
  recheckGroup,
  settleGroup,
  type GroupRow,
} from "@/lib/games/group-matches-data";
import { GROUP_MAX_OPEN_PER_HOST, groupOpenKey, type GroupMatchView } from "@/lib/games/word-tiles/group-match";
import { newWordTilesMatchSecret } from "@/lib/games/word-tiles/match-random";

// Word Tiles group games: 3 or 4 players, all members of one Circle or Collab (rules src/lib/games/word-tiles/group.ts,
// lobby and views group-match.ts, server half src/lib/games/group-matches-data.ts). Same shape as every match action
// (actions/game-matches.ts): re-derive a verified member first, validate with Zod, apply a gameMatch* limiter, decide
// everything on the server, answer only GroupMatchView (names, a space name, statuses, the public game and the viewer's
// OWN rack; never a User row, another rack while playing, the bag's order or the secret).
// On every invite, answer, start and turn the people still in are re-checked (recheckGroup / groupProblems: members of
// the space, active and verified accounts, not guests, same side of the App Review demo line, no block between any two:
// a block ends the game for everyone with no result, someone who can't play any more is dropped/removed). A game with a
// hidden-chat peer answers "hidden_locked" until the PIN unlock is live. Turns are written guarded on the move count the
// board showed ("stale" otherwise). Only the player on turn may play; anyone still in may leave at any time.
// Two-player matches (actions/game-matches.ts) are untouched: their queries skip group games (isGroup false).

export type GroupMatchError = MatchError | "not_enough" | "not_host";
type Result<T = object> = ({ error: null } & T) | { error: GroupMatchError; matchId?: string; refusal?: MoveRefusal };

/** A group game `user` is part of, as it is now (settled first), or why they can't see it. */
async function viewerGroup(user: { id: string; name: string | null }, matchId: string, now: Date) {
  const found = await loadGroup(matchId);
  if (!found || !playerRow(found, user.id)) return { error: "not_found" as const };
  const access = await groupAccess(found, user.id);
  if (access !== "ok") return { error: access };
  return { error: null, group: await settleGroup(found, now, user) };
}

async function freshGroupView(matchId: string, userId: string): Promise<Result<{ group: GroupMatchView }>> {
  const row = await loadGroup(matchId);
  const view = row ? groupViewOf(row, userId, await groupHiddenPeople(userId)) : null;
  return view ? { error: null, group: view } : { error: "not_found" };
}

/** This person's group games: open lobbies and games, and the few most recent ended ones. */
export async function getWordTilesGroups(): Promise<Result<{ groups: GroupMatchView[] }>> {
  const user = await requireVerifiedUser();
  if (!(await checkRateLimit("gameMatchRead", user.id))) return { error: "rate_limited" };
  return { error: null, groups: await listGroupsFor(user, new Date()) };
}

/** One group game, for its screen. Looking at it counts as seeing it (no "your turn" push while watching; bell rows read). */
export async function getWordTilesGroup(input: { matchId: string }): Promise<Result<{ group: GroupMatchView }>> {
  const user = await requireVerifiedUser();
  const parsed = gameMatchRefSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameMatchRead", user.id))) return { error: "rate_limited" };
  const now = new Date();
  const found = await viewerGroup(user, parsed.data.matchId, now);
  if (found.error) return { error: found.error };
  const me = playerRow(found.group, user.id);
  if (me && seenWriteDue(me.seenAt, now)) await markGroupSeen(found.group.id, user.id, now);
  await markMatchNotificationsRead(found.group.id, user.id);
  const view = groupViewOf(found.group, user.id, await groupHiddenPeople(user.id));
  return view ? { error: null, group: view } : { error: "not_found" };
}

/**
 * The host invites 2 or 3 members of a Circle or Collab they belong to. Refused: oneself among the invitees ("self"),
 * anyone who can't play there or any block between any two of the group (one generic "unavailable"), a hidden-chat peer
 * while locked, more than GROUP_MAX_OPEN_PER_HOST open group games, or a second open group game in the same space
 * ("already_open", with its id). Each invitee gets a bell row and a push; invites run out after 24 hours.
 */
export async function createWordTilesGroup(input: {
  space: { kind: "CIRCLE" | "COLLAB"; id: string };
  inviteeIds: string[];
}): Promise<Result<{ matchId: string }>> {
  const user = await requireVerifiedUser();
  const parsed = wordTilesGroupCreateSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { space, inviteeIds } = parsed.data;
  if (inviteeIds.includes(user.id)) return { error: "self" };
  if (!(await checkRateLimit("gameMatchInvite", user.id))) return { error: "rate_limited" };
  // Only the host and each invitee are checked here (membership, account, a block between the host and them): a block
  // between two OTHER invitees is never checked at invite time, so the host can't learn of it; it is handled when they
  // accept (recheckGroup). Every refusal is the same "unavailable".
  const problems = await groupProblems(user, space, [user.id, ...inviteeIds]);
  const hostBlocked = problems.blockedPairs.some(([a, b]) => a === user.id || b === user.id);
  if (hostBlocked || problems.ineligible.length > 0) return { error: "unavailable" };
  const locked = await lockedPeerIds(user.id);
  if (inviteeIds.some((id) => locked.has(id))) return { error: "hidden_locked" };
  if ((await countOpenGroupsHostedBy(user.id)) >= GROUP_MAX_OPEN_PER_HOST) return { error: "too_many_invites" };
  for (const id of inviteeIds) {
    if (!(await checkRateLimit("gameMatchInvitePair", `${user.id}:${id}`))) return { error: "rate_limited" };
  }

  const openPairKey = groupOpenKey(user.id, space);
  const now = new Date();
  let matchId: string;
  try {
    const created = await prisma.gameMatch.create({
      data: {
        gameKey: "wordTiles",
        isGroup: true,
        spaceKind: space.kind,
        circleId: space.kind === "CIRCLE" ? space.id : null,
        collabId: space.kind === "COLLAB" ? space.id : null,
        inviterId: user.id,
        inviteeId: user.id,
        openPairKey,
        inviteExpiresAt: new Date(now.getTime() + MATCH_INVITE_TTL_MS),
        inviterSeenAt: now,
        secretSeed: newWordTilesMatchSecret(),
        players: {
          create: [
            { userId: user.id, status: "ACCEPTED", respondedAt: now, seenAt: now },
            ...inviteeIds.map((userId) => ({ userId, status: "INVITED" as const })),
          ],
        },
      },
      select: { id: true },
    });
    matchId = created.id;
  } catch (err) {
    // This host already has an open group game in this space: the unique openPairKey let one through.
    if (!isUniqueConstraintError(err)) throw err;
    const open = await prisma.gameMatch.findUnique({ where: { openPairKey }, select: { id: true } });
    return { error: "already_open", ...(open ? { matchId: open.id } : {}) };
  }
  for (const id of inviteeIds) await notifyMatchInvite(matchId, { id: user.id, name: user.name }, id);
  await signalPlayers([user.id, ...inviteeIds]);
  return { error: null, matchId };
}

/**
 * An invitee says yes or not now. Yes re-checks the whole group first (blocks between any two end it; someone who
 * can't play any more is dropped); the game starts by itself once nobody is left to answer and 3+ are in.
 */
export async function respondToWordTilesGroup(input: { matchId: string; accept: boolean }): Promise<Result<{ group: GroupMatchView }>> {
  const user = await requireVerifiedUser();
  const parsed = gameMatchRespondSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameMatchManage", user.id))) return { error: "rate_limited" };
  const now = new Date();
  const found = await viewerGroup(user, parsed.data.matchId, now);
  if (found.error) return { error: found.error };
  const { group } = found;
  const me = playerRow(group, user.id);
  if (group.inviterId === user.id || !me) return { error: "not_found" };
  if (group.status !== "INVITED" || me.status !== "INVITED") return { error: me.status === "EXPIRED" ? "expired" : "stale" };
  if (parsed.data.accept && (await recheckGroup(group, user, now)) !== "ok") return { error: "unavailable" };
  const change = await changeLobby(group.id, { kind: parsed.data.accept ? "accept" : "decline", userId: user.id }, user, now);
  if (change !== "ok") return { error: "stale" };
  await markMatchNotificationsRead(group.id, user.id);
  return freshGroupView(group.id, user.id);
}

/** The host starts the game with at least 3 in (themselves included); invitees who haven't answered are dropped. */
export async function startWordTilesGroup(input: { matchId: string }): Promise<Result<{ group: GroupMatchView }>> {
  const user = await requireVerifiedUser();
  const parsed = gameMatchRefSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameMatchManage", user.id))) return { error: "rate_limited" };
  const now = new Date();
  const found = await viewerGroup(user, parsed.data.matchId, now);
  if (found.error) return { error: found.error };
  const { group } = found;
  if (group.inviterId !== user.id) return { error: "not_host" };
  if (group.status !== "INVITED") return { error: "stale" };
  if ((await recheckGroup(group, user, now)) !== "ok") return { error: "unavailable" };
  const change = await changeLobby(group.id, { kind: "start" }, user, now);
  if (change === "not_enough") return { error: "not_enough" };
  if (change !== "ok") return { error: "stale" };
  return freshGroupView(group.id, user.id);
}

/** The host cancels the game while it is still a lobby (every unanswered invite's bell row goes). */
export async function cancelWordTilesGroup(input: { matchId: string }): Promise<Result> {
  const user = await requireVerifiedUser();
  const parsed = gameMatchRefSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameMatchManage", user.id))) return { error: "rate_limited" };
  const now = new Date();
  const found = await viewerGroup(user, parsed.data.matchId, now);
  if (found.error) return { error: found.error };
  if (found.group.inviterId !== user.id) return { error: "not_host" };
  if (found.group.status !== "INVITED") return { error: "stale" };
  const change = await changeLobby(found.group.id, { kind: "cancel" }, user, now);
  return change === "ok" ? { error: null } : { error: "stale" };
}

/**
 * Leaves a group game: in the lobby an invitee who said yes steps out (the host cancels instead); in a game in progress
 * any player still in resigns (their rack goes back into the bag and the game goes on while 2+ remain; with one left,
 * that player takes the game). Nobody is notified except the player who may now be on turn.
 */
export async function leaveWordTilesGroup(input: { matchId: string }): Promise<Result<{ group: GroupMatchView }>> {
  const user = await requireVerifiedUser();
  const parsed = gameMatchRefSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameMatchManage", user.id))) return { error: "rate_limited" };
  const now = new Date();
  const found = await viewerGroup(user, parsed.data.matchId, now);
  if (found.error) return { error: found.error };
  const { group } = found;
  const me = playerRow(group, user.id);
  if (!me) return { error: "not_found" };
  if (group.status === "INVITED") {
    if (group.inviterId === user.id) return { error: "not_host" };
    if (me.status !== "ACCEPTED" && me.status !== "INVITED") return { error: "stale" };
    const change = await changeLobby(group.id, { kind: "decline", userId: user.id }, user, now);
    if (change !== "ok") return { error: "stale" };
    return freshGroupView(group.id, user.id);
  }
  if (group.status !== "ACTIVE") return { error: "finished" };
  const state = groupStateOf(group);
  if (!state || me.seat === null || state.out[me.seat]) return { error: "finished" };
  const out = await appendGroupTokens(group, [`L${me.seat}`], user, now);
  if (!out.ok) return { error: out.error === "illegal_move" ? "finished" : out.error };
  return freshGroupView(group.id, user.id);
}

/**
 * Plays the player's turn (one Word Tiles token: a placement, a swap or a pass) on the board that showed
 * `expectedMoveCount` tokens. Only the player on turn; checked with the same rules and word list as the board; a word
 * not in the list answers illegal_move with the words and the turn stays. The player now on turn is told (a bell row,
 * and a push only when they aren't looking); everyone's screen refreshes.
 */
export async function playWordTilesGroupTurn(input: {
  matchId: string;
  move: string;
  expectedMoveCount: number;
}): Promise<Result<{ group: GroupMatchView }>> {
  const user = await requireVerifiedUser();
  const parsed = wordTilesGroupMoveSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameMatchMove", user.id))) return { error: "rate_limited" };
  const now = new Date();
  const found = await viewerGroup(user, parsed.data.matchId, now);
  if (found.error) return { error: found.error };
  let group: GroupRow = found.group;
  const me = playerRow(group, user.id);
  if (!me) return { error: "not_found" };
  if (parsed.data.expectedMoveCount !== group.moveCount) return { error: "stale" };
  if (group.status === "INVITED") return { error: "not_invited" };
  if (group.status !== "ACTIVE") return { error: "finished" };
  const state = groupStateOf(group);
  if (!state || state.over || me.seat === null || state.out[me.seat]) return { error: "finished" };
  if (state.toMove !== me.seat) return { error: "not_your_turn" };
  if ((await recheckGroup(group, user, now)) !== "ok") return { error: "unavailable" };
  // The recheck may have removed someone (a leave token): the board the player saw is then behind.
  group = (await loadGroup(group.id)) ?? group;
  if (group.moveCount !== parsed.data.expectedMoveCount || group.status !== "ACTIVE") return { error: "stale" };
  const out = await appendGroupTokens(group, [parsed.data.move], user, now);
  if (!out.ok) {
    if (out.error === "illegal_move") {
      return { error: "illegal_move", refusal: { reason: out.reason as MoveRefusal["reason"], ...(out.words ? { words: out.words } : {}) } };
    }
    return { error: out.error };
  }
  await markGroupSeen(group.id, user.id, now);
  return freshGroupView(group.id, user.id);
}
