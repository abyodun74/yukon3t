import { describe, expect, it } from "vitest";
import { generatePuzzle, seededRandom, shuffled } from "@/lib/games/sudoku/generator";
import { CELLS, filledCount, isCompleteAndValid, respectsGivens } from "@/lib/games/sudoku/grid";
import { countSolutions } from "@/lib/games/sudoku/solver";

describe("sudoku generator", () => {
  it("is seeded: the same seed gives the same numbers, puzzle and solution", () => {
    const a = seededRandom(7);
    const b = seededRandom(7);
    const sequence = Array.from({ length: 5 }, () => a());
    expect(Array.from({ length: 5 }, () => b())).toEqual(sequence);
    for (const n of sequence) expect(n >= 0 && n < 1).toBe(true);
    expect(generatePuzzle(1234, 26)).toEqual(generatePuzzle(1234, 26));
    expect(generatePuzzle(1234, 26).puzzle).not.toEqual(generatePuzzle(1235, 26).puzzle);
  });

  it("shuffles without losing or adding items", () => {
    const items = Array.from({ length: 20 }, (_, i) => i);
    const out = shuffled(items, seededRandom(3));
    expect([...out].sort((x, y) => x - y)).toEqual(items);
    expect(out).not.toEqual(items);
    expect(items[0]).toBe(0); // the input is not touched
  });

  it("makes puzzles with exactly one solution, symmetric givens inside a valid solution, near the target", () => {
    for (const [seed, target] of [
      [1, 38],
      [2, 30],
      [3, 24],
      [4, 22],
    ]) {
      const { puzzle, solution } = generatePuzzle(seed, target);
      expect(isCompleteAndValid(solution)).toBe(true);
      expect(respectsGivens(puzzle, solution)).toBe(true);
      expect(countSolutions(puzzle, 2)).toBe(1);
      expect(filledCount(puzzle)).toBeGreaterThanOrEqual(target);
      expect(filledCount(puzzle)).toBeLessThanOrEqual(target + 12);
      // Givens come in pairs mirrored through the centre.
      for (let i = 0; i < CELLS; i++) expect(puzzle[i] > 0).toBe(puzzle[CELLS - 1 - i] > 0);
    }
  });

  it("leaves a full grid when the target is 81", () => {
    const { puzzle, solution } = generatePuzzle(9, 81);
    expect(puzzle).toEqual(solution);
  });
});
