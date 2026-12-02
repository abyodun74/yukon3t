// An unfinished Sudoku kept on this device, so a reload (or leaving and coming back) is harmless: per signed-in
// person, one board per difficulty, in localStorage under a versioned key; when storage throws or is missing (private
// mode, a blocked WebView, quota) it lives in memory until the page reloads. Cleared on a verified solve. Holds only
// what the player can already see (the puzzle id, its givens, their digits and notes), never a solution. Removed on
// sign-out (clearSavedGamesForUser, from sign-out-client.ts), like unsent chat drafts. Pure parsing plus a small store;
// the key, the store and the sign-out clean-up are the shared src/lib/games/device-save.ts. Tests: saved-board.test.ts.

import { GAME_DIFFICULTIES, isGameDifficulty, isPuzzleId, type GameDifficulty } from "@/lib/games/progress";
import { clearSavedGamesForUser, createDeviceStore, savedGameKey, type StorageLike } from "@/lib/games/device-save";

export { clearSavedGamesForUser, type StorageLike };

export const SAVED_BOARD_VERSION = 1;

export type SavedBoard = { puzzleId: string; givens: number[]; entries: number[]; notes: number[] };
export type SavedGames = { v: typeof SAVED_BOARD_VERSION; difficulty: GameDifficulty; boards: Partial<Record<GameDifficulty, SavedBoard>> };

/** The storage key: versioned, per game and per signed-in person (device-save.ts). */
export const savedBoardKey = savedGameKey;

function digits81(value: unknown, max: number): number[] | null {
  if (!Array.isArray(value) || value.length !== 81) return null;
  if (!value.every((v) => Number.isInteger(v) && v >= 0 && v <= max)) return null;
  return value as number[];
}

function parseBoard(value: unknown): SavedBoard | null {
  if (!value || typeof value !== "object") return null;
  const b = value as Record<string, unknown>;
  if (!isPuzzleId(b.puzzleId)) return null;
  const givens = digits81(b.givens, 9);
  const entries = digits81(b.entries, 9);
  const notes = digits81(b.notes, 0x1ff);
  if (!givens || !entries || !notes) return null;
  // Digits only where the puzzle has a blank, and a puzzle that has blanks at all.
  if (!givens.some((g) => g === 0) || entries.some((e, i) => e !== 0 && givens[i] !== 0)) return null;
  return { puzzleId: b.puzzleId, givens, entries, notes };
}

/** Reads a stored value; anything malformed or from another version is ignored (null). */
export function parseSavedGames(raw: string | null): SavedGames | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (v.v !== SAVED_BOARD_VERSION || !isGameDifficulty(v.difficulty)) return null;
  const boards: SavedGames["boards"] = {};
  const rawBoards = (v.boards && typeof v.boards === "object" ? v.boards : {}) as Record<string, unknown>;
  for (const d of GAME_DIFFICULTIES) {
    const board = parseBoard(rawBoards[d]);
    // A board under the wrong difficulty (its id's letter says which) is dropped.
    if (board && board.puzzleId[0] === d[0]) boards[d] = board;
  }
  return { v: SAVED_BOARD_VERSION, difficulty: v.difficulty, boards };
}

/** The store: storage when it works, else memory. Never throws. */
export function createSavedGamesStore(storage: () => StorageLike | null) {
  return createDeviceStore(storage, parseSavedGames);
}

/** `saved` with `difficulty`'s board replaced (or removed, for null), and `difficulty` as the one shown. */
export function withBoard(saved: SavedGames | null, difficulty: GameDifficulty, board: SavedBoard | null): SavedGames {
  const boards = { ...(saved?.boards ?? {}) };
  if (board) boards[difficulty] = board;
  else delete boards[difficulty];
  return { v: SAVED_BOARD_VERSION, difficulty, boards };
}
