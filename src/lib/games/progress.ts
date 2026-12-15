// Games hub progress rules, pure and client-safe (the hub shows the lock reasons from them; the server decides with
// them). Puzzles are personal progress: what one person has cleared opens the next difficulty for them, nothing is
// ranked or shown to anyone else. Stored as GameProgress.clearedPuzzleIds (one row per person and game); a puzzle id
// starts with its difficulty's letter (b01, i07, e30), so the counts need no lookup. Every game uses the same id
// grammar: Sudoku's ids name a banked puzzle, Memory Pairs' and Merge's a numbered seeded deal (src/lib/games/deals.ts).
// Tests: progress.test.ts.
//
// Unlock rule, the same for every game: Beginner is always open; Intermediate opens after N different Beginner
// puzzles are cleared; Expert after N different Intermediate puzzles. N is one constant per game
// (UNLOCK_AFTER_CLEARED_BY_GAME). Replaying a cleared puzzle counts nothing.

import type { GameKey } from "@/lib/games/registry";

export const GAME_DIFFICULTIES = ["beginner", "intermediate", "expert"] as const;
export type GameDifficulty = (typeof GAME_DIFFICULTIES)[number];

/** Sudoku: different puzzles of one level to clear before the next level opens. */
export const UNLOCK_AFTER_CLEARED = 3;
/** Memory Pairs: different deals of one level to clear before the next level opens. */
export const MEMORY_UNLOCK_AFTER_CLEARED = 3;
/** Merge: different deals of one level to clear (reach the level's target tile) before the next level opens. */
export const MERGE_UNLOCK_AFTER_CLEARED = 3;
/** Four in a Row: different solo deals of one level cleared (four in a row against the computer) before the next opens.
 *  Shared matches against another person never count here. */
export const FOUR_UNLOCK_AFTER_CLEARED = 3;
/** Chess: different solo deals of one level cleared (checkmating the computer) before the next opens. Shared matches
 *  against another person never count here. */
export const CHESS_UNLOCK_AFTER_CLEARED = 3;
/** Pool: different solo deals of one level cleared (the 8 potted legally against the computer) before the next opens.
 *  Shared matches never count here. */
export const POOL_UNLOCK_AFTER_CLEARED = 3;
/** Snooker: different solo deals of one level cleared (the final black potted legally against the computer) before the
 *  next opens. Shared matches never count here. */
export const SNOOKER_UNLOCK_AFTER_CLEARED = 3;
/** Word Tiles: different solo deals of one level cleared (a finished game with more points than the computer) before
 *  the next opens. Shared matches never count here. */
export const WORD_TILES_UNLOCK_AFTER_CLEARED = 3;
/** Penalty Shootout: different solo deals of one level cleared (a shootout taken from the computer) before the next opens.
 *  Two players on one device never count here. */
export const SOCCER_UNLOCK_AFTER_CLEARED = 3;

/** Ghost Racing: different solo deals of one level cleared (a run that finished ahead of that deal's computer ghost)
 *  before the next opens. Races against members' shared ghosts never count here. */
export const RACING_UNLOCK_AFTER_CLEARED = 3;

/** Tic-Tac-Toe: solo deals won against the computer at a level before the next level opens (Phase 9, owner brief). */
export const TIC_TAC_TOE_UNLOCK_AFTER_CLEARED = 3;
/** Jigsaw: pictures finished at a level before the next level opens (Phase 9, owner brief). */
export const JIGSAW_UNLOCK_AFTER_CLEARED = 3;
/** Blackjack: rounds taken from the dealer at a level before the next level opens (Phase 10, owner brief). */
export const BLACKJACK_UNLOCK_AFTER_CLEARED = 3;
/** Bowling: games finished ahead of the computer at a level before the next level opens (Phase 10, owner brief). */
export const BOWLING_UNLOCK_AFTER_CLEARED = 3;

/** N per game: the only place each game's number lives. */
export const UNLOCK_AFTER_CLEARED_BY_GAME: Readonly<Record<GameKey, number>> = {
  sudoku: UNLOCK_AFTER_CLEARED,
  memory: MEMORY_UNLOCK_AFTER_CLEARED,
  merge: MERGE_UNLOCK_AFTER_CLEARED,
  fourInARow: FOUR_UNLOCK_AFTER_CLEARED,
  chess: CHESS_UNLOCK_AFTER_CLEARED,
  pool: POOL_UNLOCK_AFTER_CLEARED,
  snooker: SNOOKER_UNLOCK_AFTER_CLEARED,
  wordTiles: WORD_TILES_UNLOCK_AFTER_CLEARED,
  soccer: SOCCER_UNLOCK_AFTER_CLEARED,
  racing: RACING_UNLOCK_AFTER_CLEARED,
  ticTacToe: TIC_TAC_TOE_UNLOCK_AFTER_CLEARED,
  jigsaw: JIGSAW_UNLOCK_AFTER_CLEARED,
  blackjack: BLACKJACK_UNLOCK_AFTER_CLEARED,
  bowling: BOWLING_UNLOCK_AFTER_CLEARED,
};

const LETTER: Record<GameDifficulty, string> = { beginner: "b", intermediate: "i", expert: "e" };

/** A puzzle id: its difficulty's letter and two digits ("b01"). */
export const PUZZLE_ID_PATTERN = /^[bie][0-9]{2}$/;

export function isPuzzleId(value: unknown): value is string {
  return typeof value === "string" && PUZZLE_ID_PATTERN.test(value);
}

/** The id of the n-th (1-based) puzzle of a difficulty. */
export function puzzleIdFor(difficulty: GameDifficulty, n: number): string {
  return `${LETTER[difficulty]}${String(n).padStart(2, "0")}`;
}

/** The difficulty a puzzle id belongs to, or null for anything that isn't a puzzle id. */
export function difficultyOfPuzzleId(id: string): GameDifficulty | null {
  if (!isPuzzleId(id)) return null;
  return GAME_DIFFICULTIES.find((d) => LETTER[d] === id[0]) ?? null;
}

export function isGameDifficulty(value: unknown): value is GameDifficulty {
  return typeof value === "string" && (GAME_DIFFICULTIES as readonly string[]).includes(value);
}

export type ClearedCounts = Record<GameDifficulty, number>;

/** Different puzzles cleared per difficulty (duplicates and unknown ids count nothing). */
export function clearedCounts(clearedIds: readonly string[]): ClearedCounts {
  const counts: ClearedCounts = { beginner: 0, intermediate: 0, expert: 0 };
  for (const id of new Set(clearedIds)) {
    const difficulty = difficultyOfPuzzleId(id);
    if (difficulty) counts[difficulty] += 1;
  }
  return counts;
}

/** The level before `difficulty` (the one whose clears open it), or null for Beginner. */
export function previousDifficulty(difficulty: GameDifficulty): GameDifficulty | null {
  const index = GAME_DIFFICULTIES.indexOf(difficulty);
  return index > 0 ? GAME_DIFFICULTIES[index - 1] : null;
}

/** Whether a level of `game` is open: Beginner always; each later level once the level before has enough clears. */
export function isDifficultyUnlocked(difficulty: GameDifficulty, counts: ClearedCounts, game: GameKey): boolean {
  const previous = previousDifficulty(difficulty);
  if (!previous) return true;
  return isDifficultyUnlocked(previous, counts, game) && counts[previous] >= UNLOCK_AFTER_CLEARED_BY_GAME[game];
}

export function unlockedDifficulties(counts: ClearedCounts, game: GameKey): GameDifficulty[] {
  return GAME_DIFFICULTIES.filter((d) => isDifficultyUnlocked(d, counts, game));
}

/** Why a level is locked: which level to clear puzzles in, and how many more. Null when it is open. */
export function lockReason(
  difficulty: GameDifficulty,
  counts: ClearedCounts,
  game: GameKey,
): { clearIn: GameDifficulty; remaining: number } | null {
  if (isDifficultyUnlocked(difficulty, counts, game)) return null;
  const previous = previousDifficulty(difficulty)!;
  if (!isDifficultyUnlocked(previous, counts, game)) return lockReason(previous, counts, game);
  return { clearIn: previous, remaining: Math.max(0, UNLOCK_AFTER_CLEARED_BY_GAME[game] - counts[previous]) };
}

/** The level a clear opened: open after, not before. Null when nothing new opened. */
export function newlyUnlockedDifficulty(
  before: readonly string[],
  after: readonly string[],
  game: GameKey,
): GameDifficulty | null {
  const was = clearedCounts(before);
  const now = clearedCounts(after);
  return GAME_DIFFICULTIES.find((d) => !isDifficultyUnlocked(d, was, game) && isDifficultyUnlocked(d, now, game)) ?? null;
}

/** The progress the hub shows (sent to the person's own browser only): counts and open levels, never puzzle data. */
export type GameProgressView = { cleared: ClearedCounts; unlocked: GameDifficulty[] };

export function progressView(clearedIds: readonly string[], game: GameKey): GameProgressView {
  const cleared = clearedCounts(clearedIds);
  return { cleared, unlocked: unlockedDifficulties(cleared, game) };
}

/** A puzzle as a browser gets it: its id, level and givens (81 digits, 0 = a cell to fill). Never its solution. */
export type PuzzleView = { id: string; difficulty: GameDifficulty; givens: number[] };

/** A difficulty's place in the order, 1-based (Beginner 1, Intermediate 2, Expert 3): the celebration's level. */
export function difficultyLevelNumber(difficulty: GameDifficulty): number {
  return GAME_DIFFICULTIES.indexOf(difficulty) + 1;
}
