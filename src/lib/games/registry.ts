// The Games hub's games, pure and client-safe. Phase 1 added solo Sudoku; Phase 2 added two more solo games, Memory
// Pairs and Merge; Phase 3 adds Four in a Row (solo against the computer, and head-to-head in a shared Circle or
// Collab: src/lib/games/matches.ts); Phase 4 adds Chess (solo against the built-in computer at three levels, and
// head-to-head through the same shared matches). Adding a game means one entry here, its board in the hub's BOARDS map
// (src/components/games/games-hub.tsx, typed by GameKey so it can't be forgotten), its N in
// UNLOCK_AFTER_CLEARED_BY_GAME (src/lib/games/progress.ts, also typed by GameKey), its name in the `games` dictionary
// area in all nine languages, and its own actions; progress (GameProgress) is already per game.
// Tests: progress.test.ts.

import { GAME_DIFFICULTIES, type GameDifficulty } from "@/lib/games/progress";

export const GAME_KEYS = ["sudoku", "memory", "merge", "fourInARow", "chess"] as const;
export type GameKey = (typeof GAME_KEYS)[number];

export type GameEntry = {
  key: GameKey;
  /** The levels it has, easiest first (each later one unlocks from the one before: progress.ts). */
  difficulties: readonly GameDifficulty[];
};

export const GAMES: readonly GameEntry[] = [
  { key: "sudoku", difficulties: GAME_DIFFICULTIES },
  { key: "memory", difficulties: GAME_DIFFICULTIES },
  { key: "merge", difficulties: GAME_DIFFICULTIES },
  { key: "fourInARow", difficulties: GAME_DIFFICULTIES },
  { key: "chess", difficulties: GAME_DIFFICULTIES },
];

export function isGameKey(value: unknown): value is GameKey {
  return typeof value === "string" && (GAME_KEYS as readonly string[]).includes(value);
}
