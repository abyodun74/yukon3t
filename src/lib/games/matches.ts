// Shared Games hub matches (Phase 3: Four in a Row between two people; Phase 4 adds Chess and Phase 5 Pool and Snooker
// on the same infrastructure), pure and client-safe: the rules the server half (matches-data.ts) and the actions
// (actions/game-matches.ts) decide with, and the view a browser gets. Tests: matches.test.ts.
//
// Who may play whom: two people who both belong to the same Circle or Collab, inviting and answering only within a
// space they share, or (Phase C, spaceKind CONNECTION) two people with an accepted connection either way, no Circle or
// Collab needed (checked on every action, not just the invite), never across a block either way, never with an
// account that isn't active and verified, never a guest; a hidden-chat peer is left out of the picker and their matches
// stay behind the hidden-chats PIN (hidden_locked), like Lost in Translation's games.
// How a match goes: INVITED (expires unanswered after MATCH_INVITE_TTL_MS) -> ACTIVE on accept (or DECLINED /
// CANCELLED by the inviter / EXPIRED) -> FINISHED with an endReason. The first mover (GameMatch.firstMoverId; null on
// older rows = the invitee, and every new invite writes the invitee: owner decision, the invited person starts; a
// "Play again" match alternates instead, see Play again below) is player 1 and moves first (the first disc in Four in a Row, White in Chess, the break in Pool and Snooker). In
// Pool and Snooker a turn isn't one move: a shooter who pots legally shoots again, so whose turn it is comes from
// replaying the shots with the cue rules (cue/rules.ts), never from the move count, and every shot (angle, strength,
// spin, cue-ball placement as integers) is played through the same deterministic physics by the server, the referee.
// Phase 9 adds Tic-Tac-Toe, the first mover as X; a line ends it as FOUR_IN_A_ROW (the existing end value, used for any
// line, so no new enum value), a full board is a DRAW. Its board is the match's level (Phase E, chosen by the inviter,
// GameMatch.level, tttVariantOf): Beginner 3 x 3 three in a row, Intermediate 4 x 4 three in a row, Expert 5 x 5 four
// in a row. A row with no level (every match made before Phase E, and an invite that sends none) is the Expert board,
// TTT_MATCH_VARIANT, exactly as before. Every rule reads the level from the row itself (matchContextLevel).
// Every move is checked with the same pure rules as the board (MATCH_RULES below: four/rules.ts, chess/rules.ts): the
// right player's turn, a legal move, nothing after the end; and is written under the move count the player's board was
// showing, so a double tap or a stale board gets "stale" and simply reloads. An ACTIVE match with no move for
// MATCH_IDLE_TTL_MS ends ABANDONED, with no result, the next time anyone looks. There is no takeback in a match.
// Framing (owner rule): only who won THIS game is shown. No scores, ratings, totals, streaks, win rates, leaderboards or
// prizes are stored or computed, and a match never changes anyone's solo levels. One carve-out (Phase 6, Word Tiles):
// that game decides itself on points, so its view carries the two totals of THAT game only (worked out from its moves on
// every read, never stored, never added up across games). And one more (Phase D, best of three): a series' view says
// how many games of THAT series each player took, worked out from the series' own games on every read (match-series.ts),
// never stored, never carried into another series.
// Word Tiles also has hidden information (each player's rack, the bag's order): its rules need the match's server-only
// secret and the dictionary, which the server passes in as a MatchContext (matches-data.ts matchContext); without one,
// a Word Tiles game has no state here (a browser never replays it: it gets a view with only what it may see).
// Bowling online (part 1, bowling/match.ts) uses the same carve-out for its pins: a game is decided on THAT game's two
// totals (FINAL_TALLY; equal totals a DRAW). A move is one aimed throw; the server releases it with a wobble drawn
// from the match's secret (MatchContext.bowling, matches-data.ts) and its physics decides the pins, so whose turn it is
// comes from replaying the throws (a player bowls their whole frame), never from the move count. Without the context a
// Bowling game has no state here either. A Bowling match is in one of two formats, read from its level like
// Tic-Tac-Toe's board (bowlingFormatOf): NULL = the full ten-frame game, BOWLING_QUICK_LEVEL = a Quick game (three
// throws each, alternating, every one at a full rack, the pins added up; FINAL_TALLY or DRAW the same way; always a
// single game, so it is never part of a best of three).

import { FOUR_CELLS, formatColumns, playerOfMove, replayColumns, type Player } from "@/lib/games/four/rules";
import {
  CHESS_MAX_PLIES,
  UCI_MOVE_PATTERN,
  formatUciList,
  parseUciList,
  replayChess,
  type ChessStatus,
} from "@/lib/games/chess/rules";
import type { GameKey } from "@/lib/games/registry";
import { CUE_MATCH_MAX_SHOTS, playCueShot, replayCue, type CueState } from "@/lib/games/cue/rules";
import { SHOT_TOKEN_PATTERN, formatShot, parseShot, parseShotList } from "@/lib/games/cue/shot";
import { hashString } from "@/lib/games/seeded";
import type { CueGameKey } from "@/lib/games/cue/table";
import {
  playWordTilesMatch,
  replayWordTilesMatch,
  wordTilesMatchView,
  WORD_TILES_MATCH_MAX_TURNS,
  type WordTilesMatchServices,
  type WordTilesMatchView,
} from "@/lib/games/word-tiles/match";
import { WT_MOVE_TOKEN, type MoveError, type WordTilesState } from "@/lib/games/word-tiles/rules";
import {
  TTT_MATCH_VARIANT,
  TTT_MOVE_PATTERN,
  TTT_VARIANTS,
  formatCells,
  parseCells,
  replayCells,
  type TttState,
  type TttVariant,
} from "@/lib/games/tictactoe/rules";
import { GAME_DIFFICULTIES, type GameDifficulty } from "@/lib/games/progress";
import {
  BOWLING_MATCH_MAX_THROWS,
  bowlingMatchOutcome,
  bowlingMatchView,
  playBowlingMatch,
  replayBowlingMatch,
  type BowlingMatchServices,
  type BowlingMatchView,
} from "@/lib/games/bowling/match";
import { bowlingFormatOf, type BowlingMatchFormat } from "@/lib/games/bowling/format";
import type { BowlingGame } from "@/lib/games/bowling/game";
import type { SeriesState } from "@/lib/games/match-series";
import { NOTICE_GAMES, type Notice, type NoticeGame } from "@/lib/notification-notice";

/** The games that can be played as a shared match. */
export const MATCH_GAMES = ["fourInARow", "chess", "pool", "snooker", "wordTiles", "ticTacToe", "bowling"] as const satisfies readonly GameKey[];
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
/** Where a two-player match is played: a Circle or Collab, or between two accepted connections (Phase C). */
export type MatchVenueKind = MatchSpaceKind | "CONNECTION";
export type MatchStatus = "INVITED" | "ACTIVE" | "FINISHED" | "DECLINED" | "CANCELLED" | "EXPIRED";
export type MatchEnd =
  | "FOUR_IN_A_ROW"
  | "CHECKMATE"
  | "EIGHT_BALL"
  | "EIGHT_BALL_FOUL"
  | "FINAL_BLACK"
  | "FINAL_BLACK_FOUL"
  | "FINAL_TALLY"
  | "DRAW"
  | "RESIGNED"
  | "ABANDONED"
  | "ENDED";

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
  spaceKind: MatchVenueKind;
  circleId: string | null;
  collabId: string | null;
  inviterId: string;
  inviteeId: string;
  /** The player who moves first (player 1); null = the invitee (firstMoverOf). */
  firstMoverId: string | null;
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
  /** Word Tiles and Bowling only: the server-only secret its bag / release wobble comes from (never in a view). */
  secretSeed?: string | null;
  /** True for a Word Tiles group game (3-4 players), which never goes through these two-player rules. */
  isGroup?: boolean;
  /**
   * The level played (beginner / intermediate / expert), or null; a play-again match copies it. On a Bowling row it is
   * the format instead: BOWLING_QUICK_LEVEL for a Quick game, null for the full game (bowling/match.ts bowlingFormatOf).
   */
  level?: string | null;
  /** Best of three (Phase D, match-series.ts): this game's number in its series (1..5), or null for a single game. */
  seriesGame?: number | null;
  /** Best of three: the series' first game (null on the first game itself and on a single game). */
  seriesId?: string | null;
};

/**
 * What the rules of a match need beyond its moves: the server passes Word Tiles' hidden information and Bowling's
 * secret-keyed release wobble (see the header); `level` is the match's level (GameMatch.level), which picks
 * Tic-Tac-Toe's board (tttVariantOf) and Bowling's format (bowlingFormatOf: a Quick game or the full game). Every
 * function here that takes a match row puts the row's own level in (matchContextLevel), so it can't be left out by mistake.
 */
export type MatchContext = {
  wordTiles?: (WordTilesMatchServices & { cacheKey: string }) | null;
  bowling?: (BowlingMatchServices & { cacheKey: string }) | null;
  level?: string | null;
};

/** The games whose match is created with a server-only secret (GameMatch.secretSeed): Word Tiles' bag, Bowling's wobble. */
export function needsMatchSecret(game: string): boolean {
  return game === "wordTiles" || game === "bowling";
}

/** A match level (beginner / intermediate / expert), or null for anything else (no level, or not one of the three). */
export function matchLevelOf(value: unknown): GameDifficulty | null {
  return typeof value === "string" && (GAME_DIFFICULTIES as readonly string[]).includes(value) ? (value as GameDifficulty) : null;
}

/** The Tic-Tac-Toe board of a match at `level`: that level's board, or the Expert board (TTT_MATCH_VARIANT) for none. */
export function tttVariantOf(level: string | null | undefined): TttVariant {
  const known = matchLevelOf(level);
  return known ? TTT_VARIANTS[known] : TTT_MATCH_VARIANT;
}

/** `ctx` with the row's own level (a row read from the database always has the column; one without it keeps ctx's). */
function matchContextLevel(match: Pick<MatchRow, "level">, ctx: MatchContext): MatchContext {
  return match.level === undefined ? ctx : { ...ctx, level: match.level };
}

export function isMatchGame(value: unknown): value is MatchGame {
  return typeof value === "string" && (MATCH_GAMES as readonly string[]).includes(value);
}

/** The one-open-match-per-pair key (GameMatch.openPairKey while INVITED or ACTIVE): order-free in the two ids. */
export function matchPairKey(game: MatchGame, a: string, b: string): string {
  return a < b ? `${game}:${a}:${b}` : `${game}:${b}:${a}`;
}

type MatchSides = Pick<MatchRow, "inviterId" | "inviteeId" | "firstMoverId">;

/**
 * Who has the first disc and moves first: `firstMoverId ?? inviteeId` (null on every row made before the column, which
 * keeps the invitee first). A CHECK keeps the column to one of the two players; anything else reads as the invitee too.
 */
export function firstMoverOf(match: MatchSides): string {
  return match.firstMoverId === match.inviterId ? match.inviterId : match.inviteeId;
}

/** Which disc `userId` plays: the first mover has the first disc (1) and moves first, the other player the second (2). */
export function matchPlayerOf(match: MatchSides, userId: string): Player | null {
  if (userId !== match.inviterId && userId !== match.inviteeId) return null;
  return userId === firstMoverOf(match) ? 1 : 2;
}

export function matchUserOf(match: MatchSides, player: Player): string {
  const first = firstMoverOf(match);
  return player === 1 ? first : opponentOf(match, first);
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

/** Where a stored game stands: whose turn (player 1 moves first), and how it ended if it has. */
export type MatchGameState = {
  plies: number;
  toMove: Player;
  over: boolean;
  /** The player who took the game (a line of four, a checkmate, a final 8 or black), or null (a draw, or not over). */
  winner: Player | null;
  /** Pool and Snooker: how a won game ended (the 8 / final black potted legally, or with a foul or too early). */
  winEnd?: WinEnd;
};

type WinEnd = "FOUR_IN_A_ROW" | "CHECKMATE" | "EIGHT_BALL" | "EIGHT_BALL_FOUL" | "FINAL_BLACK" | "FINAL_BLACK_FOUL" | "FINAL_TALLY";

/**
 * A move as the board sends it: a column (Four in a Row), a UCI move such as "e2e4" / "e7e8q" (Chess) or a shot token
 * such as "a17950p62s0f-1" (Pool and Snooker: cue/shot.ts).
 */
export type MatchMove = number | string;

/** Why a move was refused, when the game can say more than "illegal" (Word Tiles: which rule, which words). */
export type MoveRefusal = { reason: MoveError | "bad_token"; words?: string[] };

type MatchRules = {
  /** The state of a stored move list; null only if the stored list were somehow illegal (or a needed context is missing). */
  state(moves: string, ctx: MatchContext): MatchGameState | null;
  /** The stored list after one more move, or null / a refusal when that move isn't legal now. */
  play(moves: string, move: MatchMove, ctx: MatchContext): { moves: string; state: MatchGameState } | MoveRefusal | null;
  /** How a finished game ended when someone took it (unless the state says, as Pool's and Snooker's do). */
  winEnd: WinEnd;
};

const toMoveAfter = (plies: number): Player => (plies % 2 === 0 ? 1 : 2);

/** White is player 1 (the first mover). A game that reaches CHESS_MAX_PLIES without ending is a draw. */
function chessMatchState(plies: number, status: ChessStatus): MatchGameState {
  if (status.over) {
    return { plies, toMove: toMoveAfter(plies), over: true, winner: status.winner === null ? null : status.winner === 0 ? 1 : 2 };
  }
  return { plies, toMove: toMoveAfter(plies), over: plies >= CHESS_MAX_PLIES, winner: null };
}

/**
 * The rack of every shared Pool match (a match has no deal): the same seeded order for everyone. Snooker's rack never
 * varies. Player 1 (the first mover, side 0) breaks.
 */
export const CUE_MATCH_RACK_SEED = hashString("yukon3t.games.pool.match-rack");

/**
 * Replaying a shared cue game costs up to a few hundred physics runs, and one action reads the same list more than
 * once (the state, the move, the view): a small cache of the last few lists replayed. The replay is a pure function of
 * (game, moves), so a cached answer is exactly what a fresh one would be.
 */
const cueCache = new Map<string, CueState | null>();
const CUE_CACHE_SIZE = 32;

export function replayCueMatch(game: CueGameKey, moves: string): CueState | null {
  const key = `${game}|${moves}`;
  if (cueCache.has(key)) {
    const hit = cueCache.get(key)!;
    cueCache.delete(key);
    cueCache.set(key, hit);
    return hit;
  }
  const shots = parseShotList(moves);
  const state = shots && shots.length <= CUE_MATCH_MAX_SHOTS ? replayCue(game, CUE_MATCH_RACK_SEED, shots) : null;
  cueCache.set(key, state);
  if (cueCache.size > CUE_CACHE_SIZE) cueCache.delete(cueCache.keys().next().value!);
  return state;
}

function cueMatchState(game: CueGameKey, state: CueState): MatchGameState {
  const toMove: Player = state.toMove === 0 ? 1 : 2;
  const winner: Player | null = state.winner === null ? null : state.winner === 0 ? 1 : 2;
  const winEnd: WinEnd =
    game === "pool" ? (state.end === "lost" ? "EIGHT_BALL_FOUL" : "EIGHT_BALL") : state.end === "lost" ? "FINAL_BLACK_FOUL" : "FINAL_BLACK";
  return { plies: state.shots, toMove, over: state.over, winner, winEnd };
}

function cueRules(game: CueGameKey): MatchRules {
  return {
    state(moves) {
      const state = replayCueMatch(game, moves);
      return state ? cueMatchState(game, state) : null;
    },
    play(moves, move) {
      if (typeof move !== "string" || !SHOT_TOKEN_PATTERN.test(move)) return null;
      const shot = parseShot(move);
      const before = replayCueMatch(game, moves);
      if (!shot || !before || before.over) return null;
      const out = playCueShot(before, shot);
      if (!out) return null;
      const next = moves === "" ? formatShot(shot) : `${moves} ${formatShot(shot)}`;
      return { moves: next, state: cueMatchState(game, out.state) };
    },
    winEnd: game === "pool" ? "EIGHT_BALL" : "FINAL_BLACK",
  };
}

function wordTilesMatchState(state: WordTilesState): MatchGameState {
  return {
    plies: state.turn,
    toMove: state.toMove === 0 ? 1 : 2,
    over: state.over,
    winner: state.winner === null ? null : state.winner === 0 ? 1 : 2,
    winEnd: "FINAL_TALLY",
  };
}

/** A Bowling match's state in its format: game player 0 is player 1 (the first mover); a move is one throw. */
function bowlingMatchState(game: BowlingGame, format: BowlingMatchFormat): MatchGameState {
  const { over, winner } = bowlingMatchOutcome(game, format);
  return {
    plies: game.throws.length,
    toMove: game.turn === 1 ? 2 : 1,
    over,
    winner: winner === null ? null : winner === 0 ? 1 : 2,
    winEnd: "FINAL_TALLY",
  };
}

/** A Tic-Tac-Toe match's state: X is player 1 (the first mover). */
function tttMatchState(state: TttState): MatchGameState {
  return { plies: state.moves.length, toMove: state.toMove, over: state.over, winner: state.winner === 0 ? null : state.winner };
}

/** Each match game's rules (the board's own). */
export const MATCH_RULES: Readonly<Record<MatchGame, MatchRules>> = {
  fourInARow: {
    state(moves) {
      if (!/^[0-6]{0,42}$/.test(moves)) return null;
      const state = replayColumns([...moves].map(Number));
      if (!state) return null;
      return { plies: state.moves.length, toMove: state.toMove, over: state.over, winner: state.winner === 0 ? null : state.winner };
    },
    play(moves, move) {
      if (typeof move !== "number" || !Number.isInteger(move) || !/^[0-6]{0,42}$/.test(moves)) return null;
      const next = replayColumns([...[...moves].map(Number), move]);
      if (!next) return null;
      return {
        moves: formatColumns(next.moves),
        state: { plies: next.moves.length, toMove: next.toMove, over: next.over, winner: next.winner === 0 ? null : next.winner },
      };
    },
    winEnd: "FOUR_IN_A_ROW",
  },
  chess: {
    state(moves) {
      const list = parseUciList(moves);
      const game = list ? replayChess(list) : null;
      return game ? chessMatchState(game.moves.length, game.status) : null;
    },
    play(moves, move) {
      if (typeof move !== "string" || !UCI_MOVE_PATTERN.test(move)) return null;
      const list = parseUciList(moves);
      const game = list ? replayChess([...list, move]) : null;
      if (!game) return null;
      return { moves: formatUciList(game.moves.map((m) => m.uci)), state: chessMatchState(game.moves.length, game.status) };
    },
    winEnd: "CHECKMATE",
  },
  pool: cueRules("pool"),
  snooker: cueRules("snooker"),
  wordTiles: {
    state(moves, ctx) {
      const wt = ctx.wordTiles;
      const state = wt ? replayWordTilesMatch(moves, wt, wt.cacheKey) : null;
      return state ? wordTilesMatchState(state) : null;
    },
    play(moves, move, ctx) {
      const wt = ctx.wordTiles;
      if (!wt || typeof move !== "string" || !WT_MOVE_TOKEN.test(move)) return null;
      const out = playWordTilesMatch(moves, move, wt, wt.cacheKey);
      if (!out.ok) return { reason: out.reason, ...(out.words ? { words: out.words } : {}) };
      return { moves: out.moves, state: wordTilesMatchState(out.state) };
    },
    winEnd: "FINAL_TALLY",
  },
  ticTacToe: {
    state(moves, ctx) {
      const variant = tttVariantOf(ctx.level);
      const cells = parseCells(moves, variant);
      const state = cells ? replayCells(variant, cells) : null;
      return state ? tttMatchState(state) : null;
    },
    play(moves, move, ctx) {
      if (typeof move !== "string" || !TTT_MOVE_PATTERN.test(move)) return null;
      const variant = tttVariantOf(ctx.level);
      const cells = parseCells(moves + move, variant);
      const state = cells ? replayCells(variant, cells) : null;
      if (!state) return null;
      return { moves: formatCells(state.moves), state: tttMatchState(state) };
    },
    winEnd: "FOUR_IN_A_ROW",
  },
  bowling: {
    state(moves, ctx) {
      const bw = ctx.bowling;
      const format = bowlingFormatOf(ctx.level);
      const game = bw ? replayBowlingMatch(moves, bw, bw.cacheKey, format) : null;
      return game ? bowlingMatchState(game, format) : null;
    },
    play(moves, move, ctx) {
      const bw = ctx.bowling;
      if (!bw || typeof move !== "string") return null;
      const format = bowlingFormatOf(ctx.level);
      const out = playBowlingMatch(moves, move, bw, bw.cacheKey, format);
      return out.ok ? { moves: out.moves, state: bowlingMatchState(out.game, format) } : null;
    },
    winEnd: "FINAL_TALLY",
  },
};

/** The state of a stored match game (null for an unknown game or an illegal list). */
export function matchState(game: string, moves: string, ctx: MatchContext = {}): MatchGameState | null {
  return isMatchGame(game) ? MATCH_RULES[game].state(moves, ctx) : null;
}

/** Whose turn it is in an active match: the user id, or null when it isn't active or the stored game is over. */
export function turnUserId(
  match: Pick<MatchRow, "gameKey" | "status" | "moves" | "inviterId" | "inviteeId" | "firstMoverId" | "level">,
  ctx: MatchContext = {},
): string | null {
  if (match.status !== "ACTIVE") return null;
  const state = matchState(match.gameKey, match.moves, matchContextLevel(match, ctx));
  if (!state || state.over) return null;
  return matchUserOf(match, state.toMove);
}

export type MoveDecision =
  | {
      ok: true;
      /** The stored move list and count after the move. */
      moves: string;
      moveCount: number;
      finished: null | { endReason: WinEnd | "DRAW"; winnerId: string | null };
    }
  | { ok: false; error: MatchError; refusal?: MoveRefusal };

/**
 * Checks one move by `userId` (a column in Four in a Row, a UCI move in Chess), made from a board that showed
 * `expectedMoveCount` moves. Pure; the caller writes the result guarded on that same count. Order: not a player ->
 * not_found; the board was behind -> stale (it also covers a double tap of the same move); not active -> finished /
 * not_invited; not their turn; illegal move (incl. the wrong kind of move for the game).
 */
export function decideMove(
  match: Pick<MatchRow, "gameKey" | "status" | "moves" | "moveCount" | "inviterId" | "inviteeId" | "firstMoverId" | "level">,
  userId: string,
  move: MatchMove,
  expectedMoveCount: number,
  context: MatchContext = {},
): MoveDecision {
  const ctx = matchContextLevel(match, context);
  const me = matchPlayerOf(match, userId);
  if (!me) return { ok: false, error: "not_found" };
  if (expectedMoveCount !== match.moveCount) return { ok: false, error: "stale" };
  if (match.status === "INVITED") return { ok: false, error: "not_invited" };
  if (match.status !== "ACTIVE" || !isMatchGame(match.gameKey)) return { ok: false, error: "finished" };
  const rules = MATCH_RULES[match.gameKey];
  const state = rules.state(match.moves, ctx);
  if (!state || state.over) return { ok: false, error: "finished" };
  if (state.toMove !== me) return { ok: false, error: "not_your_turn" };
  const next = rules.play(match.moves, move, ctx);
  if (!next) return { ok: false, error: "illegal_move" };
  if ("reason" in next) return { ok: false, error: "illegal_move", refusal: next };
  const base = { ok: true as const, moves: next.moves, moveCount: next.state.plies };
  if (!next.state.over) return { ...base, finished: null };
  return {
    ...base,
    finished: next.state.winner
      ? { endReason: next.state.winEnd ?? rules.winEnd, winnerId: matchUserOf(match, next.state.winner) }
      : { endReason: "DRAW", winnerId: null },
  };
}

/**
 * The old-tab guard of a Tic-Tac-Toe match on a smaller board (Phase E): a screen built before levels draws every match
 * on the 5 x 5 board, so on a 3 x 3 or 4 x 4 match its square letter would name another square. The current screen sends
 * the level it shows with every move; a move on a match whose board is NOT the 5 x 5 one (Beginner, Intermediate) that
 * doesn't send that same level is "stale" (nothing is recorded; the screen reloads). An Expert or no-level row is the
 * same 5 x 5 board an old tab draws, so it takes moves with or without a level sent, exactly as before; so does every
 * other game.
 */
export function moveLevelStale(match: Pick<MatchRow, "gameKey" | "level">, sentLevel: string | null | undefined): boolean {
  if (match.gameKey !== "ticTacToe") return false;
  const board = tttVariantOf(match.level);
  if (board.size === TTT_MATCH_VARIANT.size && board.connect === TTT_MATCH_VARIANT.connect) return false;
  return sentLevel !== match.level;
}

/**
 * Whether an accepted move hands the game over (the other player's turn now, or the game over), so the other player is
 * told (notifyMatchTurn). Bowling: a player bowls their whole frame, so a ball that leaves the turn with them (ball 1 of
 * a frame, a tenth-frame bonus ball still to come) sends nothing; in a Quick game every throw passes the turn, so every
 * throw tells the other player. Every other game: always, exactly as before.
 */
export function moveHandsOver(
  match: Pick<MatchRow, "gameKey" | "inviterId" | "inviteeId" | "firstMoverId" | "level">,
  userId: string,
  decision: Extract<MoveDecision, { ok: true }>,
  ctx: MatchContext = {},
): boolean {
  if (match.gameKey !== "bowling" || decision.finished) return true;
  return turnUserId({ ...match, status: "ACTIVE", moves: decision.moves }, ctx) !== userId;
}

/**
 * The notice the other player's turn row carries for an accepted move (notification-notice.ts): the game's own sentence
 * ("dropped a disc in your game of Four in a Row"), or, when the move finished the game, how it stands for them (the
 * mover's, theirs, a draw, no result). Undefined for a game no notice names, so the row keeps its type's sentence.
 * `level` is the match's (GameMatch.level): a throw in a Bowling Quick game has its own sentence ("took a throw in your
 * quick game of Bowling", not "bowled their frame"); its finish uses the same outcomes as every game.
 */
export function matchMoveNotice(
  gameKey: string,
  actorId: string,
  recipientId: string,
  finished: { endReason: string; winnerId: string | null } | null,
  level: string | null = null,
): Notice | undefined {
  if (!(NOTICE_GAMES as readonly string[]).includes(gameKey)) return undefined;
  const game = gameKey as NoticeGame;
  if (!finished && game === "bowling" && bowlingFormatOf(level) === "quick") return { kind: "game_turn_bowling_quick" };
  if (!finished) return { kind: "game_turn", game };
  const outcome =
    finished.winnerId === actorId ? "theirs" : finished.winnerId === recipientId ? "yours" : finished.endReason === "DRAW" ? "draw" : "ended";
  return { kind: "game_over", game, outcome };
}

/**
 * The notice the other player's turn row carries when the actor resigns (resignMatch): "resigned your game of Chess:
 * it's yours". Undefined for a game no notice names (then nobody is told, as before resigning had a notice).
 */
export function matchResignedNotice(gameKey: string): Notice | undefined {
  if (!(NOTICE_GAMES as readonly string[]).includes(gameKey)) return undefined;
  return { kind: "game_over", game: gameKey as NoticeGame, outcome: "resigned" };
}

/** Whether to push "your turn" to the player whose turn it now is: only when they aren't looking at the match. */
export function shouldPushTurn(recipientSeenAt: Date | null, now: Date): boolean {
  return !recipientSeenAt || now.getTime() - recipientSeenAt.getTime() >= MATCH_TURN_PUSH_AWAY_MS;
}

/** Whether a "looked at it" time is old enough to write again. */
export function seenWriteDue(seenAt: Date | null, now: Date): boolean {
  return !seenAt || now.getTime() - seenAt.getTime() >= MATCH_SEEN_WRITE_EVERY_MS;
}

// ---------- Play again ----------
// When a two-player match is FINISHED with a real result (a line, checkmate, a final ball, a final tally, a draw or a
// resignation; never ABANDONED or ENDED), either player can start a new match of the same game with the same person in
// the same Circle or Collab (or again between the two connections), at the same level (actions/game-matches.ts playAgain). The new match is an ordinary invite
// from the one who asked, its rematchOfId is the finished match, and the first move alternates: whoever did NOT move
// first in the finished match moves first in the new one. A finished match has at most one standing play-again match
// (asked, being played or played): asking again answers that one, and when the other player already asked, asking
// accepts it. Nothing is counted across the two games.
// In a best of three (Phase D, match-series.ts) "Play again" on a finished game of a series that isn't over is "Next
// game": it starts the series' next game at once (already ACTIVE: agreeing to the series was the consent), and that
// game is the finished game's play-again match. Once the series is over (or ended early) it is "Play again" as above,
// an invite to a NEW best of three. `kind` in the view says which ("game" / "series"); a single game has no kind.

/** Whether a match ended in a way that offers "Play again": FINISHED with a real result (not ABANDONED / ENDED). */
export function playAgainAllowed(match: Pick<MatchRow, "status" | "endReason">): boolean {
  return match.status === "FINISHED" && match.endReason !== null && match.endReason !== "ABANDONED" && match.endReason !== "ENDED";
}

/** The statuses of a play-again match that still stand for its finished match (declined, cancelled or expired don't). */
export const PLAY_AGAIN_STANDING_STATUSES = ["INVITED", "ACTIVE", "FINISHED"] as const satisfies readonly MatchStatus[];

/** Who moves first in a play-again match: whoever did not move first in the match it came from. */
export function playAgainFirstMover(previous: MatchSides): string {
  return opponentOf(previous, firstMoverOf(previous));
}

/** A finished match's standing play-again match, as much as its view needs. */
export type PlayAgainRow = Pick<MatchRow, "id" | "status" | "inviterId">;

/**
 * "Play again" as one player sees it on a finished match: null while it isn't finished or ended without a result;
 * `available` when no play-again match stands; `invitedByYou` / `invitedYou` while its invite waits for an answer;
 * `started` once it was accepted (being played or already played). `matchId` is the play-again match's id.
 */
export type MatchPlayAgain = null | {
  state: "available" | "invitedByYou" | "invitedYou" | "started";
  matchId?: string;
  /** Only on a game of a best of three: "game" = the series' next game, "series" = a new best of three. */
  kind?: "game" | "series";
};

/** `series`: the best of three the match belongs to (null for a single game, whose view never has a kind). */
export function playAgainView(
  match: Pick<MatchRow, "status" | "endReason">,
  viewerId: string,
  rematch: PlayAgainRow | null,
  series: SeriesState | null = null,
): MatchPlayAgain {
  if (!playAgainAllowed(match)) return null;
  const view: NonNullable<MatchPlayAgain> =
    rematch?.status === "INVITED"
      ? { state: rematch.inviterId === viewerId ? "invitedByYou" : "invitedYou", matchId: rematch.id }
      : rematch?.status === "ACTIVE" || rematch?.status === "FINISHED"
        ? { state: "started", matchId: rematch.id }
        : { state: "available" };
  if (!series) return view;
  // The standing match is the series' next game, or (once the series is over) the first game of a new one.
  const kind = rematch ? (series.ids.includes(rematch.id) ? "game" : "series") : series.over ? "series" : "game";
  return { ...view, kind };
}

/**
 * A best of three as one player sees it on one of its games: this game's number, how many games each of the two took
 * so far in THIS series (worked out from its games, match-series.ts), whether it is over and how it ended from the
 * viewer's side ("level": SERIES_MAX_GAMES games without anyone taking two; "ended": ended early, no result).
 */
export type MatchSeries = {
  game: number;
  you: number;
  them: number;
  over: boolean;
  outcome: "you" | "them" | "level" | "ended" | null;
  bestOf: 3;
};

export function seriesViewOf(
  state: SeriesState,
  match: Pick<MatchRow, "inviterId" | "inviteeId" | "seriesGame">,
  viewerId: string,
): MatchSeries {
  const other = opponentOf(match, viewerId);
  const { outcome } = state;
  return {
    game: match.seriesGame ?? 1,
    you: state.taken[viewerId] ?? 0,
    them: state.taken[other] ?? 0,
    over: state.over,
    outcome: outcome === null ? null : typeof outcome === "object" ? (outcome.takenBy === viewerId ? "you" : "them") : outcome,
    bestOf: 3,
  };
}

// ---------- What a browser gets ----------

export type MatchPerson = { id: string; name: string | null; username: string | null };
export type MatchSpaceView = { kind: MatchSpaceKind; id: string; name: string };
/**
 * Where a match is played, as its view says: a Circle or Collab with its name, or a match between two connections
 * (no id, no name: the screen shows its own translated label).
 */
export type MatchVenueView = MatchSpaceView | { kind: "CONNECTION"; id: null; name: null };

/**
 * One match as a player sees it. Only the two players ever get it (the actions check). `you` is your side (1 moves
 * first: the first disc, or White). `turn`: "you" / "them" while active, null otherwise. `result`: only this game's, from your side.
 */
export type MatchView = {
  id: string;
  game: MatchGame;
  space: MatchVenueView;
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
  /** "Play again" on a finished match (playAgainView); null otherwise. */
  playAgain: MatchPlayAgain;
  /** Best of three (Phase D): the series this game belongs to (seriesViewOf); null for a single game. */
  series: MatchSeries | null;
  /**
   * Tic-Tac-Toe only (Phase E): the level the match is played at, which is its board (tttVariantOf). Null for every other
   * game, and for a Tic-Tac-Toe match with no level (made before levels), which is the Expert 5 x 5 board as before. The
   * screen sends it back with every move (moveLevelStale).
   */
  level: GameDifficulty | null;
  /** Word Tiles only (then `moves` is the PUBLIC list too): this player's own view of the game (word-tiles/match.ts). */
  wordTiles?: WordTilesMatchView;
  /**
   * Bowling only (bowling/match.ts): every throw as aimed and as the server released it, the pins before and down, both
   * scoresheets, whose throw is next and the pins standing for it. `moves` is the aimed tokens. Never the secret.
   */
  bowling?: BowlingMatchView;
  /**
   * Bowling only (with `bowling`): the game's format, from the row's level (bowlingFormatOf): "full" (ten frames each, a
   * row with no level, as every match before Quick games) or "quick" (three throws each at a full rack, pins added up).
   */
  bowlingFormat?: BowlingMatchFormat;
};

/**
 * `rematch`: the match's standing play-again match (the server looks it up; null when there is none). `series`: where
 * its best of three stands (match-series.ts seriesState, worked out by the server from the series' games); null for a
 * single game.
 */
export function buildMatchView(
  match: Omit<MatchRow, "spaceKind"> & { updatedAt: Date },
  viewerId: string,
  opponent: MatchPerson,
  space: MatchVenueView,
  context: MatchContext = {},
  rematch: PlayAgainRow | null = null,
  series: SeriesState | null = null,
): MatchView | null {
  const ctx = matchContextLevel(match, context);
  const you = matchPlayerOf(match, viewerId);
  if (!you || !isMatchGame(match.gameKey)) return null;
  // Word Tiles: the stored list holds every exchange's tiles, so a browser gets only the public list and its own view.
  let wordTiles: WordTilesMatchView | undefined;
  if (match.gameKey === "wordTiles") {
    const wt = ctx.wordTiles;
    const state = wt ? replayWordTilesMatch(match.moves, wt, wt.cacheKey) : null;
    if (!state) return null;
    wordTiles = wordTilesMatchView(state, match.moves, you === 1 ? 0 : 1);
  }
  let bowling: BowlingMatchView | undefined;
  let bowlingFormat: BowlingMatchFormat | undefined;
  if (match.gameKey === "bowling") {
    const bw = ctx.bowling;
    bowlingFormat = bowlingFormatOf(ctx.level);
    const game = bw ? replayBowlingMatch(match.moves, bw, bw.cacheKey, bowlingFormat) : null;
    if (!game) return null;
    bowling = bowlingMatchView(game, bowlingFormat);
  }
  const turnId = turnUserId(match, ctx);
  return {
    id: match.id,
    game: match.gameKey,
    space,
    opponent,
    youInvited: match.inviterId === viewerId,
    you,
    status: match.status,
    moves: wordTiles ? wordTiles.publicMoves : match.moves,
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
    playAgain: playAgainView(match, viewerId, rematch, series),
    series: series ? seriesViewOf(series, match, viewerId) : null,
    level: match.gameKey === "ticTacToe" ? matchLevelOf(match.level) : null,
    ...(wordTiles ? { wordTiles } : {}),
    ...(bowling ? { bowling, bowlingFormat } : {}),
  };
}

/** The player a move at `index` was (for drawing a stored game): the first mover's (player 1) on even indexes. */
export function discOfMove(index: number): Player {
  return playerOfMove(index);
}

/** Longest stored move list of any match game (a chess game's cap; a Four in a Row board holds 42; cue games 300 shots; Bowling 42 throws). */
export const MATCH_MAX_MOVES = Math.max(FOUR_CELLS, CHESS_MAX_PLIES, CUE_MATCH_MAX_SHOTS, WORD_TILES_MATCH_MAX_TURNS, BOWLING_MATCH_MAX_THROWS);
