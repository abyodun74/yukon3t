import { describe, expect, it } from "vitest";
import { TECHNIQUE_LEVEL, solveWithTechniques, techniqueLevel } from "@/lib/games/sudoku/techniques";
import { generatePuzzle } from "@/lib/games/sudoku/generator";
import { formatGrid } from "@/lib/games/sudoku/grid";

// The human-technique solver that grades the bank. Its techniques must be sound (never remove the real answer) and its
// grade must mean what it says: the level of the hardest technique it needed, with easier ones always tried first.

describe("technique solver", () => {
  it("never contradicts the real solution, over hundreds of generated puzzles of every density", () => {
    let solved = 0;
    const levels = new Set<number>();
    for (let seed = 1; seed <= 300; seed++) {
      const target = [38, 30, 24, 20][seed % 4];
      const { puzzle, solution } = generatePuzzle(500_000 + seed, target);
      // `check` makes every placement and elimination assert against the solution (it throws otherwise).
      const result = solveWithTechniques(puzzle, solution);
      if (result.solved) {
        solved++;
        levels.add(result.level);
        expect(formatGrid(result.values)).toBe(formatGrid(solution));
      } else {
        // Stuck is allowed (it isn't graded); what it did place is still right.
        result.values.forEach((v, i) => v && expect(v).toBe(solution[i]));
      }
    }
    expect(solved).toBeGreaterThan(200);
    // The sample reaches every level, so every technique family was exercised.
    expect([...levels].sort()).toEqual([1, 2, 3]);
  }, 60_000);

  it("uses a technique of each level-3 kind somewhere in the sample, each verified sound", () => {
    const used = new Set<string>();
    for (let seed = 1; seed <= 1500 && used.size < 3; seed++) {
      const { puzzle, solution } = generatePuzzle(600_000 + seed, 22);
      const result = solveWithTechniques(puzzle, solution);
      for (const name of result.used) if (TECHNIQUE_LEVEL[name] === 3) used.add(name);
    }
    // X-wing, Swordfish and XY-wing each turned up (and, through `check`, never removed the real answer).
    expect([...used].sort()).toEqual(["swordfish", "xWing", "xyWing"]);
  }, 60_000);

  it("grades by the hardest technique needed, easiest first", () => {
    const full = generatePuzzle(42, 81);
    expect(solveWithTechniques(full.puzzle).level).toBe(0);
    expect(techniqueLevel(full.puzzle)).toBe(1);
    // One empty cell is a naked single.
    const one = [...full.solution];
    one[10] = 0;
    expect(solveWithTechniques(one).used).toEqual(["nakedSingle"]);
    // Limiting the levels never makes a puzzle easier: capped at its own level it is still solved, one below not.
    for (let seed = 1; seed <= 80; seed++) {
      const { puzzle } = generatePuzzle(700_000 + seed, 24);
      const level = techniqueLevel(puzzle);
      if (level === null) continue;
      expect(solveWithTechniques(puzzle, undefined, level).solved).toBe(true);
      if (level > 1) expect(solveWithTechniques(puzzle, undefined, (level - 1) as 1 | 2).solved).toBe(false);
    }
  }, 60_000);

  it("stops on a grid with no solution instead of looping", () => {
    const broken = Array(81).fill(0);
    broken[0] = 1;
    broken[1] = 1;
    const result = solveWithTechniques(broken);
    expect(result.solved).toBe(false);
    expect(techniqueLevel(broken)).toBeNull();
  });
});
