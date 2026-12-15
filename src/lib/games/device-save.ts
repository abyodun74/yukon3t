// Unfinished Games hub games kept on this device, shared by every game: per signed-in person and game, in
// localStorage under a versioned key; when storage throws or is missing (private mode, a blocked WebView, quota) it
// lives in memory until the page reloads. Nothing here ever throws. Each game keeps one unfinished game per level and
// parses what it reads itself (anything malformed, tampered with or from another version is ignored). Removed on
// sign-out (clearSavedGamesForUser, from sign-out-client.ts) for every registered game. Sudoku's board
// (sudoku/saved-board.ts), Memory Pairs' flips (memory/saved.ts), Merge's moves (merge/saved.ts) and Jigsaw's tries
// (jigsaw/saved.ts) build on this, as do the other games that keep an unfinished game (Bowling's key also holds the
// person's own highest total per level, bowling/saved.ts); Four in a Row, Tic-Tac-Toe and Blackjack against the computer
// and Ghost Racing keep nothing here.
// Tests: device-save.test.ts.

import { GAME_DIFFICULTIES, isGameDifficulty, type GameDifficulty } from "@/lib/games/progress";
import { GAME_KEYS } from "@/lib/games/registry";

/** The key format's version (each game's stored value also carries its own `v`). */
export const SAVED_GAME_KEY_VERSION = 1;

/** The storage key: versioned, per game and per signed-in person. */
export function savedGameKey(gameKey: string, userId: string): string {
  return `yukon3t.games.${gameKey}.v${SAVED_GAME_KEY_VERSION}:${userId}`;
}

export type StorageLike = { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void };

/** A store for one kind of saved value: storage when it works, else memory. Never throws. */
export function createDeviceStore<T>(storage: () => StorageLike | null, parse: (raw: string | null) => T | null) {
  const memory = new Map<string, string>();
  const store = (): StorageLike | null => {
    try {
      return storage();
    } catch {
      return null;
    }
  };
  return {
    read(key: string): T | null {
      let raw: string | null = memory.get(key) ?? null;
      const s = store();
      if (s) {
        try {
          raw = s.getItem(key) ?? raw;
        } catch {
          // Memory only.
        }
      }
      return parse(raw);
    },
    write(key: string, value: T): void {
      const raw = JSON.stringify(value);
      memory.set(key, raw);
      const s = store();
      if (!s) return;
      try {
        s.setItem(key, raw);
      } catch {
        // Kept in memory until the page reloads.
      }
    },
  };
}

/** One unfinished game per level, and the level last shown. */
export type LevelSaves<E> = { v: number; difficulty: GameDifficulty; levels: Partial<Record<GameDifficulty, E>> };

/**
 * Parses a stored LevelSaves of `version`: JSON, the right version, a known level shown; each level's entry through
 * `parseEntry` (given the level, so an entry saved under the wrong level is dropped). Malformed = null.
 */
export function parseLevelSaves<E>(
  raw: string | null,
  version: number,
  parseEntry: (value: unknown, difficulty: GameDifficulty) => E | null,
): LevelSaves<E> | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (v.v !== version || !isGameDifficulty(v.difficulty)) return null;
  const levels: LevelSaves<E>["levels"] = {};
  const rawLevels = (v.levels && typeof v.levels === "object" ? v.levels : {}) as Record<string, unknown>;
  for (const d of GAME_DIFFICULTIES) {
    const entry = parseEntry(rawLevels[d], d);
    if (entry) levels[d] = entry;
  }
  return { v: version, difficulty: v.difficulty, levels };
}

/** `saved` with `difficulty`'s entry replaced (or removed, for null), and `difficulty` as the one shown. */
export function withLevel<E>(
  saved: LevelSaves<E> | null,
  version: number,
  difficulty: GameDifficulty,
  entry: E | null,
): LevelSaves<E> {
  const levels = { ...(saved?.levels ?? {}) };
  if (entry) levels[difficulty] = entry;
  else delete levels[difficulty];
  return { v: version, difficulty, levels };
}

/** Sign-out on this device: forgets every game's unfinished games of that person. Never throws. */
export function clearSavedGamesForUser(userId: string, storage: () => StorageLike | null): void {
  let s: StorageLike | null = null;
  try {
    s = storage();
  } catch {
    return;
  }
  if (!s) return;
  for (const game of GAME_KEYS) {
    try {
      s.removeItem(savedGameKey(game, userId));
    } catch {
      // Nothing more to do.
    }
  }
}
