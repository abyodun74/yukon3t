import type { Prisma } from "@/generated/prisma/client";
import { prisma, type TransactionClient } from "@/lib/prisma";
import { getBlockedEitherWayIds } from "@/lib/blocks";
import { isAccountVerified } from "@/lib/account-verification";
import { isDemoContactRefused } from "@/lib/app-review-demo";
import { collabHiddenByBlock } from "@/lib/collab-visibility";
import {
  deleteInviteNotifications,
  lockedPeerIds,
  notifyMatchStarted,
  notifyMatchTurn,
  signalPlayers,
  spaceOfMatch,
  type MatchSpace,
} from "@/lib/games/matches-data";
import { MATCH_RECENT_FINISHED } from "@/lib/games/matches";
import { NOTICE_GAMES, type Notice, type NoticeGame } from "@/lib/notification-notice";
import { wordTilesDictionary } from "@/lib/games/word-tiles/dictionary-server";
import { isWordTilesMatchSecret, wordTilesMatchRandom } from "@/lib/games/word-tiles/match-random";
import type { GroupState } from "@/lib/games/word-tiles/group";
import {
  groupAbandonDue,
  groupGameView,
  groupSeatOrder,
  hostMayStart,
  lobbyOutcome,
  playGroupMatch,
  replayGroupMatch,
  type GroupMatchView,
  type GroupPersonView,
  type GroupPlayerStatus,
  type GroupServices,
} from "@/lib/games/word-tiles/group-match";

// Server half of Word Tiles group games (3-4 players; rules and framing: src/lib/games/word-tiles/group.ts and
// group-match.ts). Server-only: imported by actions/game-group-matches.ts, actions/blocks.ts, actions/profile.ts and
// actions/password-auth.ts (account deletion) only (group-matches-guards.test.ts checks). Every query uses an exact
// select (a person is an id, a display name and a username; never a User row). `secretSeed` is read here for the
// referee and never goes further: views are built field by field (groupViewOf) and the data export never selects it.
//
// Lazy, like the two-player matches (no cron): every read of a group game first settles it (settleGroup):
// - a lobby whose 24-hour window ran out: the invitees who didn't answer become EXPIRED, then lobbyOutcome decides
//   (start with 3+ accepted, else the game ends without starting: status EXPIRED);
// - a game in progress: a seat whose player row is gone (account deleted) or OUT without a leave token gets its leave
//   token; and when the player on turn made no move for 7 days (groupAbandonDue), they leave the same way (removed like
//   a resignation; the next player gets a fresh 7 days and a "your turn" notification).
// Lobby changes run in one transaction behind a row lock on the match (lockLobby: a no-op updateMany guarded on
// status INVITED), so racing answers and a racing start can't both win. Turns and leaves are written guarded on the
// move count the server replayed from (optimistic concurrency), so a double tap or a stale board gets "stale".

const PERSON_SELECT = { id: true, name: true, username: true } as const;

export const GROUP_SELECT = {
  id: true,
  gameKey: true,
  spaceKind: true,
  circleId: true,
  collabId: true,
  inviterId: true,
  status: true,
  moves: true,
  moveCount: true,
  winnerId: true,
  endReason: true,
  inviteExpiresAt: true,
  lastMoveAt: true,
  createdAt: true,
  respondedAt: true,
  finishedAt: true,
  updatedAt: true,
  secretSeed: true,
  isGroup: true,
  groupSeats: true,
  circle: { select: { id: true, name: true } },
  collab: { select: { id: true, title: true, authorId: true } },
  players: {
    select: { id: true, userId: true, seat: true, status: true, seenAt: true, respondedAt: true, createdAt: true, user: { select: PERSON_SELECT } },
  },
} as const satisfies Prisma.GameMatchSelect;

export type GroupRow = Prisma.GameMatchGetPayload<{ select: typeof GROUP_SELECT }>;
type GroupPlayerRow = GroupRow["players"][number];

/** Player statuses that still count someone as part of the group (for blocks, hidden chats and listing). */
export const GROUP_PRESENT: GroupPlayerStatus[] = ["INVITED", "ACCEPTED", "OUT"];

export function loadGroup(matchId: string): Promise<GroupRow | null> {
  return prisma.gameMatch.findFirst({ where: { id: matchId, isGroup: true }, select: GROUP_SELECT });
}

export function playerRow(row: GroupRow, userId: string): GroupPlayerRow | null {
  return row.players.find((p) => p.userId === userId) ?? null;
}

/** The match's own services: the dictionary and its secret generator family (null without a valid secret). */
export function groupServices(row: Pick<GroupRow, "secretSeed">): GroupServices | null {
  return isWordTilesMatchSecret(row.secretSeed) ? { dict: wordTilesDictionary(), random: wordTilesMatchRandom(row.secretSeed) } : null;
}

/** The replayed game (null in the lobby, or if the stored game can't be replayed). */
export function groupStateOf(row: GroupRow): GroupState | null {
  if (row.groupSeats === null) return null;
  const services = groupServices(row);
  return services ? replayGroupMatch(row.moves, row.groupSeats, services, row.id) : null;
}

function seatUserId(row: GroupRow, seat: number): string | null {
  return row.players.find((p) => p.seat === seat)?.userId ?? null;
}

const everyone = (row: GroupRow) => row.players.map((p) => p.userId);

// ---------- Who may play ----------

/**
 * Checks a set of people for one group game in `space`, in a fixed number of queries whatever the group's size (the
 * accounts, the memberships, and every block among them and, in a Collab, its author: 3 in a Circle, 4 in a Collab).
 * `ineligible` = those who can't play there now (not a member, a Collab hidden from them by a block with its author,
 * account not active, not verified, a guest preview, or on the other side of the App Review demo line from `actor`);
 * `blockedPairs` = every two of them with a block either way. Callers never tell anyone which pair it was.
 */
export async function groupProblems(
  actor: { id: string; isAppReviewDemo: boolean },
  space: MatchSpace,
  userIds: readonly string[],
): Promise<{ blockedPairs: [string, string][]; ineligible: string[] }> {
  const ids = [...new Set(userIds)];
  const collab =
    space.kind === "COLLAB" ? await prisma.collabBoardPost.findUnique({ where: { id: space.id }, select: { authorId: true } }) : null;
  const everyoneChecked = collab ? [...new Set([...ids, collab.authorId])] : ids;
  const [users, members, blocks] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, status: true, isGuestPreview: true, isAppReviewDemo: true, emailVerified: true, phoneVerifiedAt: true },
    }),
    space.kind === "CIRCLE"
      ? prisma.circleMembership.findMany({ where: { circleId: space.id, userId: { in: ids } }, select: { userId: true } })
      : prisma.collabParticipant.findMany({ where: { collabId: space.id, userId: { in: ids } }, select: { userId: true } }),
    prisma.block.findMany({
      where: { blockerId: { in: everyoneChecked }, blockedId: { in: everyoneChecked } },
      select: { blockerId: true, blockedId: true },
    }),
  ]);
  const byId = new Map(users.map((u) => [u.id, u]));
  const memberIds = new Set(members.map((m) => m.userId));
  const blockedWith = (a: string, b: string) => blocks.some((x) => (x.blockerId === a && x.blockedId === b) || (x.blockerId === b && x.blockedId === a));
  const ineligible = ids.filter((id) => {
    const u = byId.get(id);
    if (!u || u.status !== "ACTIVE" || u.isGuestPreview || !isAccountVerified(u) || isDemoContactRefused(actor, u) || !memberIds.has(id)) return true;
    // A Collab doesn't exist for someone blocked either way with its author (collab-visibility.ts).
    return !!collab && collab.authorId !== id && blockedWith(id, collab.authorId);
  });
  const blockedPairs: [string, string][] = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) if (blockedWith(ids[i], ids[j])) blockedPairs.push([ids[i], ids[j]]);
  return { blockedPairs, ineligible };
}

// ---------- Lobby ----------

/** Takes the lobby's row lock inside a transaction; false when the game is no longer a lobby. */
async function lockLobby(tx: TransactionClient, matchId: string, now: Date): Promise<boolean> {
  const locked = await tx.gameMatch.updateMany({ where: { id: matchId, status: "INVITED", isGroup: true }, data: { updatedAt: now } });
  return locked.count > 0;
}

type LobbyEffects = {
  started: boolean;
  /** Invitees whose invite bell row should go (expired, dropped at start, or the lobby ended). */
  dropInvites: string[];
  ended: boolean;
};

/**
 * Inside the lobby lock: applies a lapse (24 hours up -> unanswered invitees EXPIRED) and then the lobby rule (start /
 * not enough players / wait). `forceStart` is the host's Start (3+ accepted: the unanswered are dropped).
 */
async function settleLobbyInTx(tx: TransactionClient, matchId: string, now: Date, forceStart: boolean): Promise<LobbyEffects> {
  const row = await tx.gameMatch.findFirst({ where: { id: matchId, isGroup: true }, select: GROUP_SELECT });
  const effects: LobbyEffects = { started: false, dropInvites: [], ended: false };
  if (!row || row.status !== "INVITED") return effects;
  const lapsed = row.inviteExpiresAt.getTime() <= now.getTime();
  const players = row.players.map((p) => ({ ...p }));
  const pending = players.filter((p) => p.status === "INVITED");
  const outcome = forceStart && hostMayStart(players) ? "start" : lobbyOutcome(players, lapsed);
  if ((lapsed || outcome !== "wait") && pending.length > 0) {
    await tx.gameMatchPlayer.updateMany({ where: { matchId, status: "INVITED" }, data: { status: "EXPIRED", respondedAt: now } });
    effects.dropInvites.push(...pending.map((p) => p.userId));
    for (const p of pending) p.status = "EXPIRED";
  }
  if (outcome === "not_enough") {
    await tx.gameMatch.updateMany({ where: { id: matchId, status: "INVITED" }, data: { status: "EXPIRED", openPairKey: null, finishedAt: now } });
    effects.ended = true;
  } else if (outcome === "start") {
    const services = groupServices(row);
    if (!services) return effects;
    const order = groupSeatOrder(
      players.filter((p) => p.status === "ACCEPTED").map((p) => p.userId),
      services.random,
    );
    for (let seat = 0; seat < order.length; seat++) {
      await tx.gameMatchPlayer.updateMany({ where: { matchId, userId: order[seat] }, data: { seat } });
    }
    await tx.gameMatch.updateMany({
      where: { id: matchId, status: "INVITED" },
      data: { status: "ACTIVE", respondedAt: now, groupSeats: order.length, moves: "", moveCount: 0, lastMoveAt: null },
    });
    effects.started = true;
  }
  return effects;
}

/** After a lobby transaction: bell rows of dropped invites go; the first player is told it's their turn; everyone refreshes. */
async function afterLobby(matchId: string, effects: LobbyEffects, actor: { id: string; name: string | null } | null, now: Date) {
  for (const id of effects.dropInvites) await deleteInviteNotifications(matchId, id);
  const row = await loadGroup(matchId);
  if (!row) return;
  if (effects.started) {
    // Everyone in is told the game started, except whoever started it (they are looking at it): the first player gets
    // the "you go first" variant INSTEAD of a turn notice, the others "<first player> goes first".
    const host = row.players.find((p) => p.userId === row.inviterId);
    const starter = actor ?? (host ? { id: host.userId, name: host.user.name } : null);
    const first = row.players.find((p) => p.seat === 0);
    if (starter && first) {
      for (const p of row.players.filter((x) => x.seat !== null && x.userId !== starter.id)) {
        if (p.seat === 0) await notifyMatchStarted(matchId, "GAME_MATCH_STARTED_YOU_FIRST", starter, p.userId, p.seenAt, now);
        else await notifyMatchStarted(matchId, "GAME_MATCH_STARTED", { id: first.userId, name: first.user.name }, p.userId, p.seenAt, now);
      }
    }
  }
  await signalPlayers(everyone(row));
}

export type LobbyChange =
  | { kind: "accept"; userId: string }
  | { kind: "decline"; userId: string }
  | { kind: "start" }
  | { kind: "cancel" }
  | { kind: "settle" };

/**
 * One lobby change in one transaction behind the lobby lock, then the lobby rule. Answers "stale" when the game is no
 * longer a lobby or the person's row is no longer in the state the change needs.
 */
export async function changeLobby(
  matchId: string,
  change: LobbyChange,
  actor: { id: string; name: string | null } | null,
  now: Date,
): Promise<"ok" | "stale" | "not_enough"> {
  const outcome = await prisma.$transaction(async (tx) => {
    if (!(await lockLobby(tx, matchId, now))) return { result: "stale" as const, effects: null };
    if (change.kind === "accept" || change.kind === "decline") {
      const from: GroupPlayerStatus[] = change.kind === "accept" ? ["INVITED"] : ["INVITED", "ACCEPTED"];
      const updated = await tx.gameMatchPlayer.updateMany({
        where: { matchId, userId: change.userId, status: { in: from } },
        data: change.kind === "accept" ? { status: "ACCEPTED", respondedAt: now, seenAt: now } : { status: "DECLINED", respondedAt: now },
      });
      if (updated.count === 0) return { result: "stale" as const, effects: null };
      const effects = await settleLobbyInTx(tx, matchId, now, false);
      if (change.kind === "decline") effects.dropInvites.push(change.userId);
      return { result: "ok" as const, effects };
    }
    if (change.kind === "cancel") {
      const pending = await tx.gameMatchPlayer.findMany({ where: { matchId, status: "INVITED" }, select: { userId: true } });
      await tx.gameMatch.updateMany({ where: { id: matchId, status: "INVITED" }, data: { status: "CANCELLED", openPairKey: null, finishedAt: now } });
      return { result: "ok" as const, effects: { started: false, ended: true, dropInvites: pending.map((p) => p.userId) } };
    }
    if (change.kind === "start") {
      const players = await tx.gameMatchPlayer.findMany({ where: { matchId }, select: { status: true } });
      if (!hostMayStart(players)) return { result: "not_enough" as const, effects: null };
      return { result: "ok" as const, effects: await settleLobbyInTx(tx, matchId, now, true) };
    }
    return { result: "ok" as const, effects: await settleLobbyInTx(tx, matchId, now, false) };
  });
  if (outcome.effects) await afterLobby(matchId, outcome.effects, actor, now);
  return outcome.result;
}

// ---------- A game in progress ----------

function finishedData(row: GroupRow, state: GroupState, now: Date) {
  const winnerId = state.winners.length === 1 ? seatUserId(row, state.winners[0]) : null;
  return {
    status: "FINISHED" as const,
    endReason: state.end === "last" ? ("RESIGNED" as const) : ("FINAL_TALLY" as const),
    winnerId,
    openPairKey: null,
    finishedAt: now,
  };
}

/**
 * How the turn notice to the player now on turn reads: the named person left (their own leave, or the 7-day abandon):
 * "<name> left your Word Tiles group game: it's your turn"; a seat removed by someone else's request (settleGroup: an
 * account gone or an OUT row; recheckGroup: a player no longer eligible), where the named person is only whoever asked:
 * "A player left your Word Tiles group game: it's your turn", without their name; else an ordinary turn ("<name> took
 * their turn in your game of Word Tiles").
 */
function groupTurnNotice(gameKey: string, actorLeft: boolean, seatsLeft: boolean): Notice | undefined {
  if (actorLeft) return { kind: "game_left_your_turn" };
  if (seatsLeft) return { kind: "game_player_left_your_turn" };
  return (NOTICE_GAMES as readonly string[]).includes(gameKey) ? { kind: "game_turn", game: gameKey as NoticeGame } : undefined;
}

/**
 * Appends tokens (a player's turn, or leaves) to a game in progress, guarded on the move count the server replayed from;
 * marks seats that left OUT; finishes the game when it is over; tells the player now on turn; signals everyone.
 * Returns the error of the first token that can't be played, or "stale" when another write landed first.
 */
export async function appendGroupTokens(
  row: GroupRow,
  tokens: readonly string[],
  actor: { id: string; name: string | null } | null,
  now: Date,
): Promise<{ ok: true } | { ok: false; error: "stale" | "finished" } | { ok: false; error: "illegal_move"; reason: string; words?: string[] }> {
  const services = groupServices(row);
  const before = groupStateOf(row);
  if (row.status !== "ACTIVE" || !services || !before || row.groupSeats === null) return { ok: false, error: "finished" };
  if (before.over) return { ok: false, error: "finished" };
  let moves = row.moves;
  let state = before;
  for (const token of tokens) {
    const out = playGroupMatch(moves, row.groupSeats, token, services, row.id);
    if (!out.ok) return { ok: false, error: "illegal_move", reason: out.reason, ...(out.words ? { words: out.words } : {}) };
    moves = out.moves;
    state = out.state;
  }
  const leftSeats = state.out.map((o, i) => (o && !before.out[i] ? i : -1)).filter((i) => i >= 0);
  const turnMoved = state.over || state.toMove !== before.toMove || state.turn !== before.turn;
  const written = await prisma.$transaction(async (tx) => {
    const updated = await tx.gameMatch.updateMany({
      where: { id: row.id, status: "ACTIVE", moveCount: row.moveCount },
      data: {
        moves,
        moveCount: moves === "" ? 0 : moves.split(" ").length,
        ...(turnMoved ? { lastMoveAt: now } : {}),
        ...(state.over ? finishedData(row, state, now) : {}),
      },
    });
    if (updated.count === 0) return false;
    for (const seat of leftSeats) {
      await tx.gameMatchPlayer.updateMany({ where: { matchId: row.id, seat }, data: { status: "OUT", leftAt: now } });
    }
    return true;
  });
  if (!written) return { ok: false, error: "stale" };
  if (!state.over && state.toMove !== before.toMove) {
    const next = row.players.find((p) => p.seat === state.toMove);
    if (next && actor && next.userId !== actor.id) {
      const actorSeat = row.players.find((p) => p.userId === actor.id)?.seat;
      const actorLeft = actorSeat !== undefined && actorSeat !== null && leftSeats.includes(actorSeat);
      await notifyMatchTurn(row.id, actor, next.userId, next.seenAt, now, groupTurnNotice(row.gameKey, actorLeft, leftSeats.length > 0));
    }
  }
  await signalPlayers(everyone(row));
  return { ok: true };
}

/**
 * Brings one group game up to date before anyone reads or changes it (see the header). Returns the game as it now is.
 * `viewer` is the person whose request this is (the turn notice's actor when the seat removed isn't theirs; that notice
 * then reads "A player left your Word Tiles group game: it's your turn", without a name: groupTurnNotice).
 */
export async function settleGroup(row: GroupRow, now: Date, viewer: { id: string; name: string | null } | null): Promise<GroupRow> {
  if (row.status === "INVITED") {
    const lapsed = row.inviteExpiresAt.getTime() <= now.getTime();
    if (!lapsed && lobbyOutcome(row.players, false) === "wait") return row;
    await changeLobby(row.id, { kind: "settle" }, viewer, now);
    return (await loadGroup(row.id)) ?? row;
  }
  if (row.status !== "ACTIVE") return row;
  const state = groupStateOf(row);
  if (!state || state.over || row.groupSeats === null) return row;
  const gone: number[] = [];
  for (let seat = 0; seat < row.groupSeats; seat++) {
    if (state.out[seat]) continue;
    const p = row.players.find((x) => x.seat === seat);
    if (!p || p.status === "OUT") gone.push(seat);
  }
  let actor = viewer;
  if (gone.length === 0 && groupAbandonDue(row, now)) {
    gone.push(state.toMove);
    const leaver = row.players.find((p) => p.seat === state.toMove);
    if (leaver) actor = { id: leaver.userId, name: leaver.user.name };
  }
  if (gone.length === 0) return row;
  await appendGroupTokens(row, gone.map((seat) => `L${seat}`), actor, now);
  return (await loadGroup(row.id)) ?? row;
}

/**
 * Re-checks the people of a group game (on accept, start and every turn), in a fixed number of queries
 * (groupProblems).
 * - In a LOBBY only the people already in (the host and those who accepted) plus the actor are checked, so a block
 *   between two invitees is never visible at invite time. A blocked pair there drops ONE person quietly (DECLINED,
 *   shown to everyone like "said not now"): the actor when they are in the pair (their accept is refused with a plain
 *   "unavailable" that names nobody), else the one who isn't the host; nobody, the host included, is told why. Someone
 *   who can no longer play there (left the space, account no longer active or verified) is dropped the same way; if
 *   that is the host, the lobby is cancelled.
 * - In a GAME IN PROGRESS a block between any two players still in ends it for everyone with no result (ENDED), as a
 *   block ends a two-player match; someone who can no longer play leaves like a resignation (an L token).
 * Answers whether the actor can go on.
 */
export async function recheckGroup(
  row: GroupRow,
  actor: { id: string; name: string | null; isAppReviewDemo: boolean },
  now: Date,
): Promise<"ok" | "unavailable"> {
  const space = spaceOfMatch(row);
  if (!space) return "unavailable";
  const lobby = row.status === "INVITED";
  const present = row.players.filter((p) => p.status === "ACCEPTED" || (lobby && p.userId === actor.id && p.status === "INVITED"));
  const ids = present.map((p) => p.userId);
  if (!ids.includes(actor.id)) return "unavailable";
  const { blockedPairs, ineligible } = await groupProblems(actor, space, ids);
  if (!lobby) {
    if (blockedPairs.length > 0) {
      await endGroup(row, now);
      return "unavailable";
    }
    if (ineligible.length === 0) return "ok";
    const seats = present.filter((p) => ineligible.includes(p.userId) && p.seat !== null).map((p) => `L${p.seat}`);
    if (seats.length > 0) await appendGroupTokens(row, seats, ineligible.includes(actor.id) ? null : actor, now);
    return ineligible.includes(actor.id) ? "unavailable" : "ok";
  }
  const drop = new Set(ineligible);
  const answeredAt = (id: string) => present.find((p) => p.userId === id)?.respondedAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
  for (const [a, b] of blockedPairs) {
    if (drop.has(a) || drop.has(b)) continue;
    if ((a === actor.id || b === actor.id) && actor.id !== row.inviterId) drop.add(actor.id);
    else if (a === row.inviterId) drop.add(b);
    else if (b === row.inviterId) drop.add(a);
    else drop.add(answeredAt(a) >= answeredAt(b) ? a : b);
  }
  if (drop.size === 0) return "ok";
  if (drop.has(row.inviterId)) {
    await changeLobby(row.id, { kind: "cancel" }, null, now);
    return "unavailable";
  }
  for (const id of drop) await changeLobby(row.id, { kind: "decline", userId: id }, null, now);
  return drop.has(actor.id) ? "unavailable" : "ok";
}

/** Ends a group game that can't go on (a block between two of its people): a lobby is cancelled, a game ends, no result. */
export async function endGroup(row: Pick<GroupRow, "id" | "status" | "players">, now: Date) {
  const data =
    row.status === "INVITED"
      ? { status: "CANCELLED" as const, openPairKey: null, finishedAt: now }
      : { status: "FINISHED" as const, endReason: "ENDED" as const, winnerId: null, openPairKey: null, finishedAt: now };
  if (row.status !== "INVITED" && row.status !== "ACTIVE") return;
  const result = await prisma.gameMatch.updateMany({ where: { id: row.id, status: row.status }, data });
  if (result.count > 0) {
    if (row.status === "INVITED") for (const p of row.players.filter((x) => x.status === "INVITED")) await deleteInviteNotifications(row.id, p.userId);
    await signalPlayers(row.players.map((p) => p.userId));
  }
}

/**
 * blockUser runs these in its transaction (userId = the person blocking): in a group LOBBY both are still part of, the
 * blocker quietly leaves it (or, as its host, cancels it); a group game IN PROGRESS both still play in ends with no
 * result, as a block ends a two-player match.
 */
export function endGroupMatchesBetween(userId: string, otherId: string) {
  const live = { status: { in: ["INVITED", "ACCEPTED"] as GroupPlayerStatus[] } };
  const both = {
    isGroup: true,
    AND: [{ players: { some: { userId, ...live } } }, { players: { some: { userId: otherId, ...live } } }],
  };
  const now = new Date();
  return [
    // A lobby: the person who blocked quietly leaves it (DECLINED, shown like "said not now"; the lobby rule then runs on
    // the next read), so nobody else learns of the block; if they are its host, the lobby is cancelled.
    prisma.gameMatchPlayer.updateMany({
      where: { userId, ...live, match: { ...both, status: "INVITED", inviterId: { not: userId } } },
      data: { status: "DECLINED", respondedAt: now },
    }),
    prisma.gameMatch.updateMany({
      where: { ...both, status: "INVITED", inviterId: userId },
      data: { status: "CANCELLED", openPairKey: null, finishedAt: now },
    }),
    prisma.gameMatch.updateMany({
      where: { ...both, status: "ACTIVE" },
      data: { status: "FINISHED", endReason: "ENDED", winnerId: null, openPairKey: null, finishedAt: now },
    }),
  ];
}

/** The people of the open group games two people share (so blockUser can tell all of them to refresh). */
export async function groupPeopleBetween(userId: string, otherId: string): Promise<string[]> {
  const live = { status: { in: ["INVITED", "ACCEPTED"] as GroupPlayerStatus[] } };
  const rows = await prisma.gameMatch.findMany({
    where: {
      isGroup: true,
      status: { in: ["INVITED", "ACTIVE"] },
      AND: [{ players: { some: { userId, ...live } } }, { players: { some: { userId: otherId, ...live } } }],
    },
    select: { players: { select: { userId: true } } },
    take: 50,
  });
  return [...new Set(rows.flatMap((r) => r.players.map((p) => p.userId)))];
}

/**
 * Before an account is deleted: in each group game in progress this person hosts, the host role (inviterId/inviteeId,
 * which cascade with the account) passes to another player still in it, so deleting the account doesn't delete everyone
 * else's game. Their own seat then counts as having left (the next read settles it). A lobby they host, and a finished
 * group game they hosted, go with the account (as a two-player match goes with either player). Best-effort.
 */
export async function handOverGroupGamesBeforeAccountDeletion(userId: string) {
  try {
    const rows = await prisma.gameMatch.findMany({
      where: { isGroup: true, inviterId: userId, status: "ACTIVE" },
      select: { id: true, players: { select: { userId: true, status: true, seat: true } } },
      take: 200,
    });
    for (const row of rows) {
      const heir = row.players
        .filter((p) => p.userId !== userId && p.status === "ACCEPTED" && p.seat !== null)
        .sort((a, b) => (a.seat ?? 0) - (b.seat ?? 0))[0];
      if (heir) {
        await prisma.gameMatch.updateMany({ where: { id: row.id, inviterId: userId }, data: { inviterId: heir.userId, inviteeId: heir.userId } });
      }
    }
  } catch (err) {
    console.error("[handOverGroupGamesBeforeAccountDeletion] failed", err);
  }
}

// ---------- What a browser gets ----------

function spaceView(row: GroupRow): GroupMatchView["space"] | null {
  if (row.spaceKind === "CIRCLE" && row.circle) return { kind: "CIRCLE", id: row.circle.id, name: row.circle.name };
  if (row.spaceKind === "COLLAB" && row.collab) return { kind: "COLLAB", id: row.collab.id, name: row.collab.title };
  return null;
}

/**
 * One group game as `viewerId` sees it (null when they have no row in it). Only a person with a seat gets the game's
 * view, with their own rack only; someone who declined or didn't answer gets the lobby's names and statuses only.
 */
export function groupViewOf(row: GroupRow, viewerId: string, hide: ReadonlySet<string> = new Set()): GroupMatchView | null {
  const me = playerRow(row, viewerId);
  const space = spaceView(row);
  if (!me || !space || row.gameKey !== "wordTiles") return null;
  const state = groupStateOf(row);
  if (row.groupSeats !== null && !state) return null;
  const order = (p: GroupPlayerRow) => (p.seat !== null ? p.seat : 10 + (p.userId === row.inviterId ? 0 : 1));
  const players: GroupPersonView[] = [...row.players]
    .filter((p) => p.userId === viewerId || p.seat !== null || !hide.has(p.userId))
    .sort((a, b) => order(a) - order(b) || a.createdAt.getTime() - b.createdAt.getTime() || (a.userId < b.userId ? -1 : 1))
    .map((p) => ({
      id: p.user.id,
      name: p.user.name,
      username: p.user.username,
      status: p.status,
      seat: p.seat,
      host: p.userId === row.inviterId,
      you: p.userId === viewerId,
    }));
  const seated = me.seat !== null && state !== null;
  const turn =
    row.status === "ACTIVE" && state && !state.over && seated && !state.out[me.seat!] ? (state.toMove === me.seat ? "you" : "them") : null;
  return {
    id: row.id,
    game: "wordTiles",
    space,
    status: row.status,
    youAreHost: row.inviterId === viewerId,
    yourStatus: me.status,
    yourSeat: me.seat,
    players,
    moveCount: row.moveCount,
    turn,
    canStart: row.status === "INVITED" && row.inviterId === viewerId && hostMayStart(row.players),
    inviteExpiresAt: row.inviteExpiresAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    wordTiles: seated ? groupGameView(state!, row.moves, me.seat) : null,
    result:
      row.status === "FINISHED" && row.endReason
        ? {
            endReason: row.endReason === "RESIGNED" || row.endReason === "FINAL_TALLY" || row.endReason === "ENDED" ? row.endReason : "ENDED",
            winners: state?.over ? state.winners.slice() : [],
          }
        : null,
  };
}

/**
 * Whether `viewerId` may see this group game now: "hidden_locked" while any of its people is a hidden-chat peer and the
 * PIN unlock isn't live; "not_found" across a block either way with the host, or (once started) with anyone still part
 * of it (a block ends a game in progress, so this only hides old ones). In a LOBBY a block with another invitee doesn't
 * hide it: that person is just left out of the viewer's list of people (`groupHiddenPeople`), and the later of the two
 * to accept is quietly dropped (recheckGroup), so nobody learns of the block from the lobby.
 */
export async function groupAccess(row: GroupRow, viewerId: string): Promise<"ok" | "not_found" | "hidden_locked"> {
  const me = playerRow(row, viewerId);
  if (!me) return "not_found";
  const [blocked, locked] = await Promise.all([getBlockedEitherWayIds(viewerId), lockedPeerIds(viewerId)]);
  const others = row.players.filter((p) => p.userId !== viewerId);
  if (row.status === "INVITED") {
    if (row.inviterId !== viewerId && blocked.has(row.inviterId)) return "not_found";
  } else if (others.some((p) => GROUP_PRESENT.includes(p.status) && blocked.has(p.userId))) return "not_found";
  if (row.collab && collabHiddenByBlock(row.collab, viewerId, blocked.has(row.collab.authorId))) return "not_found";
  if (others.some((p) => locked.has(p.userId))) return "hidden_locked";
  return "ok";
}

/** The people of a group game `viewerId` is blocked with either way (left out of their view of it). One query. */
export async function groupHiddenPeople(viewerId: string): Promise<Set<string>> {
  return getBlockedEitherWayIds(viewerId);
}

/** The Word Tiles list's group games for one person: open ones (settled first) and the few most recent ended ones. */
export async function listGroupsFor(viewer: { id: string; name: string | null }, now: Date): Promise<GroupMatchView[]> {
  const rows = await prisma.gameMatch.findMany({
    where: { isGroup: true, players: { some: { userId: viewer.id, status: { in: GROUP_PRESENT } } } },
    orderBy: { updatedAt: "desc" },
    take: 50,
    select: GROUP_SELECT,
  });
  const hide = await groupHiddenPeople(viewer.id);
  const open: GroupMatchView[] = [];
  const ended: { view: GroupMatchView; at: number }[] = [];
  for (const found of rows) {
    if ((await groupAccess(found, viewer.id)) !== "ok") continue;
    const row = found.status === "INVITED" || found.status === "ACTIVE" ? await settleGroup(found, now, viewer) : found;
    const view = groupViewOf(row, viewer.id, hide);
    if (!view) continue;
    if (view.status === "INVITED" || view.status === "ACTIVE") open.push(view);
    else ended.push({ view, at: (row.finishedAt ?? row.updatedAt).getTime() });
  }
  ended.sort((a, b) => b.at - a.at);
  return [...open, ...ended.slice(0, MATCH_RECENT_FINISHED).map((e) => e.view)];
}

/** How many open group games this person hosts (lobbies and games in progress), across all spaces. */
export function countOpenGroupsHostedBy(userId: string) {
  return prisma.gameMatch.count({ where: { isGroup: true, inviterId: userId, status: { in: ["INVITED", "ACTIVE"] } } });
}

/** Writes "looked at it" for this person (the caller throttles). */
export async function markGroupSeen(matchId: string, userId: string, now: Date) {
  await prisma.gameMatchPlayer.updateMany({ where: { matchId, userId }, data: { seenAt: now } });
}
