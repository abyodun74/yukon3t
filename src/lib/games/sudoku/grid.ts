// Sudoku grid basics, pure and client-safe (the board UI uses them too): a grid is 81 numbers, row by row, 0 = empty,
// 1-9 = a digit. Cell i is in row floor(i / 9), column i % 9 and box 3 * floor(row / 3) + floor(column / 3).
// Tests: grid.test.ts.

export const SIZE = 9;
export const CELLS = 81;

/** A grid: 81 values, row by row, 0 for an empty cell. */
export type Grid = number[];

export function rowOf(i: number): number {
  return Math.floor(i / SIZE);
}

export function colOf(i: number): number {
  return i % SIZE;
}

export function boxOf(i: number): number {
  return Math.floor(rowOf(i) / 3) * 3 + Math.floor(colOf(i) / 3);
}

function build<T>(n: number, f: (k: number) => T): T[] {
  return Array.from({ length: n }, (_, k) => f(k));
}

/** The 9 rows, 9 columns and 9 boxes, each as its 9 cell indexes (rows 0-8, columns 9-17, boxes 18-26). */
export const UNITS: readonly (readonly number[])[] = [
  ...build(9, (r) => build(9, (c) => r * 9 + c)),
  ...build(9, (c) => build(9, (r) => r * 9 + c)),
  ...build(9, (b) => build(9, (k) => (Math.floor(b / 3) * 3 + Math.floor(k / 3)) * 9 + (b % 3) * 3 + (k % 3))),
];

/** The 20 other cells that share a row, column or box with each cell. */
export const PEERS: readonly (readonly number[])[] = build(CELLS, (i) => {
  const out: number[] = [];
  for (let j = 0; j < CELLS; j++) {
    if (j !== i && (rowOf(j) === rowOf(i) || colOf(j) === colOf(i) || boxOf(j) === boxOf(i))) out.push(j);
  }
  return out;
});

/** An 81-character string of digits ("0" or "." = empty) as a grid; null if it isn't one. */
export function parseGrid(text: string): Grid | null {
  if (typeof text !== "string" || !/^[0-9.]{81}$/.test(text)) return null;
  return [...text].map((ch) => (ch === "." ? 0 : Number(ch)));
}

/** A grid as an 81-character string, "0" for an empty cell. */
export function formatGrid(grid: readonly number[]): string {
  return grid.map((v) => String(v)).join("");
}

/** How many cells hold a digit. */
export function filledCount(grid: readonly number[]): number {
  return grid.reduce((n, v) => n + (v > 0 ? 1 : 0), 0);
}

/**
 * The cells that break a rule: a digit that appears more than once in a row, column or box marks every cell holding
 * it there. Only rule violations, never "this isn't the answer": the board's Check shows these and nothing else.
 */
export function conflictingCells(grid: readonly number[]): Set<number> {
  const out = new Set<number>();
  for (const unit of UNITS) {
    const seen = new Map<number, number[]>();
    for (const i of unit) {
      const v = grid[i];
      if (v < 1 || v > 9) continue;
      const list = seen.get(v);
      if (list) list.push(i);
      else seen.set(v, [i]);
    }
    for (const list of seen.values()) if (list.length > 1) for (const i of list) out.add(i);
  }
  return out;
}

/** True when every cell holds 1-9 and no rule is broken. */
export function isCompleteAndValid(grid: readonly number[]): boolean {
  return grid.length === CELLS && grid.every((v) => v >= 1 && v <= 9) && conflictingCells(grid).size === 0;
}

/** True when `grid` keeps every given of `givens` (a given cell holds the same digit). */
export function respectsGivens(givens: readonly number[], grid: readonly number[]): boolean {
  return givens.every((g, i) => g === 0 || grid[i] === g);
}
