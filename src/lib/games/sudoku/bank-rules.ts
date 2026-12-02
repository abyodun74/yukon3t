// How the Sudoku bank is built and checked (scripts/generate-sudoku-bank.ts writes it, bank.test.ts re-checks it):
// pure, no puzzle data. Per difficulty: the technique level a puzzle must need exactly (techniques.ts), how many
// givens the generator aims to leave, and where its seeds start (so the three levels never share a seed).

import type { GameDifficulty } from "@/lib/games/progress";
import type { TechniqueLevel } from "@/lib/games/sudoku/techniques";

/** Puzzles per difficulty in the bank. */
export const SUDOKU_BANK_PER_LEVEL = 30;

export const SUDOKU_LEVEL_RULES: Record<
  GameDifficulty,
  { techniqueLevel: TechniqueLevel; targetGivens: number; seedBase: number }
> = {
  // Singles only, with a generous number of givens.
  beginner: { techniqueLevel: 1, targetGivens: 38, seedBase: 100_000 },
  // Fewer givens: needs pairs / triples / pointing / claiming somewhere.
  intermediate: { techniqueLevel: 2, targetGivens: 24, seedBase: 200_000 },
  // As few givens as uniqueness allows: needs X-wing, Swordfish or XY-wing somewhere.
  expert: { techniqueLevel: 3, targetGivens: 22, seedBase: 300_000 },
};
