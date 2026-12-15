import { describe, expect, it } from "vitest";
import { SAVED_GAME_KEY_VERSION, clearSavedGamesForUser, createDeviceStore, savedGameKey, type StorageLike } from "@/lib/games/device-save";
import { createMemorySaveStore, parseSavedMemoryGames, withMemoryGame } from "@/lib/games/memory/saved";
import { createMergeSaveStore, parseSavedMergeGames, restoreMergeGame, withMergeGame } from "@/lib/games/merge/saved";
import { memoryDeck } from "@/lib/games/memory/rules";
import { MERGE_DIRECTIONS, applyMove, formatMoves, newMergeBoard, type MergeDirection } from "@/lib/games/merge/rules";
import { DEAL_TICKET_DEVICE_MARGIN_MS, DEAL_TICKET_MAX_AGE_MS, DEAL_TICKET_MAX_LENGTH, dealSeed } from "@/lib/games/deals";
import { GAME_KEYS } from "@/lib/games/registry";

// Unfinished games kept on this device: a versioned key per game and person, a store that never throws, Memory's
// flips and Merge's moves kept only when they replay legally from the deal (so tampering is dropped), and sign-out
// clearing every game's saves for that person only. Each save carries its deal's ticket (opaque here) and when this
// device received it; a save whose ticket could no longer check it is dropped.

const T = { ticket: "opaque-ticket", receivedAt: Date.now() - 60_000 };

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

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

describe("device store", () => {
  it("uses a versioned key per game and person", () => {
    expect(savedGameKey("memory", "u1")).toBe(`yukon3t.games.memory.v${SAVED_GAME_KEY_VERSION}:u1`);
    expect(savedGameKey("merge", "u1")).not.toBe(savedGameKey("memory", "u1"));
    expect(savedGameKey("merge", "u1")).not.toBe(savedGameKey("merge", "u2"));
  });

  it("falls back to memory when storage throws or is missing, and never throws", () => {
    for (const storage of [() => throwing, () => null, () => {
      throw new Error("SecurityError");
    }]) {
      const store = createDeviceStore(storage, (raw) => (raw ? (JSON.parse(raw) as { a: number }) : null));
      expect(store.read("k")).toBeNull();
      expect(() => store.write("k", { a: 1 })).not.toThrow();
      expect(store.read("k")).toEqual({ a: 1 });
    }
  });

  it("clears every registered game for that person on sign-out, and nobody else's", () => {
    const storage = memoryStorage();
    for (const game of GAME_KEYS) {
      storage.setItem(savedGameKey(game, "u1"), "{}");
      storage.setItem(savedGameKey(game, "u2"), "{}");
    }
    clearSavedGamesForUser("u1", () => storage);
    for (const game of GAME_KEYS) {
      expect(storage.data.has(savedGameKey(game, "u1"))).toBe(false);
      expect(storage.data.has(savedGameKey(game, "u2"))).toBe(true);
    }
    expect(GAME_KEYS).toEqual(["sudoku", "memory", "merge", "fourInARow", "chess", "pool", "snooker", "wordTiles", "soccer", "racing", "ticTacToe", "jigsaw", "blackjack", "bowling"]);
    expect(() => clearSavedGamesForUser("u1", () => throwing)).not.toThrow();
  });
});

describe("Memory Pairs saves", () => {
  const deck = memoryDeck("beginner", dealSeed("memory", "b04"));
  const first = 0;
  const pair = deck.indexOf(deck[0], 1);

  it("round-trips a game in progress per level and forgets it on a clear", () => {
    const store = createMemorySaveStore(() => memoryStorage());
    const key = savedGameKey("memory", "u1");
    store.write(key, withMemoryGame(null, "beginner", { ...T, dealId: "b04", flips: [first, pair] }));
    expect(store.read(key)).toEqual({ v: 1, difficulty: "beginner", levels: { beginner: { ...T, dealId: "b04", flips: [first, pair] } } });
    store.write(key, withMemoryGame(store.read(key), "beginner", null));
    expect(store.read(key)?.levels).toEqual({});
  });

  it("drops anything malformed, tampered with, finished or under the wrong level", () => {
    const save = (levels: unknown, difficulty = "beginner") => JSON.stringify({ v: 1, difficulty, levels });
    expect(parseSavedMemoryGames(null)).toBeNull();
    expect(parseSavedMemoryGames("{nope")).toBeNull();
    expect(parseSavedMemoryGames(JSON.stringify({ v: 2, difficulty: "beginner", levels: {} }))).toBeNull();
    expect(parseSavedMemoryGames(save({}, "master"))).toBeNull();
    expect(parseSavedMemoryGames(save({ beginner: { ...T, dealId: "i04", flips: [] } }))?.levels).toEqual({});
    expect(parseSavedMemoryGames(save({ beginner: { ...T, dealId: "b04", flips: [0, 0] } }))?.levels).toEqual({});
    expect(parseSavedMemoryGames(save({ beginner: { ...T, dealId: "b04", flips: [99] } }))?.levels).toEqual({});
    expect(parseSavedMemoryGames(save({ beginner: { ...T, dealId: "b04", flips: "0,1" } }))?.levels).toEqual({});
    // A finished game whose check never got through is kept (the board checks it again when it is restored); one flip
    // past the end isn't legal and is dropped.
    const all: number[] = [];
    const seen = new Map<string, number>();
    deck.forEach((icon, i) => (seen.has(icon) ? all.push(seen.get(icon)!, i) : seen.set(icon, i)));
    expect(parseSavedMemoryGames(save({ beginner: { ...T, dealId: "b04", flips: all } }))?.levels.beginner?.flips).toEqual(all);
    expect(parseSavedMemoryGames(save({ beginner: { ...T, dealId: "b04", flips: [...all, 0] } }))?.levels).toEqual({});
    expect(parseSavedMemoryGames(save({ beginner: { ...T, dealId: "b04", flips: all.slice(0, -1) } }))?.levels.beginner?.flips).toHaveLength(
      all.length - 1,
    );
  });
});

describe("Merge saves", () => {
  function moves(count: number): MergeDirection[] {
    let board = newMergeBoard("intermediate", dealSeed("merge", "i03"));
    const out: MergeDirection[] = [];
    for (let k = 0; out.length < count && k < 1000; k++) {
      const d = MERGE_DIRECTIONS[k % 4];
      const next = applyMove(board, d);
      if (!next) continue;
      board = next.board;
      out.push(d);
    }
    return out;
  }

  it("round-trips a game in progress and rebuilds its board by replay", () => {
    const store = createMergeSaveStore(() => memoryStorage());
    const key = savedGameKey("merge", "u1");
    const list = formatMoves(moves(40));
    store.write(key, withMergeGame(null, "intermediate", { ...T, dealId: "i03", moves: list }));
    expect(store.read(key)?.levels.intermediate).toEqual({ ...T, dealId: "i03", moves: list });
    const restored = restoreMergeGame({ ...T, dealId: "i03", moves: list }, "intermediate");
    expect(restored?.board.cells.filter((v) => v > 0).length).toBeGreaterThan(0);
  });

  it("drops anything that doesn't replay: unknown letters, illegal moves, another level's deal", () => {
    const save = (levels: unknown) => JSON.stringify({ v: 1, difficulty: "intermediate", levels });
    expect(parseSavedMergeGames(save({ intermediate: { ...T, dealId: "i03", moves: "LRUDQ" } }))?.levels).toEqual({});
    expect(parseSavedMergeGames(save({ intermediate: { ...T, dealId: "b03", moves: "" } }))?.levels).toEqual({});
    expect(parseSavedMergeGames(save({ intermediate: { ...T, dealId: "i03", moves: 5 } }))?.levels).toEqual({});
    // A move the board would have refused (the same direction until nothing moves) can't be in a save.
    const board = newMergeBoard("intermediate", dealSeed("merge", "i03"));
    let b = board;
    let list = "";
    for (;;) {
      const next = applyMove(b, "left");
      list += "L";
      if (!next) break;
      b = next.board;
    }
    expect(parseSavedMergeGames(save({ intermediate: { ...T, dealId: "i03", moves: list } }))?.levels).toEqual({});
    expect(parseSavedMergeGames(save({ intermediate: { ...T, dealId: "i03", moves: list.slice(0, -1) } }))?.levels.intermediate).toBeDefined();
  });
});

describe("tickets in saves", () => {
  const save = (game: Record<string, unknown>) => JSON.stringify({ v: 1, difficulty: "beginner", levels: { beginner: game } });
  const memoryGame = (extra: Record<string, unknown>) => ({ dealId: "b04", flips: [], ...extra });
  const mergeGame = (extra: Record<string, unknown>) => ({ dealId: "b04", moves: "", ...extra });

  it("keeps a usable ticket and its receipt time", () => {
    expect(parseSavedMemoryGames(save(memoryGame(T)))?.levels.beginner).toEqual({ ...T, dealId: "b04", flips: [] });
    expect(parseSavedMergeGames(save(mergeGame(T)))?.levels.beginner).toEqual({ ...T, dealId: "b04", moves: "" });
  });

  it("drops a save with no ticket, a malformed one, or one too old (or from the future) to be checked", () => {
    const now = Date.now();
    for (const extra of [
      {},
      { ticket: "", receivedAt: now },
      { ticket: 5, receivedAt: now },
      { ticket: "x".repeat(DEAL_TICKET_MAX_LENGTH + 1), receivedAt: now },
      { ticket: "t", receivedAt: "yesterday" },
      { ticket: "t", receivedAt: Number.NaN },
      { ticket: "t", receivedAt: now - (DEAL_TICKET_MAX_AGE_MS - DEAL_TICKET_DEVICE_MARGIN_MS) - 1000 },
      { ticket: "t", receivedAt: now + 10 * 60_000 },
    ]) {
      expect(parseSavedMemoryGames(save(memoryGame(extra)))?.levels, JSON.stringify(extra).slice(0, 60)).toEqual({});
      expect(parseSavedMergeGames(save(mergeGame(extra)))?.levels, JSON.stringify(extra).slice(0, 60)).toEqual({});
    }
  });
});
