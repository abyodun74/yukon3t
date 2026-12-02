// The Games hub's games, pure and client-safe. Phase 1 has one: solo Sudoku. Adding a game later means one entry
// here, its board in the hub's BOARDS map (src/components/games/games-hub.tsx, typed by GameKey so it can't be
// forgotten), its name in the `games` dictionary area in all nine languages, and its own server half and actions;
// progress (GameProgress, src/lib/games/progress.ts) is already per game. Tests: registry.test.ts.

import { GAME_DIFFICULTIES, type GameDifficulty } from "@/lib/games/progress";

export const GAME_KEYS = ["sudoku"] as const;
export type GameKey = (typeof GAME_KEYS)[number];

export type GameEntry = {
  key: GameKey;
  /** The levels it has, easiest first (each later one unlocks from the one before: progress.ts). */
  difficulties: readonly GameDifficulty[];
};

export const GAMES: readonly GameEntry[] = [{ key: "sudoku", difficulties: GAME_DIFFICULTIES }];

export function isGameKey(value: unknown): value is GameKey {
  return typeof value === "string" && (GAME_KEYS as readonly string[]).includes(value);
}
