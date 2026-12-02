import { describe, expect, it } from "vitest";
import { countSolutions, fillGrid, maskDigits, solveGrid } from "@/lib/games/sudoku/solver";
import { isCompleteAndValid, parseGrid } from "@/lib/games/sudoku/grid";
import { generatePuzzle } from "@/lib/games/sudoku/generator";

const SOLVED = parseGrid(
  "123456789456789123789123456214365897365897214897214365531642978642978531978531642",
)!;

/** Four cells r1c1 = r2c2 and r1c2 = r2c1, rows in one band, columns in different boxes: swappable. */
function deadlyRectangle(grid: number[]): number[] | null {
  for (let r1 = 0; r1 < 9; r1++) {
    for (let r2 = r1 + 1; r2 < 9 && Math.floor(r2 / 3) === Math.floor(r1 / 3); r2++) {
      for (let c1 = 0; c1 < 9; c1++) {
        for (let c2 = c1 + 1; c2 < 9; c2++) {
          if (Math.floor(c1 / 3) === Math.floor(c2 / 3)) continue;
          const [a, b, c, d] = [grid[r1 * 9 + c1], grid[r1 * 9 + c2], grid[r2 * 9 + c1], grid[r2 * 9 + c2]];
          if (a === d && b === c) return [r1 * 9 + c1, r1 * 9 + c2, r2 * 9 + c1, r2 * 9 + c2];
        }
      }
    }
  }
  return null;
}

describe("sudoku solver", () => {
  it("counts no further than the limit", () => {
    const empty = Array(81).fill(0);
    expect(countSolutions(empty, 2)).toBe(2);
    expect(countSolutions(empty, 5)).toBe(5);
    expect(countSolutions(SOLVED, 2)).toBe(1);
  });

  it("finds exactly one solution once enough cells are given, and two when a swappable pair is opened", () => {
    // Emptying one cell of a solved grid leaves one solution.
    const one = [...SOLVED];
    one[0] = 0;
    expect(countSolutions(one)).toBe(1);
    expect(solveGrid(one)).toEqual(SOLVED);
    // An empty row is forced by its columns: still one solution.
    const row = [...SOLVED];
    for (let c = 0; c < 9; c++) row[c] = 0;
    expect(countSolutions(row)).toBe(1);
    // A "deadly rectangle" (a, b / b, a on two rows of one band and two columns in two boxes), emptied, can be filled
    // either way round: exactly two solutions.
    let base: number[] = SOLVED;
    let rect = deadlyRectangle(base);
    for (let seed = 1; !rect && seed < 200; seed++) {
      base = generatePuzzle(seed, 81).solution;
      rect = deadlyRectangle(base);
    }
    expect(rect).not.toBeNull();
    const two = [...base];
    for (const i of rect!) two[i] = 0;
    expect(countSolutions(two, 5)).toBe(2);
    // Two full bands' worth of empty cells has many solutions.
    const many = [...SOLVED];
    for (let i = 0; i < 54; i++) many[i] = 0;
    expect(countSolutions(many, 2)).toBe(2);
  });

  it("answers 0 for a grid that already breaks a rule or holds a bad value", () => {
    const broken = Array(81).fill(0);
    broken[0] = 3;
    broken[1] = 3;
    expect(countSolutions(broken)).toBe(0);
    expect(solveGrid(broken)).toBeNull();
    expect(countSolutions([...Array(80).fill(0), 10])).toBe(0);
    expect(countSolutions(Array(80).fill(0))).toBe(0);
  });

  it("solves generated puzzles to their own solution", () => {
    for (const seed of [11, 12, 13, 14, 15]) {
      const { puzzle, solution } = generatePuzzle(seed, 26);
      expect(countSolutions(puzzle)).toBe(1);
      expect(solveGrid(puzzle)).toEqual(solution);
    }
  });

  it("fills a complete valid grid in the order it is given", () => {
    const ascending = fillGrid(maskDigits);
    expect(isCompleteAndValid(ascending)).toBe(true);
    const descending = fillGrid((mask) => maskDigits(mask).reverse());
    expect(isCompleteAndValid(descending)).toBe(true);
    expect(descending).not.toEqual(ascending);
    expect(maskDigits(0b101000001)).toEqual([1, 7, 9]);
  });
});
