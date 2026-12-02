// Shared Games hub matches (Phase 3: Four in a Row between two people), pure and client-safe: the rules the server
// half (matches-data.ts) and the actions (actions/game-matches.ts) decide with, and the view a browser gets. Tests:
// matches.test.ts.
//
// Who may play whom: two people who both belong to the same Circle or Collab, inviting and answering only within a
// space they share (checked on every action, not just the invite), never across a block either way, never with an
// account that isn't active and verified, never a guest; a hidden-chat peer is left out of the picker and their matches
// stay behind the hidden-chats PIN (hidden_locked), like Lost in Translation's games.
// How a match goes: INVITED (expires unanswered after MATCH_INVITE_TTL_MS) -> ACTIVE on accept (or DECLINED /
// CANCELLED by the inviter / EXPIRED) -> FINISHED with an endReason. The invitee has the first disc and moves first.
// Every move is checked with the same pure rules as the board (four/rules.ts): the right player's turn, a legal
// column, nothing after the end; and is written under the move count the player's board was showing, so a double tap or
// a stale board gets "stale" and simply reloads. An ACTIVE match with no move for MATCH_IDLE_TTL_MS ends ABANDONED,
// with no result, the next time anyone looks.
// Framing (owner rule): only who won THIS game is shown. No scores, ratings, totals, streaks, win rates, leaderboards or
// prizes are stored or computed, and a match never changes anyone's solo levels.

import { FOUR_CELLS, playerOfMove, replayColumns, type FourState, type Player } from "@/lib/games/four/rules";
import type { GameKey } from "@/lib/games/registry";

/** The games that can be played as a shared match (Phase 3: Four in a Row only). */
export const MATCH_GAMES = ["fourInARow"] as const satisfies readonly GameKey[];
export type MatchGame = (typeof MATCH_GAMES)[number];

/** An invite left unanswered this long expires (the invitee's bell row goes with it). */
export const MATCH_INVITE_TTL_MS = 24 * 60 * 60 * 1000;
/** An active match with no move for this long ends with no result (abandoned). */
export const MATCH_IDLE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** "Your turn" is pushed only to a player who hasn't looked at the match for this long (they aren't watching it). */
export const MATCH_TURN_PUSH_AWAY_MS = 60 * 1000;
/** A player's "last looked at this match" time is written at most this often. */
export const MATCH_SEEN_WRITE_EVERY_MS = 15 * 1000;
/** Most open invites one person may have sent and not yet had answered. */
export const MATCH_MAX_OPEN_INVITES = 10;
/** How many members the opponent picker lists at once (searchable by name). */
export const MATCH_OPPONENT_PAGE = 30;
/** Finished matches the hub keeps listing (most recent first). */
export const MATCH_RECENT_FINISHED = 5;

export type MatchSpaceKind = "CIRCLE" | "COLLAB";
export type MatchStatus = "INVITED" | "ACTIVE" | "FINISHED" | "DECLINED" | "CANCELLED" | "EXPIRED";
export type MatchEnd = "FOUR_IN_A_ROW" | "DRAW" | "RESIGNED" | "ABANDONED" | "ENDED";

export type MatchError =
  | "invalid"
  | "rate_limited"
  | "unavailable"
  | "not_found"
  | "self"
  | "already_open"
  | "too_many_invites"
  | "hidden_locked"
  | "not_invited"
  | "expired"
  | "finished"
  | "not_your_turn"
  | "illegal_move"
  | "stale";

/** The match columns every rule reads (what matches-data selects). */
export type MatchRow = {
  id: string;
  gameKey: string;
  spaceKind: MatchSpaceKind;
  circleId: string | null;
  collabId: string | null;
  inviterId: string;
  inviteeId: string;
  status: MatchStatus;
  moves: string;
  moveCount: number;
  winnerId: string | null;
  endReason: MatchEnd | null;
  inviteExpiresAt: Date;
  lastMoveAt: Date | null;
  inviterSeenAt: Date | null;
  inviteeSeenAt: Date | null;
  createdAt: Date;
  respondedAt: Date | null;
  finishedAt: Date | null;
};

export function isMatchGame(value: unknown): value is MatchGame {
  return typeof value === "string" && (MATCH_GAMES as readonly string[]).includes(value);
}

/** The one-open-match-per-pair key (GameMatch.openPairKey while INVITED or ACTIVE): order-free in the two ids. */
export function matchPairKey(game: MatchGame, a: string, b: string): string {
  return a < b ? `${game}:${a}:${b}` : `${game}:${b}:${a}`;
}

/** Which disc `userId` plays: the invitee has the first disc (1) and moves first, the inviter the second (2). */
export function matchPlayerOf(match: Pick<MatchRow, "inviterId" | "inviteeId">, userId: string): Player | null {
  if (userId === match.inviteeId) return 1;
  if (userId === match.inviterId) return 2;
  return null;
}

export function matchUserOf(match: Pick<MatchRow, "inviterId" | "inviteeId">, player: Player): string {
  return player === 1 ? match.inviteeId : match.inviterId;
}

export function opponentOf(match: Pick<MatchRow, "inviterId" | "inviteeId">, userId: string): string {
  return userId === match.inviterId ? match.inviteeId : match.inviterId;
}

/** Whether the match still counts as open (holds its pair's openPairKey). */
export function isOpenStatus(status: MatchStatus): boolean {
  return status === "INVITED" || status === "ACTIVE";
}

/**
 * What a match left alone has turned into by `now`, if anything: an unanswered invite past its expiry -> EXPIRED; an
 * active match with no move (since it started) for MATCH_IDLE_TTL_MS -> FINISHED/ABANDONED. Null when nothing changes.
 */
export function lapsedTransition(
  match: Pick<MatchRow, "status" | "inviteExpiresAt" | "lastMoveAt" | "respondedAt" | "createdAt">,
  now: Date,
): { status: "EXPIRED" } | { status: "FINISHED"; endReason: "ABANDONED" } | null {
  if (match.status === "INVITED" && match.inviteExpiresAt.getTime() <= now.getTime()) return { status: "EXPIRED" };
  if (match.status === "ACTIVE") {
    const since = (match.lastMoveAt ?? match.respondedAt ?? match.createdAt).getTime();
    if (now.getTime() - since >= MATCH_IDLE_TTL_MS) return { status: "FINISHED", endReason: "ABANDONED" };
  }
  return null;
}

/** The game state of a stored move list (null only if the stored list were somehow illegal). */
export function matchState(moves: string): FourState | null {
  if (!/^[0-6]{0,42}$/.test(moves)) return null;
  return replayColumns([...moves].map(Number));
}

/** Whose turn it is in an active match: the user id, or null when it isn't active or the stored game is over. */
export function turnUserId(match: Pick<MatchRow, "status" | "moves" | "inviterId" | "inviteeId">): string | null {
  if (match.status !== "ACTIVE") return null;
  const state = matchState(match.moves);
  if (!state || state.over) return null;
  return matchUserOf(match, state.toMove);
}

export type MoveDecision =
  | { ok: true; state: FourState; finished: null | { endReason: "FOUR_IN_A_ROW" | "DRAW"; winnerId: string | null } }
  | { ok: false; error: MatchError };

/**
 * Checks one move by `userId` in `column`, made from a board that showed `expectedMoveCount` moves. Pure; the caller
 * writes the result guarded on that same count. Order: not a player -> not_found; the board was behind -> stale (it
 * also covers a double tap of the same move); not active -> finished / not_invited; not their turn; illegal column.
 */
export function decideMove(
  match: Pick<MatchRow, "status" | "moves" | "moveCount" | "inviterId" | "inviteeId">,
  userId: string,
  column: number,
  expectedMoveCount: number,
): MoveDecision {
  const me = matchPlayerOf(match, userId);
  if (!me) return { ok: false, error: "not_found" };
  if (expectedMoveCount !== match.moveCount) return { ok: false, error: "stale" };
  if (match.status === "INVITED") return { ok: false, error: "not_invited" };
  if (match.status !== "ACTIVE") return { ok: false, error: "finished" };
  const state = matchState(match.moves);
  if (!state || state.over) return { ok: false, error: "finished" };
  if (state.toMove !== me) return { ok: false, error: "not_your_turn" };
  const columns = [...match.moves].map(Number);
  const next = replayColumns([...columns, column]);
  if (!next || !Number.isInteger(column)) return { ok: false, error: "illegal_move" };
  if (!next.over) return { ok: true, state: next, finished: null };
  return {
    ok: true,
    state: next,
    finished: next.winner
      ? { endReason: "FOUR_IN_A_ROW", winnerId: matchUserOf(match, next.winner) }
      : { endReason: "DRAW", winnerId: null },
  };
}

/** Whether to push "your turn" to the player whose turn it now is: only when they aren't looking at the match. */
export function shouldPushTurn(recipientSeenAt: Date | null, now: Date): boolean {
  return !recipientSeenAt || now.getTime() - recipientSeenAt.getTime() >= MATCH_TURN_PUSH_AWAY_MS;
}

/** Whether a "looked at it" time is old enough to write again. */
export function seenWriteDue(seenAt: Date | null, now: Date): boolean {
  return !seenAt || now.getTime() - seenAt.getTime() >= MATCH_SEEN_WRITE_EVERY_MS;
}

// ---------- What a browser gets ----------

export type MatchPerson = { id: string; name: string | null; username: string | null };
export type MatchSpaceView = { kind: MatchSpaceKind; id: string; name: string };

/**
 * One match as a player sees it. Only the two players ever get it (the actions check). `you` is your disc (1 moves
 * first). `turn`: "you" / "them" while active, null otherwise. `result`: only this game's, from your side.
 */
export type MatchView = {
  id: string;
  game: MatchGame;
  space: MatchSpaceView;
  opponent: MatchPerson;
  youInvited: boolean;
  you: Player;
  status: MatchStatus;
  moves: string;
  moveCount: number;
  turn: "you" | "them" | null;
  result: null | { endReason: MatchEnd; winner: "you" | "them" | null };
  inviteExpiresAt: string;
  updatedAt: string;
};

export function buildMatchView(
  match: MatchRow & { updatedAt: Date },
  viewerId: string,
  opponent: MatchPerson,
  space: MatchSpaceView,
): MatchView | null {
  const you = matchPlayerOf(match, viewerId);
  if (!you || !isMatchGame(match.gameKey)) return null;
  const turnId = turnUserId(match);
  return {
    id: match.id,
    game: match.gameKey,
    space,
    opponent,
    youInvited: match.inviterId === viewerId,
    you,
    status: match.status,
    moves: match.moves,
    moveCount: match.moveCount,
    turn: turnId === null ? null : turnId === viewerId ? "you" : "them",
    result:
      match.status === "FINISHED" && match.endReason
        ? {
            endReason: match.endReason,
            winner: match.winnerId === null ? null : match.winnerId === viewerId ? "you" : "them",
          }
        : null,
    inviteExpiresAt: match.inviteExpiresAt.toISOString(),
    updatedAt: match.updatedAt.toISOString(),
  };
}

/** The disc a move at `index` was (for drawing a stored game): the invitee's on even indexes. */
export function discOfMove(index: number): Player {
  return playerOfMove(index);
}

/** Longest stored move list (a full board). */
export const MATCH_MAX_MOVES = FOUR_CELLS;
