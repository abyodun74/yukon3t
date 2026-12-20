import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { getBlockedEitherWayIds, isBlockedEitherWay } from "@/lib/blocks";
import { isAccountVerified } from "@/lib/account-verification";
import { isDemoContactRefused } from "@/lib/app-review-demo";
import { collabHiddenByBlock } from "@/lib/collab-visibility";
import { collabHiddenFromViewer } from "@/lib/collab-visibility-server";
import { getHiddenState, getHiddenPeerIds, isHiddenUnlocked } from "@/lib/hidden-chats";
import { HIDDEN_PUSH_TYPE } from "@/lib/hidden-chats-rules";
import { pushActivityNotification, pushActivityNotificationWithBody, pushTitledActivityNotification } from "@/lib/notify-push";
import { sendPushToUser } from "@/lib/push";
import { sendFcmActivityToUser } from "@/lib/fcm";
import { hiddenPush, noticePushLine, noticePushTitle } from "@/lib/push-text";
import { encodeNotice, noticeStandsAlone, type Notice } from "@/lib/notification-notice";
import { notifyBadgeChange, publishEvents } from "@/lib/realtime-server";
import { REALTIME_CHANNELS } from "@/lib/realtime-channels";
import { gameMatchHref } from "@/lib/notification-href";
import {
  MATCH_IDLE_TTL_MS,
  MATCH_OPPONENT_PAGE,
  MATCH_RECENT_FINISHED,
  PLAY_AGAIN_STANDING_STATUSES,
  buildMatchView,
  isOpenStatus,
  lapsedTransition,
  opponentOf,
  playAgainAllowed,
  shouldPushTurn,
  type MatchContext,
  type MatchGame,
  type MatchPerson,
  type MatchRow,
  type MatchSpaceKind,
  type MatchSpaceView,
  type MatchVenueView,
  type MatchView,
  type PlayAgainRow,
} from "@/lib/games/matches";
import { seriesRootOf, seriesState, type SeriesState } from "@/lib/games/match-series";
import { wordTilesDictionary } from "@/lib/games/word-tiles/dictionary-server";
import { isWordTilesMatchSecret, wordTilesMatchRandom } from "@/lib/games/word-tiles/match-random";
import { isMatchSecret, matchRandom, matchSecretCacheKey } from "@/lib/games/match-random";

// Server half of shared Games hub matches (rules and framing: src/lib/games/matches.ts). Server-only: only
// actions/game-matches.ts, actions/blocks.ts and app/games/page.tsx (matchGameKeyFor, to open a match link on its
// game) import it (matches-guards.test.ts checks). Every query
// uses an exact select (never a User row): a person is an id, a display name and a username.
// Word Tiles (Phase 6) and Bowling online: `secretSeed` is selected here because the referee needs it (matchContext),
// and it goes no further: views are built field by field (matches.ts buildMatchView) and never carry it, the other
// player's rack, the bag's order or a release not yet thrown; the data export (match-export.ts) never selects it.

export const MATCH_SELECT = {
  id: true,
  gameKey: true,
  spaceKind: true,
  circleId: true,
  collabId: true,
  inviterId: true,
  inviteeId: true,
  firstMoverId: true,
  status: true,
  moves: true,
  moveCount: true,
  winnerId: true,
  endReason: true,
  inviteExpiresAt: true,
  lastMoveAt: true,
  inviterSeenAt: true,
  inviteeSeenAt: true,
  createdAt: true,
  respondedAt: true,
  finishedAt: true,
  updatedAt: true,
  secretSeed: true,
  isGroup: true,
  level: true,
  seriesGame: true,
  seriesId: true,
} as const satisfies Prisma.GameMatchSelect;

const PERSON_SELECT = { id: true, name: true, username: true } as const;

/** A match with what its view needs: both players' names and the space's name (and a Collab's author, for blocks). */
const MATCH_WITH_PEOPLE_SELECT = {
  ...MATCH_SELECT,
  inviter: { select: PERSON_SELECT },
  invitee: { select: PERSON_SELECT },
  circle: { select: { id: true, name: true } },
  collab: { select: { id: true, title: true, authorId: true } },
} as const satisfies Prisma.GameMatchSelect;

type MatchWithPeople = Prisma.GameMatchGetPayload<{ select: typeof MATCH_WITH_PEOPLE_SELECT }>;

export type MatchSpace = { kind: MatchSpaceKind; id: string };
/**
 * Where a two-player match is played: a Circle or Collab (MatchSpace), or between two people with an accepted
 * connection (Phase C). Group games only ever take a MatchSpace; shared ghost runs also take CONNECTION
 * (ghosts-data.ts).
 */
export type MatchVenue = MatchSpace | { kind: "CONNECTION" };

/** A Circle or Collab match's space; null for anything else (a CONNECTION match has no space). */
export function spaceOfMatch(match: Pick<MatchRow, "circleId" | "collabId"> & { spaceKind: string }): MatchSpace | null {
  if (match.spaceKind === "CIRCLE" && match.circleId) return { kind: "CIRCLE", id: match.circleId };
  if (match.spaceKind === "COLLAB" && match.collabId) return { kind: "COLLAB", id: match.collabId };
  return null;
}

/**
 * A two-player match's venue: its Circle or Collab (spaceOfMatch), or CONNECTION for a match between two connections
 * (no Circle, no Collab, as the venue CHECK requires); null for anything else.
 */
export function venueOfMatch(match: Pick<MatchRow, "circleId" | "collabId"> & { spaceKind: string }): MatchVenue | null {
  if (match.spaceKind === "CONNECTION") return match.circleId === null && match.collabId === null ? { kind: "CONNECTION" } : null;
  return spaceOfMatch(match);
}

/** Whether the two have an accepted connection, whichever of them asked (the litPairEligible query shape). */
export async function acceptedConnectionBetween(userId: string, otherId: string): Promise<boolean> {
  const row = await prisma.connection.findFirst({
    where: {
      status: "ACCEPTED",
      OR: [
        { requesterId: userId, targetId: otherId },
        { requesterId: otherId, targetId: userId },
      ],
    },
    select: { id: true },
  });
  return row !== null;
}

/**
 * Whether `userId` belongs to the space, and its name: a Circle membership; a Collab participant row (the author has
 * one too) whose Collab isn't hidden from them by a block either way with its author (src/lib/collab-visibility.ts).
 */
export async function memberOfSpace(userId: string, space: MatchSpace): Promise<{ name: string } | null> {
  if (space.kind === "CIRCLE") {
    const row = await prisma.circleMembership.findUnique({
      where: { userId_circleId: { userId, circleId: space.id } },
      select: { circle: { select: { name: true } } },
    });
    return row ? { name: row.circle.name } : null;
  }
  const row = await prisma.collabParticipant.findUnique({
    where: { userId_collabId: { userId, collabId: space.id } },
    select: { collab: { select: { title: true, authorId: true } } },
  });
  if (!row) return null;
  return (await collabHiddenFromViewer(row.collab, userId)) ? null : { name: row.collab.title };
}

/** The hidden-chat peers whose matches stay behind this person's PIN right now (none while the unlock is live). */
export async function lockedPeerIds(userId: string): Promise<Set<string>> {
  if (await isHiddenUnlocked(userId)) return new Set();
  return new Set((await getHiddenState(userId)).peerIds);
}

/**
 * Whether `actor` and `otherId` may play in `venue` now: two different people, the other account active, verified, not
 * a guest preview and on the same side of the App Review demo line, no block either way, and both belong to the space
 * (a Circle or Collab) or, for CONNECTION, have an accepted connection either way. Every refusal is the same `false`
 * (the caller answers a generic "unavailable"), so nothing reveals which it was.
 */
export async function pairPlayable(
  actor: { id: string; isAppReviewDemo: boolean },
  otherId: string,
  venue: MatchVenue,
): Promise<boolean> {
  if (actor.id === otherId) return false;
  const [other, blocked, actorIn, otherIn] = await Promise.all([
    prisma.user.findUnique({
      where: { id: otherId },
      select: { status: true, isGuestPreview: true, isAppReviewDemo: true, emailVerified: true, phoneVerifiedAt: true },
    }),
    isBlockedEitherWay(actor.id, otherId),
    venue.kind === "CONNECTION" ? acceptedConnectionBetween(actor.id, otherId) : memberOfSpace(actor.id, venue),
    venue.kind === "CONNECTION" ? true : memberOfSpace(otherId, venue),
  ]);
  if (!other || other.status !== "ACTIVE" || other.isGuestPreview || !isAccountVerified(other)) return false;
  return !isDemoContactRefused(actor, other) && !blocked && Boolean(actorIn) && Boolean(otherIn);
}

/**
 * One two-player match with its people and space, or null. A Word Tiles group game (isGroup) is never one: its people
 * are GameMatchPlayer rows, and it goes through group-matches-data.ts and actions/game-group-matches.ts only.
 */
export async function loadMatch(matchId: string): Promise<MatchWithPeople | null> {
  const row = await prisma.gameMatch.findUnique({ where: { id: matchId }, select: MATCH_WITH_PEOPLE_SELECT });
  return row && row.isGroup !== true ? row : null;
}

function spaceView(match: MatchWithPeople): MatchVenueView | null {
  if (match.spaceKind === "CIRCLE" && match.circle) return { kind: "CIRCLE", id: match.circle.id, name: match.circle.name };
  if (match.spaceKind === "COLLAB" && match.collab) return { kind: "COLLAB", id: match.collab.id, name: match.collab.title };
  if (match.spaceKind === "CONNECTION" && venueOfMatch(match)) return { kind: "CONNECTION", id: null, name: null };
  return null;
}

/**
 * What the rules of a match's game need from the server: for Word Tiles, the dictionary and the match's own secret
 * generator (word-tiles/match-random.ts); for Bowling, the release wobble of each player's throws from the match's
 * secret (match-random.ts, label "release:<player>:<that player's throw index>", player 0 = the first mover). Every
 * other game needs nothing here (Tic-Tac-Toe's level, its board, is read from the row itself by the rules in matches.ts).
 */
export function matchContext(match: Pick<MatchRow, "id" | "gameKey" | "secretSeed">): MatchContext {
  if (match.gameKey === "bowling" && isMatchSecret(match.secretSeed)) {
    const random = matchRandom(match.secretSeed);
    return {
      bowling: {
        wobble: (player, index) => random(`release:${player}:${index}`),
        cacheKey: matchSecretCacheKey(match.id, match.secretSeed),
      },
    };
  }
  if (match.gameKey !== "wordTiles" || !isWordTilesMatchSecret(match.secretSeed)) return {};
  return { wordTiles: { dict: wordTilesDictionary(), random: wordTilesMatchRandom(match.secretSeed), cacheKey: match.id } };
}

/**
 * `rematch`: the match's standing play-again match (rematchesOf), or null when there is none. `series`: where its best
 * of three stands (seriesStatesOf), null for a single game.
 */
export function viewOf(
  match: MatchWithPeople,
  viewerId: string,
  rematch: PlayAgainRow | null,
  series: SeriesState | null,
): MatchView | null {
  const space = spaceView(match);
  if (!space) return null;
  const opponent: MatchPerson = match.inviterId === viewerId ? match.invitee : match.inviter;
  return buildMatchView(match, viewerId, opponent, space, matchContext(match), rematch, series);
}

/** The columns a best of three is worked out from (match-series.ts SeriesGameRow). */
const SERIES_GAME_SELECT = {
  id: true,
  inviterId: true,
  inviteeId: true,
  firstMoverId: true,
  status: true,
  winnerId: true,
  endReason: true,
  finishedAt: true,
  seriesGame: true,
  seriesId: true,
} as const satisfies Prisma.GameMatchSelect;

/**
 * Where the best of three of each of these matches stands (match-series.ts seriesState), by the series' first game's
 * id: ONE query for the lot (each series' first game and every game pointing at it, at most SERIES_MAX_GAMES each).
 * Nothing is read when none of them is a game of a series.
 */
export async function seriesStatesOf(
  matches: Array<Pick<MatchRow, "id" | "seriesGame" | "seriesId">>,
  now: Date,
): Promise<Map<string, SeriesState>> {
  const roots = [...new Set(matches.map(seriesRootOf).filter((id): id is string => id !== null))];
  const out = new Map<string, SeriesState>();
  if (roots.length === 0) return out;
  const rows = await prisma.gameMatch.findMany({
    where: { isGroup: false, OR: [{ id: { in: roots } }, { seriesId: { in: roots } }] },
    select: SERIES_GAME_SELECT,
  });
  for (const root of roots) {
    const state = seriesState(rows.filter((r) => r.id === root || r.seriesId === root), now);
    if (state) out.set(root, state);
  }
  return out;
}

/** The best of three one match belongs to, as it stands now; null for a single game. */
export async function seriesStateOf(match: Pick<MatchRow, "id" | "seriesGame" | "seriesId">, now: Date): Promise<SeriesState | null> {
  const root = seriesRootOf(match);
  if (root === null) return null;
  return (await seriesStatesOf([match], now)).get(root) ?? null;
}

/**
 * The standing play-again match of each of these matches that offers one (playAgainAllowed), by the finished match's
 * id: one query for the lot. Standing = accepted (being played or played), or an invite not yet run out (a lapsed one
 * reads as none, before anything settles it). Nothing is read for matches that don't offer "Play again".
 */
export async function rematchesOf(
  matches: Array<Pick<MatchRow, "id" | "status" | "endReason">>,
  now: Date,
): Promise<Map<string, PlayAgainRow>> {
  const ids = matches.filter(playAgainAllowed).map((m) => m.id);
  const out = new Map<string, PlayAgainRow>();
  if (ids.length === 0) return out;
  const rows = await prisma.gameMatch.findMany({
    where: {
      rematchOfId: { in: ids },
      isGroup: false,
      OR: [{ status: { in: ["ACTIVE", "FINISHED"] } }, { status: "INVITED", inviteExpiresAt: { gt: now } }],
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, rematchOfId: true, status: true, inviterId: true },
  });
  for (const { rematchOfId, ...row } of rows) if (rematchOfId && !out.has(rematchOfId)) out.set(rematchOfId, row);
  return out;
}

/**
 * One match's view with its "Play again" state (one lookup, only for a match that offers it) and, for a game of a best
 * of three, its series (one lookup, only for such a game).
 */
export async function viewWithPlayAgain(match: MatchWithPeople, viewerId: string, now: Date): Promise<MatchView | null> {
  const [rematches, series] = await Promise.all([rematchesOf([match], now), seriesStateOf(match, now)]);
  return viewOf(match, viewerId, rematches.get(match.id) ?? null, series);
}

/**
 * The standing play-again match of finished match `previousId` (asked, being played or played) as it is now, a lapse
 * applied (an invite that has run out becomes EXPIRED and no longer stands); null when there is none.
 */
export async function findRematch(previousId: string, now: Date): Promise<MatchWithPeople | null> {
  const row = await prisma.gameMatch.findFirst({
    where: { rematchOfId: previousId, isGroup: false, status: { in: [...PLAY_AGAIN_STANDING_STATUSES] } },
    orderBy: { createdAt: "desc" },
    select: MATCH_WITH_PEOPLE_SELECT,
  });
  if (!row) return null;
  const match = await settleLapsedMatch(row, now);
  return match.status === "EXPIRED" ? null : match;
}

/**
 * Applies a lapse (unanswered invite past its expiry, or an active match idle too long) to one match, guarded on the
 * status it had, and returns the match as it now is. An expired invite's bell row is deleted.
 */
export async function settleLapsedMatch(match: MatchWithPeople, now: Date): Promise<MatchWithPeople> {
  const lapse = lapsedTransition(match, now);
  if (!lapse) return match;
  const result = await prisma.gameMatch.updateMany({
    where: { id: match.id, status: match.status, moveCount: match.moveCount },
    data: { ...lapse, openPairKey: null, finishedAt: now },
  });
  if (result.count > 0 && lapse.status === "EXPIRED") await deleteInviteNotifications(match.id, match.inviteeId);
  if (result.count > 0) await signalPlayers([match.inviterId, match.inviteeId]);
  return (await loadMatch(match.id)) ?? match;
}

/** Ends a match that can no longer go on (a block, someone left the space, an account no longer active): no result. */
export async function endUnavailableMatch(match: Pick<MatchRow, "id" | "status" | "inviterId" | "inviteeId">, now: Date) {
  if (!isOpenStatus(match.status)) return;
  const data =
    match.status === "INVITED"
      ? { status: "CANCELLED" as const, openPairKey: null, finishedAt: now }
      : { status: "FINISHED" as const, endReason: "ENDED" as const, winnerId: null, openPairKey: null, finishedAt: now };
  const result = await prisma.gameMatch.updateMany({ where: { id: match.id, status: match.status }, data });
  if (result.count > 0) {
    if (match.status === "INVITED") await deleteInviteNotifications(match.id, match.inviteeId);
    await signalPlayers([match.inviterId, match.inviteeId]);
  }
}

/**
 * The open matches of two people end when one blocks the other (blockUser runs these in its transaction): an invite
 * is cancelled, an active match ends with no result.
 */
export function endGameMatchesBetween(userId: string, otherId: string) {
  const pair = {
    isGroup: false,
    OR: [
      { inviterId: userId, inviteeId: otherId },
      { inviterId: otherId, inviteeId: userId },
    ],
  };
  const now = new Date();
  return [
    prisma.gameMatch.updateMany({
      where: { ...pair, status: "INVITED" },
      data: { status: "CANCELLED", openPairKey: null, finishedAt: now },
    }),
    prisma.gameMatch.updateMany({
      where: { ...pair, status: "ACTIVE" },
      data: { status: "FINISHED", endReason: "ENDED", winnerId: null, openPairKey: null, finishedAt: now },
    }),
  ];
}

/** Tells the players' open hubs to refetch (a thin signal: no match id, nothing about what changed). */
export function signalPlayers(userIds: string[]): Promise<void> {
  return publishEvents([...new Set(userIds)].map((id) => ({ channel: REALTIME_CHANNELS.gameMatches(id), event: "changed" })));
}

/** Records that `userId` looked at the match (at most every MATCH_SEEN_WRITE_EVERY_MS; the caller decides). */
export async function markMatchSeen(match: Pick<MatchRow, "id" | "inviterId">, userId: string, now: Date) {
  await prisma.gameMatch.updateMany({
    where: { id: match.id },
    data: match.inviterId === userId ? { inviterSeenAt: now } : { inviteeSeenAt: now },
  });
}

/** Marks this person's unread bell rows about the match read (they are looking at it now). */
export async function markMatchNotificationsRead(matchId: string, userId: string) {
  const result = await prisma.notification.updateMany({
    where: { recipientId: userId, gameMatchId: matchId, readAt: null },
    data: { readAt: new Date() },
  });
  if (result.count > 0) await notifyBadgeChange(userId);
}

/** Deletes an invite's bell row (it only ever goes to the invitee) once the invite is cancelled or has run out. */
export async function deleteInviteNotifications(matchId: string, inviteeId: string) {
  const result = await prisma.notification.deleteMany({
    where: { gameMatchId: matchId, type: "GAME_MATCH_INVITE", recipientId: inviteeId },
  });
  if (result.count > 0) await notifyBadgeChange(inviteeId);
}

/**
 * The recipient's own "Game notifications" switch (User.gameNotifications, Settings -> Notifications; on by default).
 * Off, or the account gone: no bell row and no push of either game type (not even the neutral hidden-chat push). The
 * match itself, its realtime refresh signal and the match list are untouched.
 */
export async function wantsGameNotifications(recipientId: string): Promise<boolean> {
  const row = await prisma.user.findUnique({ where: { id: recipientId }, select: { gameNotifications: true } });
  return row?.gameNotifications === true;
}

/** A neutral push to someone hiding a 1:1 chat with the actor: no name, no bell row (gift-delivery.ts does the same). */
async function hiddenNotice(recipientId: string) {
  await sendPushToUser(recipientId, hiddenPush);
  await sendFcmActivityToUser(recipientId, (locale) => ({ ...hiddenPush(locale), type: HIDDEN_PUSH_TYPE }));
}

/**
 * "<name> invited you to play a game" (the wording names no game: one notification type serves every match game): one bell row (gameMatchId set) and a push in the invitee's language.
 * Someone hiding a 1:1 chat with the inviter gets a neutral push and no row; someone with Game notifications off gets
 * nothing. Best-effort: never undoes the invite.
 */
export async function notifyMatchInvite(matchId: string, inviter: { id: string; name: string | null }, inviteeId: string) {
  try {
    if (!(await wantsGameNotifications(inviteeId))) return;
    if ((await getHiddenPeerIds(inviteeId)).includes(inviter.id)) {
      await hiddenNotice(inviteeId);
      return;
    }
    await prisma.notification.create({
      data: { recipientId: inviteeId, actorId: inviter.id, type: "GAME_MATCH_INVITE", gameMatchId: matchId },
      select: { id: true },
    });
    await notifyBadgeChange(inviteeId);
    await pushActivityNotification(inviteeId, "GAME_MATCH_INVITE", inviter.name, gameMatchHref(matchId));
  } catch (err) {
    console.error("[notifyMatchInvite] failed", err);
  }
}

/**
 * A turn notice to the player whose turn it now is (or who just saw the game end): one unread bell row per match,
 * bumped to the top rather than repeated, and a push only when they aren't looking at the match (shouldPushTurn on
 * their last-seen time). Hidden-chat peers get the neutral push (when due) and no row; someone with Game notifications
 * off gets nothing. Best-effort.
 * `notice` (notification-notice.ts) words it: a move in that game or the move that finished it (matches.ts
 * matchMoveNotice: "<name> dropped a disc in your game of Four in a Row", "<name> finished your game of Chess: it's
 * theirs"), a resignation (matchResignedNotice: "<name> resigned your game of Chess: it's yours"), or a turn that isn't
 * a move (an accepted invite or the next game of a best of three where the recipient
 * moves first, a group game someone left). It is stored in messageData and is the push's line; a notice that stands
 * alone (noticeStandsAlone) is pushed under its own title instead of the actor's name. Every write sets messageData, so
 * a later move bumping the row replaces an earlier notice. No English `message` is written: a row without a notice (or
 * a build that doesn't know the kind, or a row stored before notices named the game) shows the type's usual sentence
 * ("played their move in your game").
 */
export async function notifyMatchTurn(
  matchId: string,
  actor: { id: string; name: string | null },
  recipientId: string,
  recipientSeenAt: Date | null,
  now: Date,
  notice?: Notice,
) {
  try {
    if (!(await wantsGameNotifications(recipientId))) return;
    const push = shouldPushTurn(recipientSeenAt, now);
    if ((await getHiddenPeerIds(recipientId)).includes(actor.id)) {
      if (push) await hiddenNotice(recipientId);
      return;
    }
    const messageData = notice ? encodeNotice(notice) : null;
    const existing = await prisma.notification.findFirst({
      where: { recipientId, gameMatchId: matchId, type: "GAME_MATCH_TURN", readAt: null },
      select: { id: true },
    });
    if (existing) {
      await prisma.notification.update({ where: { id: existing.id }, data: { createdAt: now, actorId: actor.id, messageData } });
    } else {
      await prisma.notification.create({
        data: { recipientId, actorId: actor.id, type: "GAME_MATCH_TURN", gameMatchId: matchId, messageData },
        select: { id: true },
      });
    }
    await notifyBadgeChange(recipientId);
    if (push) {
      const url = gameMatchHref(matchId);
      if (notice && noticeStandsAlone(notice)) {
        await pushTitledActivityNotification(recipientId, "GAME_MATCH_TURN", (locale) => noticePushTitle(notice, locale)!, (locale) => noticePushLine(notice, "GAME_MATCH_TURN", locale), url);
      } else if (notice) {
        await pushActivityNotificationWithBody(recipientId, "GAME_MATCH_TURN", actor.name, (locale) => noticePushLine(notice, "GAME_MATCH_TURN", locale), url);
      } else {
        await pushActivityNotification(recipientId, "GAME_MATCH_TURN", actor.name, url);
      }
    }
  } catch (err) {
    console.error("[notifyMatchTurn] failed", err);
  }
}

/**
 * A Word Tiles group game has started (group-matches-data.ts): GAME_MATCH_STARTED to an accepted player who isn't first
 * (actor = the first player: "<name> goes first in your new Word Tiles group game"), GAME_MATCH_STARTED_YOU_FIRST to the
 * first player instead of a turn notice (actor = whoever started it). The same rules as notifyMatchTurn: the
 * recipient's Game notifications switch first; a hidden-chat peer gets the neutral push (when due) and no row; a push
 * only when they aren't looking at the game (shouldPushTurn on their last-seen time). Best-effort.
 */
export async function notifyMatchStarted(
  matchId: string,
  type: "GAME_MATCH_STARTED" | "GAME_MATCH_STARTED_YOU_FIRST",
  actor: { id: string; name: string | null },
  recipientId: string,
  recipientSeenAt: Date | null,
  now: Date,
) {
  try {
    if (!(await wantsGameNotifications(recipientId))) return;
    const push = shouldPushTurn(recipientSeenAt, now);
    if ((await getHiddenPeerIds(recipientId)).includes(actor.id)) {
      if (push) await hiddenNotice(recipientId);
      return;
    }
    await prisma.notification.create({ data: { recipientId, actorId: actor.id, type, gameMatchId: matchId }, select: { id: true } });
    await notifyBadgeChange(recipientId);
    if (push) await pushActivityNotification(recipientId, type, actor.name, gameMatchHref(matchId));
  } catch (err) {
    console.error("[notifyMatchStarted] failed", err);
  }
}

/** Lapses this person's own stale invites and idle matches (lazily, when their hub asks; no cron). */
export async function settleLapsedMatchesFor(userId: string, now: Date) {
  const mine = { isGroup: false, OR: [{ inviterId: userId }, { inviteeId: userId }] };
  const idleCutoff = new Date(now.getTime() - MATCH_IDLE_TTL_MS);
  const [expiring, idle] = await Promise.all([
    prisma.gameMatch.findMany({
      where: { ...mine, status: "INVITED", inviteExpiresAt: { lte: now } },
      select: MATCH_WITH_PEOPLE_SELECT,
      take: 50,
    }),
    prisma.gameMatch.findMany({
      where: {
        ...mine,
        status: "ACTIVE",
        OR: [{ lastMoveAt: { lte: idleCutoff } }, { lastMoveAt: null, respondedAt: { lte: idleCutoff } }],
      },
      select: MATCH_WITH_PEOPLE_SELECT,
      take: 50,
    }),
  ]);
  for (const match of [...expiring, ...idle]) await settleLapsedMatch(match, now);
}

/**
 * The hub's list for one person: their open invites and matches, and their few most recent finished ones. Left out:
 * matches with someone blocked either way, in a Collab hidden from them by a block with its author, and (until the PIN
 * unlock is live) with a hidden-chat peer.
 */
export async function listMatchesFor(userId: string, now: Date, game?: MatchGame): Promise<MatchView[]> {
  await settleLapsedMatchesFor(userId, now);
  const [blocked, locked] = await Promise.all([getBlockedEitherWayIds(userId), lockedPeerIds(userId)]);
  const mine = { isGroup: false, OR: [{ inviterId: userId }, { inviteeId: userId }], ...(game ? { gameKey: game } : {}) };
  const [open, finished] = await Promise.all([
    prisma.gameMatch.findMany({
      where: { ...mine, status: { in: ["INVITED", "ACTIVE"] } },
      orderBy: { updatedAt: "desc" },
      take: 50,
      select: MATCH_WITH_PEOPLE_SELECT,
    }),
    prisma.gameMatch.findMany({
      where: { ...mine, status: "FINISHED" },
      orderBy: { finishedAt: "desc" },
      take: MATCH_RECENT_FINISHED,
      select: MATCH_WITH_PEOPLE_SELECT,
    }),
  ]);
  const shown = [...open, ...finished].filter((match) => {
    const other = opponentOf(match, userId);
    if (blocked.has(other) || locked.has(other)) return false;
    return !(match.collab && collabHiddenByBlock(match.collab, userId, blocked.has(match.collab.authorId)));
  });
  const [rematches, series] = await Promise.all([rematchesOf(shown, now), seriesStatesOf(shown, now)]);
  const out: MatchView[] = [];
  for (const match of shown) {
    const root = seriesRootOf(match);
    const view = viewOf(match, userId, rematches.get(match.id) ?? null, root === null ? null : (series.get(root) ?? null));
    if (view) out.push(view);
  }
  return out;
}

/** The Circles and Collabs this person can start a match in (up to 100 of each, newest first). */
export async function listSpacesFor(userId: string): Promise<MatchSpaceView[]> {
  const [blocked, circles, collabs] = await Promise.all([
    getBlockedEitherWayIds(userId),
    prisma.circleMembership.findMany({
      where: { userId },
      orderBy: { joinedAt: "desc" },
      take: 100,
      select: { circle: { select: { id: true, name: true } } },
    }),
    prisma.collabParticipant.findMany({
      where: { userId },
      orderBy: { joinedAt: "desc" },
      take: 100,
      select: { collab: { select: { id: true, title: true, authorId: true } } },
    }),
  ]);
  return [
    ...circles.map((r): MatchSpaceView => ({ kind: "CIRCLE", id: r.circle.id, name: r.circle.name })),
    ...collabs
      .filter((r) => !collabHiddenByBlock(r.collab, userId, blocked.has(r.collab.authorId)))
      .map((r): MatchSpaceView => ({ kind: "COLLAB", id: r.collab.id, name: r.collab.title })),
  ];
}

/**
 * Members of a space this person could invite: not themselves, active, verified, not a guest, on the same side of the
 * App Review demo line, nobody blocked either way with them (or, in a Collab, with its author: it doesn't exist for
 * them), and no hidden-chat peer (until the PIN unlock is live). At most MATCH_OPPONENT_PAGE, matched on name or
 * username when `query` is given. The caller has checked the viewer belongs to the space.
 */
export async function listOpponentsFor(
  viewer: { id: string; isAppReviewDemo: boolean },
  space: MatchSpace,
  query: string | undefined,
): Promise<MatchPerson[]> {
  const [blocked, locked] = await Promise.all([getBlockedEitherWayIds(viewer.id), lockedPeerIds(viewer.id)]);
  const excluded = new Set<string>([viewer.id, ...blocked, ...locked]);
  if (space.kind === "COLLAB") {
    const collab = await prisma.collabBoardPost.findUnique({ where: { id: space.id }, select: { authorId: true } });
    if (!collab || (await collabHiddenFromViewer(collab, viewer.id))) return [];
    for (const id of await getBlockedEitherWayIds(collab.authorId)) excluded.add(id);
  }
  const q = query?.trim();
  const userWhere: Prisma.UserWhereInput = {
    id: { notIn: [...excluded] },
    status: "ACTIVE",
    isGuestPreview: false,
    isAppReviewDemo: viewer.isAppReviewDemo,
    AND: [
      { OR: [{ emailVerified: { not: null } }, { phoneVerifiedAt: { not: null } }] },
      ...(q
        ? [{ OR: [{ name: { contains: q, mode: "insensitive" as const } }, { username: { contains: q, mode: "insensitive" as const } }] }]
        : []),
    ],
  };
  const rows =
    space.kind === "CIRCLE"
      ? await prisma.circleMembership.findMany({
          where: { circleId: space.id, user: userWhere },
          orderBy: { joinedAt: "asc" },
          take: MATCH_OPPONENT_PAGE,
          select: { user: { select: PERSON_SELECT } },
        })
      : await prisma.collabParticipant.findMany({
          where: { collabId: space.id, user: userWhere },
          orderBy: { joinedAt: "asc" },
          take: MATCH_OPPONENT_PAGE,
          select: { user: { select: PERSON_SELECT } },
        });
  return rows.map((r) => r.user);
}

/**
 * The viewer's accepted connections (whichever of them asked) they could invite to a match with no Circle or Collab
 * (Phase C, CONNECTION): the same exclusions as listOpponentsFor (not themselves, active, verified, not a guest, on the
 * same side of the App Review demo line, nobody blocked either way, no hidden-chat peer until the PIN unlock is live).
 * At most MATCH_OPPONENT_PAGE, by name, matched on name or username when `query` is given.
 */
export async function listConnectionOpponentsFor(
  viewer: { id: string; isAppReviewDemo: boolean },
  query: string | undefined,
): Promise<MatchPerson[]> {
  const [blocked, locked] = await Promise.all([getBlockedEitherWayIds(viewer.id), lockedPeerIds(viewer.id)]);
  const excluded = new Set<string>([viewer.id, ...blocked, ...locked]);
  const q = query?.trim();
  return prisma.user.findMany({
    where: {
      id: { notIn: [...excluded] },
      status: "ACTIVE",
      isGuestPreview: false,
      isAppReviewDemo: viewer.isAppReviewDemo,
      AND: [
        {
          OR: [
            { sentConnections: { some: { targetId: viewer.id, status: "ACCEPTED" } } },
            { receivedConnections: { some: { requesterId: viewer.id, status: "ACCEPTED" } } },
          ],
        },
        { OR: [{ emailVerified: { not: null } }, { phoneVerifiedAt: { not: null } }] },
        ...(q
          ? [{ OR: [{ name: { contains: q, mode: "insensitive" as const } }, { username: { contains: q, mode: "insensitive" as const } }] }]
          : []),
      ],
    },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: MATCH_OPPONENT_PAGE,
    select: PERSON_SELECT,
  });
}

/**
 * Which game a match link (`/games?match=<id>`) belongs to, so the hub opens on that game: only for one of its two
 * players (anyone else gets null, as for a match that doesn't exist). Nothing else is read; the actions decide
 * everything about the match itself (blocks, hidden chats, lapses) when the board loads it.
 */
export async function matchGameKeyFor(userId: string, matchId: string): Promise<string | null> {
  const row = await prisma.gameMatch.findFirst({
    // A Word Tiles group game (3-4 players) counts for anyone with a row in it (group-matches-data.ts).
    where: { id: matchId, OR: [{ inviterId: userId }, { inviteeId: userId }, { players: { some: { userId } } }] },
    select: { gameKey: true },
  });
  return row?.gameKey ?? null;
}

/** How many invites this person has sent that are still waiting for an answer. */
export function countOpenInvitesFrom(userId: string) {
  return prisma.gameMatch.count({ where: { isGroup: false, inviterId: userId, status: "INVITED" } });
}
