// How hard a Sudoku is for a person: a solver that only uses human techniques, always the easiest one that makes
// progress, and reports the hardest it needed. Pure. The puzzle bank's difficulty levels come from this
// (src/lib/games/sudoku/bank.ts, made by scripts/generate-sudoku-bank.ts, re-checked by bank.test.ts):
//
//   level 1 (Beginner):     naked singles and hidden singles only;
//   level 2 (Intermediate): needs at least one of pointing, claiming (box/line reduction), naked or hidden pairs,
//                           naked or hidden triples;
//   level 3 (Expert):       needs at least one of X-wing, Swordfish or XY-wing (strictly beyond level 2).
//
// After every elimination the solver goes back to singles, so "needs level 2" really means singles alone got stuck.
// A puzzle these techniques can't finish is "unrated" and never goes in the bank. Tests: techniques.test.ts.

import { CELLS, PEERS, UNITS, boxOf, colOf, rowOf } from "@/lib/games/sudoku/grid";

export type Technique =
  | "nakedSingle"
  | "hiddenSingle"
  | "pointing"
  | "claiming"
  | "nakedPair"
  | "hiddenPair"
  | "nakedTriple"
  | "hiddenTriple"
  | "xWing"
  | "swordfish"
  | "xyWing";

export type TechniqueLevel = 1 | 2 | 3;

export const TECHNIQUE_LEVEL: Record<Technique, TechniqueLevel> = {
  nakedSingle: 1,
  hiddenSingle: 1,
  pointing: 2,
  claiming: 2,
  nakedPair: 2,
  hiddenPair: 2,
  nakedTriple: 2,
  hiddenTriple: 2,
  xWing: 3,
  swordfish: 3,
  xyWing: 3,
};

export type TechniqueResult = {
  /** The techniques finished the grid. */
  solved: boolean;
  /** The hardest technique level used (0 when the grid was already full). */
  level: 0 | TechniqueLevel;
  /** Every technique used at least once. */
  used: Technique[];
  /** The grid as far as the techniques got. */
  values: number[];
};

const bit = (d: number) => 1 << (d - 1);

function bitCount(mask: number): number {
  let n = 0;
  for (let m = mask; m; m &= m - 1) n++;
  return n;
}

function combinations<T>(items: readonly T[], k: number): T[][] {
  const out: T[][] = [];
  const pick: T[] = [];
  const walk = (start: number) => {
    if (pick.length === k) {
      out.push([...pick]);
      return;
    }
    for (let i = start; i <= items.length - (k - pick.length); i++) {
      pick.push(items[i]);
      walk(i + 1);
      pick.pop();
    }
  };
  walk(0);
  return out;
}

const ROW_UNITS = UNITS.slice(0, 9);
const COL_UNITS = UNITS.slice(9, 18);
const BOX_UNITS = UNITS.slice(18, 27);

class Board {
  values: number[];
  cand: number[];
  /** Set when a cell is left with no candidate or a unit with no place for a digit: the grid has no solution. */
  broken = false;

  constructor(grid: readonly number[], private readonly check?: readonly number[]) {
    this.values = Array(CELLS).fill(0);
    this.cand = Array(CELLS).fill(0x1ff);
    for (let i = 0; i < CELLS; i++) if (grid[i]) this.place(i, grid[i]);
  }

  place(i: number, d: number) {
    if (this.check && this.check[i] !== d) throw new Error(`technique placed ${d} at ${i}, solution has ${this.check[i]}`);
    this.values[i] = d;
    this.cand[i] = 0;
    for (const p of PEERS[i]) {
      if (this.values[p] === d) this.broken = true;
      this.cand[p] &= ~bit(d);
    }
  }

  /** Removes `mask` from cell i's candidates; true if anything was removed. */
  eliminate(i: number, mask: number): boolean {
    if (this.values[i] || !(this.cand[i] & mask)) return false;
    if (this.check && mask & bit(this.check[i])) {
      throw new Error(`technique removed the solution's ${this.check[i]} from ${i}`);
    }
    this.cand[i] &= ~mask;
    if (this.cand[i] === 0) this.broken = true;
    return true;
  }

  done(): boolean {
    return this.values.every((v) => v > 0);
  }
}

function nakedSingle(b: Board): boolean {
  for (let i = 0; i < CELLS; i++) {
    if (b.values[i] === 0 && bitCount(b.cand[i]) === 1) {
      b.place(i, Math.log2(b.cand[i]) + 1);
      return true;
    }
  }
  return false;
}

function hiddenSingle(b: Board): boolean {
  for (const unit of UNITS) {
    for (let d = 1; d <= 9; d++) {
      if (unit.some((i) => b.values[i] === d)) continue;
      const spots = unit.filter((i) => b.cand[i] & bit(d));
      if (spots.length === 0) {
        b.broken = true;
        return false;
      }
      if (spots.length === 1) {
        b.place(spots[0], d);
        return true;
      }
    }
  }
  return false;
}

/** Pointing: in a box, a digit's candidates all on one row (or column): it can't be anywhere else on that line. */
function pointing(b: Board): boolean {
  let changed = false;
  for (const box of BOX_UNITS) {
    for (let d = 1; d <= 9; d++) {
      const spots = box.filter((i) => b.cand[i] & bit(d));
      if (spots.length < 2) continue;
      for (const [lineOf, lines] of [
        [rowOf, ROW_UNITS],
        [colOf, COL_UNITS],
      ] as const) {
        const line = lineOf(spots[0]);
        if (!spots.every((i) => lineOf(i) === line)) continue;
        for (const i of lines[line]) if (!box.includes(i)) changed = b.eliminate(i, bit(d)) || changed;
      }
      if (changed) return true;
    }
  }
  return false;
}

/** Claiming (box/line reduction): on a row or column, a digit's candidates all in one box: not elsewhere in that box. */
function claiming(b: Board): boolean {
  let changed = false;
  for (const line of [...ROW_UNITS, ...COL_UNITS]) {
    for (let d = 1; d <= 9; d++) {
      const spots = line.filter((i) => b.cand[i] & bit(d));
      if (spots.length < 2) continue;
      const box = boxOf(spots[0]);
      if (!spots.every((i) => boxOf(i) === box)) continue;
      for (const i of BOX_UNITS[box]) if (!line.includes(i)) changed = b.eliminate(i, bit(d)) || changed;
      if (changed) return true;
    }
  }
  return false;
}

/** Naked pair / triple: k cells of a unit that between them hold only k digits; those digits go from the rest. */
function nakedSubset(b: Board, k: number): boolean {
  for (const unit of UNITS) {
    const open = unit.filter((i) => b.values[i] === 0 && bitCount(b.cand[i]) >= 2 && bitCount(b.cand[i]) <= k);
    for (const cells of combinations(open, k)) {
      const union = cells.reduce((m, i) => m | b.cand[i], 0);
      if (bitCount(union) !== k) continue;
      let changed = false;
      for (const i of unit) if (!cells.includes(i)) changed = b.eliminate(i, union) || changed;
      if (changed) return true;
    }
  }
  return false;
}

/** Hidden pair / triple: k digits that fit only in the same k cells of a unit; those cells lose every other digit. */
function hiddenSubset(b: Board, k: number): boolean {
  for (const unit of UNITS) {
    const missing: number[] = [];
    for (let d = 1; d <= 9; d++) if (!unit.some((i) => b.values[i] === d)) missing.push(d);
    for (const digits of combinations(missing, k)) {
      const mask = digits.reduce((m, d) => m | bit(d), 0);
      const cells = unit.filter((i) => b.cand[i] & mask);
      if (cells.length !== k) continue;
      // Every digit must still have a place among them (otherwise the grid is broken, not a subset).
      if (!digits.every((d) => cells.some((i) => b.cand[i] & bit(d)))) continue;
      let changed = false;
      for (const i of cells) changed = b.eliminate(i, 0x1ff & ~mask) || changed;
      if (changed) return true;
    }
  }
  return false;
}

/**
 * Fish of size n (2 = X-wing, 3 = Swordfish): n rows where a digit fits in 2..n columns, all within the same n
 * columns; the digit must be in those columns on those rows, so it goes from the rest of each column (and the same
 * with rows and columns swapped).
 */
function fish(b: Board, n: number): boolean {
  for (let d = 1; d <= 9; d++) {
    for (const [bases, covers, coverOf] of [
      [ROW_UNITS, COL_UNITS, colOf],
      [COL_UNITS, ROW_UNITS, rowOf],
    ] as const) {
      const candidates = bases
        .map((line, index) => ({ index, spots: line.filter((i) => b.cand[i] & bit(d)) }))
        .filter((l) => l.spots.length >= 2 && l.spots.length <= n);
      for (const set of combinations(candidates, n)) {
        const coverIndexes = new Set(set.flatMap((l) => l.spots.map(coverOf)));
        if (coverIndexes.size !== n) continue;
        const baseCells = new Set(set.flatMap((l) => bases[l.index]));
        let changed = false;
        for (const c of coverIndexes) {
          for (const i of covers[c]) if (!baseCells.has(i)) changed = b.eliminate(i, bit(d)) || changed;
        }
        if (changed) return true;
      }
    }
  }
  return false;
}

/**
 * XY-wing: a pivot cell {x, y} sees one cell {x, z} and another {y, z}; whichever the pivot is, one of the two is z,
 * so z goes from every cell that sees both of them.
 */
function xyWing(b: Board): boolean {
  const pairs = (i: number) => b.values[i] === 0 && bitCount(b.cand[i]) === 2;
  for (let pivot = 0; pivot < CELLS; pivot++) {
    if (!pairs(pivot)) continue;
    const pm = b.cand[pivot];
    const wings = PEERS[pivot].filter((i) => pairs(i) && bitCount(b.cand[i] & pm) === 1);
    for (const [a, c] of combinations(wings, 2)) {
      const am = b.cand[a];
      const cm = b.cand[c];
      if ((am & pm) === (cm & pm)) continue; // both share the same pivot digit
      const z = am & ~pm;
      if (z !== (cm & ~pm) || bitCount(z) !== 1) continue;
      let changed = false;
      for (const i of PEERS[a]) {
        if (i !== c && i !== pivot && PEERS[c].includes(i)) changed = b.eliminate(i, z) || changed;
      }
      if (changed) return true;
    }
  }
  return false;
}

/** In order of difficulty: the first that makes progress is used, then the search starts over from the top. */
const STEPS: readonly [Technique, (b: Board) => boolean][] = [
  ["nakedSingle", nakedSingle],
  ["hiddenSingle", hiddenSingle],
  ["pointing", pointing],
  ["claiming", claiming],
  ["nakedPair", (b) => nakedSubset(b, 2)],
  ["hiddenPair", (b) => hiddenSubset(b, 2)],
  ["nakedTriple", (b) => nakedSubset(b, 3)],
  ["hiddenTriple", (b) => hiddenSubset(b, 3)],
  ["xWing", (b) => fish(b, 2)],
  ["swordfish", (b) => fish(b, 3)],
  ["xyWing", xyWing],
];

/**
 * Solves `grid` with human techniques only. `check` (a test aid): the known solution; any step that contradicts it
 * throws, which proves every technique sound on that grid. `maxLevel`: use no technique above this level (the bank
 * test shows an Intermediate puzzle can't be finished with singles alone, and an Expert one not without level 3).
 */
export function solveWithTechniques(
  grid: readonly number[],
  check?: readonly number[],
  maxLevel: TechniqueLevel = 3,
): TechniqueResult {
  const b = new Board(grid, check);
  const used = new Set<Technique>();
  let level: 0 | TechniqueLevel = 0;
  const steps = STEPS.filter(([name]) => TECHNIQUE_LEVEL[name] <= maxLevel);
  while (!b.done() && !b.broken) {
    let progressed = false;
    for (const [name, step] of steps) {
      if (step(b)) {
        used.add(name);
        level = Math.max(level, TECHNIQUE_LEVEL[name]) as TechniqueLevel;
        progressed = true;
        break;
      }
      if (b.broken) break;
    }
    if (!progressed) break;
  }
  return { solved: b.done() && !b.broken, level, used: [...used], values: [...b.values] };
}

/** The difficulty level a puzzle needs (1-3), or null when these techniques can't finish it. */
export function techniqueLevel(grid: readonly number[]): TechniqueLevel | null {
  const result = solveWithTechniques(grid);
  if (!result.solved) return null;
  return result.level === 0 ? 1 : result.level;
}
