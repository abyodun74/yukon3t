// The Sudoku board as the player edits it, pure and client-safe (src/components/games/sudoku-game.tsx drives it):
// digits typed into empty cells, pencil-mark notes, erase and undo, keyboard movement. The givens never change, and
// nothing here knows the solution (the browser never has it). Tests: board-state.test.ts.

import { CELLS, PEERS, colOf, rowOf } from "@/lib/games/sudoku/grid";

/** A snapshot undo goes back to. */
type Snapshot = { entries: number[]; notes: number[] };

export type BoardState = {
  /** The puzzle's digits (0 = a cell to fill). */
  givens: number[];
  /** The player's digits (0 = empty; always 0 on a given cell). */
  entries: number[];
  /** Pencil marks per cell, digits 1-9 as bits 0-8 (only on empty cells). */
  notes: number[];
  /** Earlier states, oldest first, at most UNDO_LIMIT. */
  history: Snapshot[];
};

export const UNDO_LIMIT = 200;

/** What a move did, for the screen-reader announcement. */
export type BoardChange = "entered" | "erased" | "noteOn" | "noteOff" | "given" | "none";

export function newBoard(givens: readonly number[], entries?: readonly number[], notes?: readonly number[]): BoardState {
  const g = [...givens];
  return {
    givens: g,
    entries: g.map((given, i) => (given ? 0 : (entries?.[i] ?? 0))),
    notes: g.map((given, i) => (given || entries?.[i] ? 0 : (notes?.[i] ?? 0) & 0x1ff)),
    history: [],
  };
}

/** Givens and entries together: the board as it stands. */
export function boardValues(state: BoardState): number[] {
  return state.givens.map((given, i) => given || state.entries[i]);
}

export function isBoardFull(state: BoardState): boolean {
  return boardValues(state).every((v) => v > 0);
}

/** True when the player has typed anything (a digit or a note) on this puzzle. */
export function hasPlayerInput(state: BoardState): boolean {
  return state.entries.some((v) => v > 0) || state.notes.some((m) => m !== 0);
}

function withHistory(state: BoardState, entries: number[], notes: number[]): BoardState {
  const history = [...state.history, { entries: state.entries, notes: state.notes }];
  if (history.length > UNDO_LIMIT) history.shift();
  return { ...state, entries, notes, history };
}

/**
 * A digit typed into `cell`. Normal mode: fills it (typing the digit it already holds clears it), clears its notes
 * and removes that digit from its peers' notes. Notes mode: toggles the pencil mark on an empty cell. A given cell
 * never changes.
 */
export function enterDigit(
  state: BoardState,
  cell: number,
  digit: number,
  notesMode: boolean,
): { state: BoardState; change: BoardChange } {
  if (cell < 0 || cell >= CELLS || digit < 1 || digit > 9) return { state, change: "none" };
  if (state.givens[cell]) return { state, change: "given" };
  const bit = 1 << (digit - 1);
  if (notesMode) {
    if (state.entries[cell]) return { state, change: "none" };
    const notes = [...state.notes];
    notes[cell] ^= bit;
    return { state: withHistory(state, state.entries, notes), change: notes[cell] & bit ? "noteOn" : "noteOff" };
  }
  const entries = [...state.entries];
  const notes = [...state.notes];
  if (entries[cell] === digit) {
    entries[cell] = 0;
    return { state: withHistory(state, entries, notes), change: "erased" };
  }
  entries[cell] = digit;
  notes[cell] = 0;
  for (const peer of PEERS[cell]) notes[peer] &= ~bit;
  return { state: withHistory(state, entries, notes), change: "entered" };
}

/** Clears `cell`: its digit, or else its notes. A given cell never changes. */
export function eraseCell(state: BoardState, cell: number): { state: BoardState; change: BoardChange } {
  if (cell < 0 || cell >= CELLS) return { state, change: "none" };
  if (state.givens[cell]) return { state, change: "given" };
  if (!state.entries[cell] && !state.notes[cell]) return { state, change: "none" };
  const entries = [...state.entries];
  const notes = [...state.notes];
  if (entries[cell]) entries[cell] = 0;
  else notes[cell] = 0;
  return { state: withHistory(state, entries, notes), change: "erased" };
}

/** Back one move; null when there is nothing to undo. */
export function undoMove(state: BoardState): BoardState | null {
  const last = state.history.at(-1);
  if (!last) return null;
  return { ...state, entries: last.entries, notes: last.notes, history: state.history.slice(0, -1) };
}

/** The board as it started (an undoable step, like any other). */
export function clearBoard(state: BoardState): BoardState {
  if (!hasPlayerInput(state)) return state;
  return withHistory(state, Array(CELLS).fill(0), Array(CELLS).fill(0));
}

/**
 * Where a key moves the selection on the board, or null for a key that doesn't move it. The board is always
 * left-to-right (rows and columns are not mirrored in right-to-left languages), and moves stop at the edges.
 */
export function moveSelection(cell: number, key: string): number | null {
  const row = rowOf(cell);
  const col = colOf(cell);
  switch (key) {
    case "ArrowUp":
      return row > 0 ? cell - 9 : cell;
    case "ArrowDown":
      return row < 8 ? cell + 9 : cell;
    case "ArrowLeft":
      return col > 0 ? cell - 1 : cell;
    case "ArrowRight":
      return col < 8 ? cell + 1 : cell;
    case "Home":
      return row * 9;
    case "End":
      return row * 9 + 8;
    default:
      return null;
  }
}

// Digit keys of Arabic-Indic, Eastern Arabic-Indic and Devanagari keyboards count as 0-9 (as Cipher Quest's answers
// do); the board itself always shows Western digits.
const NATIVE_DIGIT_ZEROS = [0x0660, 0x06f0, 0x0966];

/** The digit 1-9 a typed key means, or null. */
export function keyToDigit(key: string): number | null {
  if (key.length !== 1) return null;
  const code = key.charCodeAt(0);
  if (code >= 0x31 && code <= 0x39) return code - 0x30;
  for (const zero of NATIVE_DIGIT_ZEROS) {
    if (code >= zero + 1 && code <= zero + 9) return code - zero;
  }
  return null;
}

/** The digits marked in a notes mask, ascending. */
export function noteDigits(mask: number): number[] {
  const out: number[] = [];
  for (let d = 1; d <= 9; d++) if (mask & (1 << (d - 1))) out.push(d);
  return out;
}

/** How many of each digit 1-9 are still to place (index 0 unused), from the board as it stands. */
export function digitsLeft(state: BoardState): number[] {
  const left = Array(10).fill(9);
  left[0] = 0;
  for (const v of boardValues(state)) if (v) left[v] -= 1;
  return left.map((n) => Math.max(0, n));
}
