// Games hub progress rules, pure and client-safe (the hub shows the lock reasons from them; the server decides with
// them). Puzzles are personal progress: what one person has cleared opens the next difficulty for them, nothing is
// ranked or shown to anyone else. Stored as GameProgress.clearedPuzzleIds (one row per person and game); a puzzle id
// starts with its difficulty's letter (b01, i07, e30), so the counts need no lookup. Tests: progress.test.ts.
//
// Unlock rule: Beginner is always open; Intermediate opens after UNLOCK_AFTER_CLEARED different Beginner puzzles are
// cleared; Expert after UNLOCK_AFTER_CLEARED different Intermediate puzzles. Replaying a cleared puzzle counts nothing.

export const GAME_DIFFICULTIES = ["beginner", "intermediate", "expert"] as const;
export type GameDifficulty = (typeof GAME_DIFFICULTIES)[number];

/** Different puzzles of one level to clear before the next level opens. */
export const UNLOCK_AFTER_CLEARED = 3;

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

/** Whether a level is open: Beginner always; each later level once the level before has enough clears. */
export function isDifficultyUnlocked(difficulty: GameDifficulty, counts: ClearedCounts): boolean {
  const previous = previousDifficulty(difficulty);
  if (!previous) return true;
  return isDifficultyUnlocked(previous, counts) && counts[previous] >= UNLOCK_AFTER_CLEARED;
}

export function unlockedDifficulties(counts: ClearedCounts): GameDifficulty[] {
  return GAME_DIFFICULTIES.filter((d) => isDifficultyUnlocked(d, counts));
}

/** Why a level is locked: which level to clear puzzles in, and how many more. Null when it is open. */
export function lockReason(
  difficulty: GameDifficulty,
  counts: ClearedCounts,
): { clearIn: GameDifficulty; remaining: number } | null {
  if (isDifficultyUnlocked(difficulty, counts)) return null;
  const previous = previousDifficulty(difficulty)!;
  if (!isDifficultyUnlocked(previous, counts)) return lockReason(previous, counts);
  return { clearIn: previous, remaining: Math.max(0, UNLOCK_AFTER_CLEARED - counts[previous]) };
}

/** The level a clear opened: open after, not before. Null when nothing new opened. */
export function newlyUnlockedDifficulty(before: readonly string[], after: readonly string[]): GameDifficulty | null {
  const was = clearedCounts(before);
  const now = clearedCounts(after);
  return GAME_DIFFICULTIES.find((d) => !isDifficultyUnlocked(d, was) && isDifficultyUnlocked(d, now)) ?? null;
}

/** The progress the hub shows (sent to the person's own browser only): counts and open levels, never puzzle data. */
export type GameProgressView = { cleared: ClearedCounts; unlocked: GameDifficulty[] };

export function progressView(clearedIds: readonly string[]): GameProgressView {
  const cleared = clearedCounts(clearedIds);
  return { cleared, unlocked: unlockedDifficulties(cleared) };
}

/** A puzzle as a browser gets it: its id, level and givens (81 digits, 0 = a cell to fill). Never its solution. */
export type PuzzleView = { id: string; difficulty: GameDifficulty; givens: number[] };

/** A difficulty's place in the order, 1-based (Beginner 1, Intermediate 2, Expert 3): the celebration's level. */
export function difficultyLevelNumber(difficulty: GameDifficulty): number {
  return GAME_DIFFICULTIES.indexOf(difficulty) + 1;
}
