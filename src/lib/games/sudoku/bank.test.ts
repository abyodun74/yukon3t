import { describe, expect, it } from "vitest";
import { SUDOKU_BANK } from "@/lib/games/sudoku/bank";
import { SUDOKU_BANK_PER_LEVEL, SUDOKU_LEVEL_RULES } from "@/lib/games/sudoku/bank-rules";
import { formatGrid, isCompleteAndValid, parseGrid, respectsGivens } from "@/lib/games/sudoku/grid";
import { countSolutions, solveGrid } from "@/lib/games/sudoku/solver";
import { solveWithTechniques } from "@/lib/games/sudoku/techniques";
import { generatePuzzle } from "@/lib/games/sudoku/generator";
import { GAME_DIFFICULTIES, difficultyOfPuzzleId, puzzleIdFor } from "@/lib/games/progress";

// Re-verifies every puzzle in the committed bank (scripts/generate-sudoku-bank.ts wrote it): ids, exactly one
// solution, the stored solution is that solution, the givens sit inside it, the grade is exactly the level's (and the
// level below can't finish it), and the stored seed re-makes it (the puzzle is this repository's own).

describe("Sudoku bank", () => {
  it(`has ${SUDOKU_BANK_PER_LEVEL} puzzles per level with ids b01.., i01.., e01.. in order`, () => {
    for (const difficulty of GAME_DIFFICULTIES) {
      const level = SUDOKU_BANK.filter((e) => e.difficulty === difficulty);
      expect(level).toHaveLength(SUDOKU_BANK_PER_LEVEL);
      expect(level.map((e) => e.id)).toEqual(
        Array.from({ length: SUDOKU_BANK_PER_LEVEL }, (_, k) => puzzleIdFor(difficulty, k + 1)),
      );
      for (const entry of level) expect(difficultyOfPuzzleId(entry.id)).toBe(difficulty);
    }
    expect(new Set(SUDOKU_BANK.map((e) => e.id)).size).toBe(SUDOKU_BANK.length);
    expect(new Set(SUDOKU_BANK.map((e) => e.givens)).size).toBe(SUDOKU_BANK.length);
    expect(new Set(SUDOKU_BANK.map((e) => e.solution)).size).toBe(SUDOKU_BANK.length);
    expect(new Set(SUDOKU_BANK.map((e) => e.seed)).size).toBe(SUDOKU_BANK.length);
  });

  it.each(SUDOKU_BANK.map((e) => [e.id, e] as const))("%s: unique solution, stored correctly, givens inside it", (_, entry) => {
    const givens = parseGrid(entry.givens)!;
    const solution = parseGrid(entry.solution)!;
    expect(givens).not.toBeNull();
    expect(solution).not.toBeNull();
    expect(isCompleteAndValid(solution)).toBe(true);
    expect(respectsGivens(givens, solution)).toBe(true);
    expect(givens.some((g) => g === 0)).toBe(true);
    expect(countSolutions(givens, 2)).toBe(1);
    expect(solveGrid(givens)).toEqual(solution);
  });

  it.each(SUDOKU_BANK.map((e) => [e.id, e] as const))("%s: graded exactly by the technique solver", (_, entry) => {
    const givens = parseGrid(entry.givens)!;
    const solution = parseGrid(entry.solution)!;
    const level = SUDOKU_LEVEL_RULES[entry.difficulty].techniqueLevel;
    const result = solveWithTechniques(givens, solution);
    expect(result.solved).toBe(true);
    expect(formatGrid(result.values)).toBe(entry.solution);
    expect(Math.max(1, result.level)).toBe(level);
    // Strictly harder than the level below: without this level's techniques the solver gets stuck.
    if (level > 1) expect(solveWithTechniques(givens, solution, (level - 1) as 1 | 2).solved).toBe(false);
  });

  it.each(SUDOKU_BANK.map((e) => [e.id, e] as const))("%s: re-made from its seed by our own generator", (_, entry) => {
    const made = generatePuzzle(entry.seed, SUDOKU_LEVEL_RULES[entry.difficulty].targetGivens);
    expect(formatGrid(made.puzzle)).toBe(entry.givens);
    expect(formatGrid(made.solution)).toBe(entry.solution);
    const base = SUDOKU_LEVEL_RULES[entry.difficulty].seedBase;
    expect(entry.seed).toBeGreaterThan(base);
    expect(entry.seed).toBeLessThan(base + 100_000);
  });
});
