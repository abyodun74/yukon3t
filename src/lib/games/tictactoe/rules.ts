// Tic-Tac-Toe (Games hub Phase 9), pure and client-safe: the rules the board, the built-in computer opponent (ai.ts), the
// solo check (actions/games.ts) and the shared-match server (actions/game-matches.ts through matches.ts) all use, so a
// game replayed on the server is exactly the game a browser showed. Two players take turns putting their mark (X first,
// then O) in an empty square; a line of `connect` marks across, down or diagonally ends the game for that player; a
// full board with no line is a draw. Nothing here knows about time (no clocks, no randomness): a game is its list of
// squares.
//
// Plain 3 x 3 is a solved draw, so each level is its own board (owner brief, decided here and documented in CLAUDE.md):
//  - Beginner: the classic 3 x 3, three in a row, against a beatable computer;
//  - Intermediate: 4 x 4, three in a row: the player who moves first can always force a line, so it is genuinely
//    winnable, but only by building two threats at once (the computer blocks any single one);
//  - Expert: 5 x 5, four in a row: a draw with perfect play, against the deepest computer.
// A shared match with someone is played on the board of the level its inviter chose (Games hub Phase E, GameMatch.level,
// matches.ts tttVariantOf); a match with no level (every one made before levels) is on the Expert board,
// TTT_MATCH_VARIANT, which is also the picker's default. Tests: rules.test.ts.

import type { GameDifficulty } from "@/lib/games/progress";

export type TttVariant = { readonly size: number; readonly connect: number };

/** Each level's board: its side length and how many marks in a line end the game. */
export const TTT_VARIANTS: Readonly<Record<GameDifficulty, TttVariant>> = {
  beginner: { size: 3, connect: 3 },
  intermediate: { size: 4, connect: 3 },
  expert: { size: 5, connect: 4 },
};

/** The board of a shared match with no level (the Expert one; every match before Phase E). */
export const TTT_MATCH_VARIANT: TttVariant = TTT_VARIANTS.expert;

/** The largest board (5 x 5): moves are written as one letter per square, a..y. */
export const TTT_MAX_SIZE = 5;
export const TTT_CELL_LETTERS = "abcdefghijklmnopqrstuvwxy";

/** 0 = empty, 1 = X (moves first), 2 = O. */
export type Mark = 0 | 1 | 2;
export type TttPlayer = 1 | 2;
/** Row-major, row 0 at the top: cell = row * size + column. */
export type TttBoard = readonly Mark[];

export type TttState = {
  variant: TttVariant;
  board: TttBoard;
  /** Every square played, in order (X's moves are the even indexes). */
  moves: readonly number[];
  /** Whose turn it is next (meaningless once `over`). */
  toMove: TttPlayer;
  /** The player who made a line, or 0. */
  winner: 0 | TttPlayer;
  /** The squares of the line(s) that ended the game, or an empty list. */
  line: readonly number[];
  /** The board filled up with no line. */
  draw: boolean;
  over: boolean;
};

export function otherTttPlayer(player: TttPlayer): TttPlayer {
  return player === 1 ? 2 : 1;
}

export function cellCount(variant: TttVariant): number {
  return variant.size * variant.size;
}

export function isCellOf(variant: TttVariant, value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < cellCount(variant);
}

export function emptyTttBoard(variant: TttVariant): Mark[] {
  return new Array<Mark>(cellCount(variant)).fill(0);
}

/** Empty squares, in reading order. */
export function emptyCells(board: TttBoard): number[] {
  const out: number[] = [];
  for (let i = 0; i < board.length; i++) if (board[i] === 0) out.push(i);
  return out;
}

const DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], // across
  [1, 0], // down
  [1, 1], // diagonal down-right
  [1, -1], // diagonal down-left
];

/**
 * The line through `cell` of that square's mark, if it is `connect` or longer in any direction (all four checked, so a
 * mark completing a line in its middle counts too); the squares of every such line, sorted, or null.
 */
export function tttLineThrough(board: TttBoard, variant: TttVariant, cell: number): number[] | null {
  const { size, connect } = variant;
  const mark = board[cell];
  if (!mark) return null;
  const row = Math.floor(cell / size);
  const column = cell % size;
  const cells = new Set<number>();
  for (const [dr, dc] of DIRECTIONS) {
    const run = [cell];
    for (const sign of [1, -1]) {
      let r = row + dr * sign;
      let c = column + dc * sign;
      while (r >= 0 && r < size && c >= 0 && c < size && board[r * size + c] === mark) {
        run.push(r * size + c);
        r += dr * sign;
        c += dc * sign;
      }
    }
    if (run.length >= connect) for (const x of run) cells.add(x);
  }
  return cells.size > 0 ? [...cells].sort((a, b) => a - b) : null;
}

/** Any line on the board (a full scan; tests and a cross-check). */
export function findAnyTttLine(board: TttBoard, variant: TttVariant): { mark: TttPlayer; cells: number[] } | null {
  for (let cell = 0; cell < board.length; cell++) {
    const mark = board[cell];
    if (!mark) continue;
    const line = tttLineThrough(board, variant, cell);
    if (line) return { mark, cells: line };
  }
  return null;
}

export function newTttState(variant: TttVariant): TttState {
  return { variant, board: emptyTttBoard(variant), moves: [], toMove: 1, winner: 0, line: [], draw: false, over: false };
}

/** The state after the player to move marks `cell`, or null when that isn't a legal move (taken, off the board, over). */
export function playCell(state: TttState, cell: number): TttState | null {
  if (state.over || !isCellOf(state.variant, cell) || state.board[cell] !== 0) return null;
  const board = [...state.board];
  board[cell] = state.toMove;
  const moves = [...state.moves, cell];
  const line = tttLineThrough(board, state.variant, cell);
  const toMove = otherTttPlayer(state.toMove);
  if (line) return { variant: state.variant, board, moves, toMove, winner: state.toMove, line, draw: false, over: true };
  const draw = moves.length === board.length;
  return { variant: state.variant, board, moves, toMove, winner: 0, line: [], draw, over: draw };
}

/** Replays a list of squares from an empty board; null when any of them is illegal (incl. a move after the end). */
export function replayCells(variant: TttVariant, cells: readonly number[]): TttState | null {
  let state = newTttState(variant);
  for (const cell of cells) {
    const next = playCell(state, cell);
    if (!next) return null;
    state = next;
  }
  return state;
}

/** One letter per square (a = the top-left square, then along each row). */
export function cellLetter(cell: number): string {
  return TTT_CELL_LETTERS[cell];
}

/** A move list as stored and sent: a..y, one letter per square. */
export const TTT_MOVES_PATTERN = /^[a-y]{0,25}$/;
/** One move of a shared match (playMatchMove's `move`). */
export const TTT_MOVE_PATTERN = /^[a-y]$/;

/** The squares of a move list, or null when it isn't one (an unknown letter, or a square off this board). */
export function parseCells(text: string, variant: TttVariant): number[] | null {
  if (typeof text !== "string" || !TTT_MOVES_PATTERN.test(text)) return null;
  const cells = [...text].map((letter) => TTT_CELL_LETTERS.indexOf(letter));
  return cells.every((cell) => isCellOf(variant, cell)) ? cells : null;
}

export function formatCells(cells: readonly number[]): string {
  return cells.map(cellLetter).join("");
}

/** Which player's mark a move at `index` (0-based) was: X's on even indexes. */
export function tttPlayerOfMove(index: number): TttPlayer {
  return index % 2 === 0 ? 1 : 2;
}
