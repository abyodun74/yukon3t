// The Sudoku puzzle generator, pure and seeded: the same seed always gives the same puzzle, so every puzzle in the
// bank can be re-made from the seed stored with it. Each puzzle starts from a full grid filled in a seeded random
// order (solver.ts), then cells are emptied in symmetric pairs, in a seeded random order, keeping an emptied pair only
// while the grid still has exactly one solution (countSolutions up to 2), until `targetGivens` is reached or no pair
// can go. Nothing is copied from anywhere: every grid comes from this code and its seed. How hard the result is gets
// decided afterwards by techniques.ts. Used offline only, by scripts/generate-sudoku-bank.ts. Tests: generator.test.ts.

import { CELLS } from "@/lib/games/sudoku/grid";
import { countSolutions, fillGrid, maskDigits } from "@/lib/games/sudoku/solver";
import { seededRandom, shuffled } from "@/lib/games/seeded";

// mulberry32 and the shuffle live in src/lib/games/seeded.ts (shared with Memory Pairs and Merge); re-exported here
// unchanged, so every banked puzzle is still re-made from its seed exactly (bank.test.ts).
export { seededRandom, shuffled };

export type GeneratedPuzzle = { seed: number; puzzle: number[]; solution: number[] };

/**
 * One puzzle with exactly one solution. `targetGivens`: stop emptying cells once only this many are left (the result
 * may keep more when no further pair can go without a second solution).
 */
export function generatePuzzle(seed: number, targetGivens: number): GeneratedPuzzle {
  const random = seededRandom(seed);
  const solution = fillGrid((mask) => shuffled(maskDigits(mask), random));
  const puzzle = [...solution];
  // Pairs of cells opposite each other through the centre (the centre cell alone), in a random order.
  const pairs: number[][] = [];
  for (let i = 0; i <= 40; i++) pairs.push(i === 40 ? [40] : [i, CELLS - 1 - i]);
  let givens = CELLS;
  for (const pair of shuffled(pairs, random)) {
    if (givens - pair.length < targetGivens) continue;
    const saved = pair.map((i) => puzzle[i]);
    for (const i of pair) puzzle[i] = 0;
    if (countSolutions(puzzle, 2) === 1) {
      givens -= pair.length;
    } else {
      pair.forEach((i, k) => (puzzle[i] = saved[k]));
    }
  }
  return { seed, puzzle, solution };
}
