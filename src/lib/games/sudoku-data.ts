// The server half of Sudoku: the only module that reads the puzzle bank (src/lib/games/sudoku/bank.ts, solutions
// included), imported only by server code (sudoku-server-only.test.ts). What leaves it for a browser is a puzzle's id,
// difficulty and givens; a solution never does. Completion is decided here, by comparing a submitted full grid with
// the stored solution.

import { SUDOKU_BANK, type SudokuBankEntry } from "@/lib/games/sudoku/bank";
import type { GameDifficulty, PuzzleView } from "@/lib/games/progress";
import { parseGrid } from "@/lib/games/sudoku/grid";

/** A puzzle as a browser gets it (id, level, givens; never the solution). */
export type SudokuPuzzleView = PuzzleView;

const BY_ID = new Map<string, SudokuBankEntry>(SUDOKU_BANK.map((entry) => [entry.id, entry]));

function view(entry: SudokuBankEntry): SudokuPuzzleView {
  return { id: entry.id, difficulty: entry.difficulty, givens: parseGrid(entry.givens)! };
}

/** The bank's puzzles of one difficulty, in bank order. */
function puzzlesOf(difficulty: GameDifficulty): SudokuBankEntry[] {
  return SUDOKU_BANK.filter((entry) => entry.difficulty === difficulty);
}

export function sudokuPuzzleCount(difficulty: GameDifficulty): number {
  return puzzlesOf(difficulty).length;
}

/** The puzzle `id` as a browser may see it, or null when the bank has no such puzzle. */
export function sudokuPuzzleView(id: string): SudokuPuzzleView | null {
  const entry = BY_ID.get(id);
  return entry ? view(entry) : null;
}

/**
 * The next puzzle to offer at `difficulty`: the first one in bank order after `afterId` (wrapping round) that this
 * person hasn't cleared; once every puzzle of the level is cleared, simply the next one (a replay, which counts
 * nothing). `afterId` of another level, unknown or absent: from the start of the level.
 */
export function nextSudokuPuzzle(
  difficulty: GameDifficulty,
  clearedIds: readonly string[],
  afterId?: string | null,
): SudokuPuzzleView {
  const list = puzzlesOf(difficulty);
  const cleared = new Set(clearedIds);
  const start = afterId ? list.findIndex((entry) => entry.id === afterId) + 1 : 0;
  const ordered = [...list.slice(start), ...list.slice(0, start)];
  return view(ordered.find((entry) => !cleared.has(entry.id)) ?? ordered[0]);
}

/** True only when `grid` (81 digits 1-9) is exactly puzzle `id`'s stored solution. */
export function isSudokuSolution(id: string, grid: readonly number[]): boolean {
  const entry = BY_ID.get(id);
  if (!entry || grid.length !== 81) return false;
  return grid.every((value, i) => Number.isInteger(value) && value === Number(entry.solution[i]));
}
