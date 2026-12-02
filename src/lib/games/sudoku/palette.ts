// The Sudoku board's colours, pure and client-safe: the board component takes every colour from here, and
// palette.test.ts checks that every text colour it can put on every background it can show reaches WCAG 4.5:1. The
// board looks the same in light and dark themes (a lit, colourful object on the page), so one palette covers both.
// Colour is never the only cue: a conflict also gets a dotted outline and a "!" mark and is named in the cell's label;
// the selected cell also gets a thick ring and is lifted.

/** Each 3 × 3 box has its own pastel tint (index = box number, row-major). */
export const BOX_TINTS = [
  "#ffe4e6", // rose
  "#fef3c7", // amber
  "#dcfce7", // green
  "#e0f2fe", // sky
  "#ede9fe", // violet
  "#fce7f3", // pink
  "#ccfbf1", // teal
  "#ffedd5", // orange
  "#e0e7ff", // indigo
] as const;

/** The same tints, deeper: cells in the selected cell's row, column or box. */
export const PEER_TINTS = [
  "#fecdd3",
  "#fde68a",
  "#bbf7d0",
  "#bae6fd",
  "#ddd6fe",
  "#fbcfe8",
  "#99f6e4",
  "#fed7aa",
  "#c7d2fe",
] as const;

export const SUDOKU_COLORS = {
  /** A cell holding the same digit as the selected cell. */
  sameDigit: "#fcd34d",
  /** The selected cell (plus its ring and lift). */
  selected: "#ffffff",
  /** A cell that breaks a rule, after Check (plus the dotted outline and "!"). */
  conflict: "#fecaca",
  /** The selected cell's ring. */
  ring: "#312e81",
  /** The conflict outline and "!" mark. */
  conflictMark: "#991b1b",
  /** Digits that are part of the puzzle. */
  givenText: "#1e1b4b",
  /** The player's digits. */
  entryText: "#1e40af",
  /** The player's digits that break a rule. */
  conflictText: "#991b1b",
  /** Pencil-mark notes (small). */
  noteText: "#4b5563",
} as const;

/** The number pad's digit keys: a vertical gradient with white digits; the remaining count in a lighter tint. */
export const PAD_COLORS = {
  keyTop: "#4f46e5",
  keyBottom: "#3730a3",
  keyText: "#ffffff",
  keyCount: "#e0e7ff",
  /** The notes key while notes mode is on. */
  notesOn: "#fbbf24",
  notesOnText: "#1e1b4b",
  /** The secondary keys (notes off, erase, undo, check). */
  tool: "#eef2ff",
  toolText: "#312e81",
} as const;

export type CellLook = { selected: boolean; peer: boolean; sameDigit: boolean; conflict: boolean };

/** A cell's background: conflict, then selected, then same digit, then row/column/box, then its box's tint. */
export function cellBackground(box: number, look: CellLook): string {
  if (look.conflict) return SUDOKU_COLORS.conflict;
  if (look.selected) return SUDOKU_COLORS.selected;
  if (look.sameDigit) return SUDOKU_COLORS.sameDigit;
  if (look.peer) return PEER_TINTS[box];
  return BOX_TINTS[box];
}

/** A cell's digit colour. */
export function cellTextColor(given: boolean, conflict: boolean): string {
  if (given) return SUDOKU_COLORS.givenText;
  return conflict ? SUDOKU_COLORS.conflictText : SUDOKU_COLORS.entryText;
}

/** Every background a cell can have. */
export function allCellBackgrounds(): string[] {
  return [...new Set([...BOX_TINTS, ...PEER_TINTS, SUDOKU_COLORS.sameDigit, SUDOKU_COLORS.selected, SUDOKU_COLORS.conflict])];
}

/** Every text colour a cell can show (digits of each kind, and notes). */
export function allCellTextColors(): string[] {
  return [SUDOKU_COLORS.givenText, SUDOKU_COLORS.entryText, SUDOKU_COLORS.conflictText, SUDOKU_COLORS.noteText];
}
