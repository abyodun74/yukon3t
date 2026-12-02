import { describe, expect, it } from "vitest";
import {
  SAVED_BOARD_VERSION,
  clearSavedGamesForUser,
  createSavedGamesStore,
  parseSavedGames,
  savedBoardKey,
  withBoard,
  type SavedBoard,
  type StorageLike,
} from "@/lib/games/sudoku/saved-board";

const givens = Array(81).fill(0).map((_, i) => (i % 2 ? 0 : (i % 9) + 1));
const board: SavedBoard = {
  puzzleId: "b03",
  givens,
  entries: givens.map((g, i) => (g || i !== 1 ? 0 : 4)),
  notes: Array(81).fill(0),
};

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

describe("saved board on this device", () => {
  it("uses a versioned key per game and per person", () => {
    expect(savedBoardKey("sudoku", "u1")).toBe(`yukon3t.games.sudoku.v${SAVED_BOARD_VERSION}:u1`);
    expect(savedBoardKey("sudoku", "u1")).not.toBe(savedBoardKey("sudoku", "u2"));
  });

  it("round-trips a board per difficulty and forgets one on a solve", () => {
    const store = createSavedGamesStore(() => memoryStorage());
    const key = savedBoardKey("sudoku", "u1");
    store.write(key, withBoard(null, "beginner", board));
    expect(store.read(key)).toEqual({ v: 1, difficulty: "beginner", boards: { beginner: board } });
    store.write(key, withBoard(store.read(key), "beginner", null));
    expect(store.read(key)).toEqual({ v: 1, difficulty: "beginner", boards: {} });
  });

  it("ignores anything malformed, from another version, or under the wrong level", () => {
    expect(parseSavedGames(null)).toBeNull();
    expect(parseSavedGames("{not json")).toBeNull();
    expect(parseSavedGames(JSON.stringify({ v: 2, difficulty: "beginner", boards: {} }))).toBeNull();
    expect(parseSavedGames(JSON.stringify({ v: 1, difficulty: "master", boards: {} }))).toBeNull();
    const wrongLevel = parseSavedGames(JSON.stringify({ v: 1, difficulty: "expert", boards: { expert: board } }));
    expect(wrongLevel?.boards).toEqual({});
    const badDigits = { ...board, entries: [...board.entries.slice(0, 80), 12] };
    expect(parseSavedGames(JSON.stringify({ v: 1, difficulty: "beginner", boards: { beginner: badDigits } }))?.boards).toEqual({});
    // A digit typed over a given is a tampered board.
    const overGiven = { ...board, entries: board.entries.map((e, i) => (i === 0 ? 3 : e)) };
    expect(parseSavedGames(JSON.stringify({ v: 1, difficulty: "beginner", boards: { beginner: overGiven } }))?.boards).toEqual({});
    expect(parseSavedGames(JSON.stringify({ v: 1, difficulty: "beginner", boards: { beginner: { ...board, puzzleId: "../x" } } }))?.boards).toEqual({});
  });

  it("falls back to memory when storage throws or is missing, and never throws itself", () => {
    const throwing: StorageLike = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    for (const storage of [() => throwing, () => null, () => {
      throw new Error("SecurityError");
    }]) {
      const store = createSavedGamesStore(storage);
      const key = savedBoardKey("sudoku", "u9");
      expect(store.read(key)).toBeNull();
      expect(() => store.write(key, withBoard(null, "beginner", board))).not.toThrow();
      expect(store.read(key)?.boards.beginner).toEqual(board);
    }
  });
});

describe("sign-out", () => {
  it("removes only that person's saved games, and never throws", () => {
    const storage = memoryStorage();
    const store = createSavedGamesStore(() => storage);
    store.write(savedBoardKey("sudoku", "u1"), withBoard(null, "beginner", board));
    store.write(savedBoardKey("sudoku", "u2"), withBoard(null, "beginner", board));
    clearSavedGamesForUser("u1", () => storage);
    expect(storage.data.has(savedBoardKey("sudoku", "u1"))).toBe(false);
    expect(storage.data.has(savedBoardKey("sudoku", "u2"))).toBe(true);
    expect(() => clearSavedGamesForUser("u1", () => null)).not.toThrow();
    expect(() =>
      clearSavedGamesForUser("u1", () => {
        throw new Error("SecurityError");
      }),
    ).not.toThrow();
  });
});
