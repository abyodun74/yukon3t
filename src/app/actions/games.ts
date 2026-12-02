"use server";

import { revalidatePath } from "next/cache";
import { requireVerifiedUser } from "@/lib/auth-guards";
import { checkRateLimit } from "@/lib/rate-limit";
import { sudokuPuzzleRequestSchema, sudokuSubmitSchema } from "@/lib/validations";
import {
  clearedCounts,
  difficultyOfPuzzleId,
  isDifficultyUnlocked,
  newlyUnlockedDifficulty,
  progressView,
  type GameDifficulty,
  type GameProgressView,
} from "@/lib/games/progress";
import { loadClearedPuzzleIds, recordPuzzleCleared } from "@/lib/games/games-data";
import { isSudokuSolution, nextSudokuPuzzle, sudokuPuzzleView, type SudokuPuzzleView } from "@/lib/games/sudoku-data";

// Games hub (/games): solo Sudoku, Phase 1. Every action re-derives the player from the session (requireVerifiedUser:
// never a guest, never an unverified or inactive account), validates with Zod, and decides everything on the server:
// which levels are open (from this person's own cleared puzzles, src/lib/games/progress.ts) and whether a board is
// solved (compared with the stored solution, src/lib/games/sudoku-data.ts). A browser only ever gets a puzzle's id
// and givens, and its own progress counts; never a solution, never a User row, never anyone else's progress.

export type GamesError = "invalid" | "locked" | "rate_limited" | "not_solved";

type Result<T> = ({ error: null } & T) | { error: GamesError };

const GAME = "sudoku" as const;

/** The next Sudoku at `difficulty` (after `afterId` when given), if that level is open for this person. */
export async function loadSudokuPuzzle(input: {
  difficulty: GameDifficulty;
  afterId?: string | null;
}): Promise<Result<{ puzzle: SudokuPuzzleView; cleared: boolean; progress: GameProgressView }>> {
  const user = await requireVerifiedUser();
  const parsed = sudokuPuzzleRequestSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gamePuzzle", user.id))) return { error: "rate_limited" };
  const clearedIds = await loadClearedPuzzleIds(user.id, GAME);
  if (!isDifficultyUnlocked(parsed.data.difficulty, clearedCounts(clearedIds))) return { error: "locked" };
  const puzzle = nextSudokuPuzzle(parsed.data.difficulty, clearedIds, parsed.data.afterId);
  return { error: null, puzzle, cleared: clearedIds.includes(puzzle.id), progress: progressView(clearedIds) };
}

/**
 * Checks a finished board. Solved = exactly the stored solution of that puzzle (a full, rule-abiding board that keeps
 * the givens is that solution, since every puzzle has exactly one). A first clear is recorded once (replays and
 * repeated submits count nothing) and answers which level, if any, it just opened.
 */
export async function submitSudokuSolution(input: {
  puzzleId: string;
  grid: string;
}): Promise<Result<{ newlyCleared: boolean; unlocked: GameDifficulty | null; progress: GameProgressView }>> {
  const user = await requireVerifiedUser();
  const parsed = sudokuSubmitSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { puzzleId } = parsed.data;
  const difficulty = difficultyOfPuzzleId(puzzleId);
  if (!difficulty || !sudokuPuzzleView(puzzleId)) return { error: "invalid" };
  if (!(await checkRateLimit("gameSolveCheck", user.id))) return { error: "rate_limited" };
  const clearedIds = await loadClearedPuzzleIds(user.id, GAME);
  // A level still locked for this person can't be cleared (its puzzles are never handed out to them either).
  if (!isDifficultyUnlocked(difficulty, clearedCounts(clearedIds))) return { error: "locked" };
  const grid = [...parsed.data.grid].map(Number);
  if (!isSudokuSolution(puzzleId, grid)) return { error: "not_solved" };

  const { newlyCleared, before, after } = await recordPuzzleCleared(user.id, GAME, puzzleId);
  if (newlyCleared) revalidatePath("/games");
  return {
    error: null,
    newlyCleared,
    unlocked: newlyCleared ? newlyUnlockedDifficulty(before, after) : null,
    progress: progressView(after),
  };
}
