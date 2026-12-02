// A complete Sudoku solver (bitmask backtracking, most-constrained cell first), pure. It answers how many solutions a
// grid has, stopping at `limit` (2 is enough to tell "exactly one" from "more than one"), and what the solution is.
// It makes no judgement about how a person would solve it: that is techniques.ts. Tests: solver.test.ts.

import { CELLS, boxOf, colOf, rowOf } from "@/lib/games/sudoku/grid";

const ALL = 0x1ff; // digits 1-9 as bits 0-8

function bitCount(mask: number): number {
  let n = 0;
  for (let m = mask; m; m &= m - 1) n++;
  return n;
}

type State = { grid: number[]; rows: number[]; cols: number[]; boxes: number[] };

/** The grid's state, or null when a row, column or box already repeats a digit (no solution at all). */
function initState(grid: readonly number[]): State | null {
  if (grid.length !== CELLS) return null;
  const state: State = { grid: [...grid], rows: Array(9).fill(0), cols: Array(9).fill(0), boxes: Array(9).fill(0) };
  for (let i = 0; i < CELLS; i++) {
    const v = grid[i];
    if (v === 0) continue;
    if (!Number.isInteger(v) || v < 1 || v > 9) return null;
    const bit = 1 << (v - 1);
    const r = rowOf(i);
    const c = colOf(i);
    const b = boxOf(i);
    if (state.rows[r] & bit || state.cols[c] & bit || state.boxes[b] & bit) return null;
    state.rows[r] |= bit;
    state.cols[c] |= bit;
    state.boxes[b] |= bit;
  }
  return state;
}

/**
 * Depth-first search. `visit` is called with each complete solution found and returns false to stop. Returns false
 * when the search was stopped.
 */
function search(state: State, visit: (grid: number[]) => boolean, order?: (mask: number) => number[]): boolean {
  let best = -1;
  let bestMask = 0;
  let bestCount = 10;
  for (let i = 0; i < CELLS; i++) {
    if (state.grid[i] !== 0) continue;
    const mask = ALL & ~(state.rows[rowOf(i)] | state.cols[colOf(i)] | state.boxes[boxOf(i)]);
    const count = bitCount(mask);
    if (count === 0) return true; // dead end, keep searching elsewhere
    if (count < bestCount) {
      best = i;
      bestMask = mask;
      bestCount = count;
      if (count === 1) break;
    }
  }
  if (best === -1) return visit([...state.grid]);
  const r = rowOf(best);
  const c = colOf(best);
  const b = boxOf(best);
  const digits = order ? order(bestMask) : maskDigits(bestMask);
  for (const d of digits) {
    const bit = 1 << (d - 1);
    state.grid[best] = d;
    state.rows[r] |= bit;
    state.cols[c] |= bit;
    state.boxes[b] |= bit;
    const go = search(state, visit, order);
    state.grid[best] = 0;
    state.rows[r] &= ~bit;
    state.cols[c] &= ~bit;
    state.boxes[b] &= ~bit;
    if (!go) return false;
  }
  return true;
}

/** The digits in a candidate mask, ascending. */
export function maskDigits(mask: number): number[] {
  const out: number[] = [];
  for (let d = 1; d <= 9; d++) if (mask & (1 << (d - 1))) out.push(d);
  return out;
}

/** How many solutions the grid has, counting no further than `limit` (default 2). 0 for a grid that breaks a rule. */
export function countSolutions(grid: readonly number[], limit = 2): number {
  const state = initState(grid);
  if (!state) return 0;
  let found = 0;
  search(state, () => {
    found++;
    return found < limit;
  });
  return found;
}

/** The first solution found, or null when there is none. */
export function solveGrid(grid: readonly number[]): number[] | null {
  const state = initState(grid);
  if (!state) return null;
  let solution: number[] | null = null;
  search(state, (g) => {
    solution = g;
    return false;
  });
  return solution;
}

/** A complete, valid grid filled in the order `order` picks digits (the generator passes a seeded shuffle). */
export function fillGrid(order: (mask: number) => number[]): number[] {
  const state = initState(Array(CELLS).fill(0))!;
  let solution: number[] | null = null;
  search(
    state,
    (g) => {
      solution = g;
      return false;
    },
    order,
  );
  if (!solution) throw new Error("fillGrid: no grid found");
  return solution;
}
