import { describe, expect, it } from "vitest";
import {
  CHESS_UNLOCK_AFTER_CLEARED,
  POOL_UNLOCK_AFTER_CLEARED,
  SNOOKER_UNLOCK_AFTER_CLEARED,
  FOUR_UNLOCK_AFTER_CLEARED,
  GAME_DIFFICULTIES,
  MEMORY_UNLOCK_AFTER_CLEARED,
  MERGE_UNLOCK_AFTER_CLEARED,
  UNLOCK_AFTER_CLEARED,
  UNLOCK_AFTER_CLEARED_BY_GAME,
  clearedCounts,
  difficultyLevelNumber,
  difficultyOfPuzzleId,
  isDifficultyUnlocked,
  isPuzzleId,
  lockReason,
  newlyUnlockedDifficulty,
  previousDifficulty,
  progressView,
  puzzleIdFor,
  unlockedDifficulties,
} from "@/lib/games/progress";
import { GAMES, GAME_KEYS, isGameKey } from "@/lib/games/registry";
import { celebrationSeenKey } from "@/lib/level-celebration";

// Unlock rules for the Games hub: Beginner always open, each later level after N (3 for every game today) different
// clears of the level before, replays and unknown ids count nothing, and a clear reports exactly the level it opened.
// The cases below run for every registered game.

describe("puzzle ids", () => {
  it("encode the difficulty in the first letter", () => {
    expect(puzzleIdFor("beginner", 1)).toBe("b01");
    expect(puzzleIdFor("expert", 30)).toBe("e30");
    expect(difficultyOfPuzzleId("i07")).toBe("intermediate");
    for (const bad of ["x01", "b1", "b001", "B01", "", "b0a"]) {
      expect(isPuzzleId(bad)).toBe(false);
      expect(difficultyOfPuzzleId(bad)).toBeNull();
    }
  });
});

describe("unlock rule", () => {
  it("uses 3 clears per level for every game, one constant per game", () => {
    expect(UNLOCK_AFTER_CLEARED).toBe(3);
    expect(MEMORY_UNLOCK_AFTER_CLEARED).toBe(3);
    expect(MERGE_UNLOCK_AFTER_CLEARED).toBe(3);
    expect(FOUR_UNLOCK_AFTER_CLEARED).toBe(3);
    expect(CHESS_UNLOCK_AFTER_CLEARED).toBe(3);
    expect(POOL_UNLOCK_AFTER_CLEARED).toBe(3);
    expect(SNOOKER_UNLOCK_AFTER_CLEARED).toBe(3);
    expect(UNLOCK_AFTER_CLEARED_BY_GAME).toEqual({ sudoku: 3, memory: 3, merge: 3, fourInARow: 3, chess: 3, pool: 3, snooker: 3, wordTiles: 3, soccer: 3, racing: 3, ticTacToe: 3, jigsaw: 3, blackjack: 3, bowling: 3 });
    expect(Object.keys(UNLOCK_AFTER_CLEARED_BY_GAME).sort()).toEqual([...GAME_KEYS].sort());
    expect(GAME_DIFFICULTIES).toEqual(["beginner", "intermediate", "expert"]);
    expect(previousDifficulty("beginner")).toBeNull();
    expect(previousDifficulty("expert")).toBe("intermediate");
    expect(GAME_DIFFICULTIES.map(difficultyLevelNumber)).toEqual([1, 2, 3]);
  });
});

describe.each(GAME_KEYS)("unlock rule for %s", (game) => {
  it("opens Beginner always, Intermediate after 3 Beginner clears, Expert after 3 Intermediate clears", () => {
    expect(unlockedDifficulties(clearedCounts([]), game)).toEqual(["beginner"]);
    expect(unlockedDifficulties(clearedCounts(["b01", "b02"]), game)).toEqual(["beginner"]);
    expect(unlockedDifficulties(clearedCounts(["b01", "b02", "b03"]), game)).toEqual(["beginner", "intermediate"]);
    expect(unlockedDifficulties(clearedCounts(["b01", "b02", "b03", "i01", "i02"]), game)).toEqual(["beginner", "intermediate"]);
    expect(unlockedDifficulties(clearedCounts(["b01", "b02", "b03", "i01", "i02", "i03"]), game)).toEqual(GAME_DIFFICULTIES);
  });

  it("counts each puzzle once and ignores unknown ids", () => {
    expect(clearedCounts(["b01", "b01", "b01"])).toEqual({ beginner: 1, intermediate: 0, expert: 0 });
    expect(clearedCounts(["zz", "b1", "e05"])).toEqual({ beginner: 0, intermediate: 0, expert: 1 });
    // Intermediate clears alone (which the server never allows) still don't open Expert past a locked Intermediate.
    expect(isDifficultyUnlocked("expert", clearedCounts(["i01", "i02", "i03"]), game)).toBe(false);
  });

  it("explains a lock: which level to clear and how many more", () => {
    expect(lockReason("beginner", clearedCounts([]), game)).toBeNull();
    expect(lockReason("intermediate", clearedCounts(["b01"]), game)).toEqual({ clearIn: "beginner", remaining: 2 });
    // Expert behind a locked Intermediate points at Beginner first.
    expect(lockReason("expert", clearedCounts(["b01"]), game)).toEqual({ clearIn: "beginner", remaining: 2 });
    expect(lockReason("expert", clearedCounts(["b01", "b02", "b03", "i09"]), game)).toEqual({
      clearIn: "intermediate",
      remaining: 2,
    });
    expect(lockReason("expert", clearedCounts(["b01", "b02", "b03", "i01", "i02", "i03"]), game)).toBeNull();
  });

  it("reports the level a clear newly opened, and nothing for a replay or an ordinary clear", () => {
    expect(newlyUnlockedDifficulty(["b01", "b02"], ["b01", "b02", "b03"], game)).toBe("intermediate");
    expect(newlyUnlockedDifficulty(["b01", "b02", "b03"], ["b01", "b02", "b03", "b04"], game)).toBeNull();
    expect(
      newlyUnlockedDifficulty(["b01", "b02", "b03", "i01", "i02"], ["b01", "b02", "b03", "i01", "i02", "i03"], game),
    ).toBe("expert");
    expect(newlyUnlockedDifficulty(["b01", "b02", "b03"], ["b01", "b02", "b03"], game)).toBeNull();
    expect(newlyUnlockedDifficulty([], ["b01"], game)).toBeNull();
  });

  it("sends the browser only counts and open levels", () => {
    expect(progressView(["b01", "b02", "b03", "i04"], game)).toEqual({
      cleared: { beginner: 3, intermediate: 1, expert: 0 },
      unlocked: ["beginner", "intermediate"],
    });
  });
});

describe("games registry and celebration key", () => {
  it("registers Phases 1-10: Sudoku, Memory Pairs, Merge, Four in a Row, Chess, Pool, Snooker, Word Tiles, Penalty Shootout, Ghost Racing, Tic-Tac-Toe, Jigsaw, Blackjack and Bowling, each with three solo levels", () => {
    expect(GAME_KEYS).toEqual(["sudoku", "memory", "merge", "fourInARow", "chess", "pool", "snooker", "wordTiles", "soccer", "racing", "ticTacToe", "jigsaw", "blackjack", "bowling"]);
    expect(GAMES.map((g) => g.key)).toEqual(["sudoku", "memory", "merge", "fourInARow", "chess", "pool", "snooker", "wordTiles", "soccer", "racing", "ticTacToe", "jigsaw", "blackjack", "bowling"]);
    for (const g of GAMES) expect(g.difficulties).toEqual(GAME_DIFFICULTIES);
    for (const key of GAME_KEYS) expect(isGameKey(key)).toBe(true);
    expect(isGameKey("chess")).toBe(true);
    expect(isGameKey("kakuro")).toBe(false);
  });

  it("celebrates each newly opened level once per person and game", () => {
    expect(celebrationSeenKey("games", "u1", "memory", { kind: "unlocked", level: 2 })).toBe(
      "yukon3t.levelCelebration:games:u1:memory:level-2",
    );
    expect(celebrationSeenKey("games", "u1", "merge", { kind: "unlocked", level: 2 })).not.toBe(
      celebrationSeenKey("games", "u1", "memory", { kind: "unlocked", level: 2 }),
    );
    expect(celebrationSeenKey("games", "u1", "sudoku", { kind: "unlocked", level: difficultyLevelNumber("intermediate") })).toBe(
      "yukon3t.levelCelebration:games:u1:sudoku:level-2",
    );
    expect(celebrationSeenKey("games", "u1", "sudoku", { kind: "unlocked", level: 3 })).not.toBe(
      celebrationSeenKey("games", "u2", "sudoku", { kind: "unlocked", level: 3 }),
    );
  });
});
