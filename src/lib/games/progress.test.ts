import { describe, expect, it } from "vitest";
import {
  GAME_DIFFICULTIES,
  UNLOCK_AFTER_CLEARED,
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

// Unlock rules for the Games hub: Beginner always open, each later level after 3 different clears of the level before,
// replays and unknown ids count nothing, and a clear reports exactly the level it opened.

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
  it("uses 3 clears per level", () => {
    expect(UNLOCK_AFTER_CLEARED).toBe(3);
    expect(GAME_DIFFICULTIES).toEqual(["beginner", "intermediate", "expert"]);
    expect(previousDifficulty("beginner")).toBeNull();
    expect(previousDifficulty("expert")).toBe("intermediate");
    expect(GAME_DIFFICULTIES.map(difficultyLevelNumber)).toEqual([1, 2, 3]);
  });

  it("opens Beginner always, Intermediate after 3 Beginner clears, Expert after 3 Intermediate clears", () => {
    expect(unlockedDifficulties(clearedCounts([]))).toEqual(["beginner"]);
    expect(unlockedDifficulties(clearedCounts(["b01", "b02"]))).toEqual(["beginner"]);
    expect(unlockedDifficulties(clearedCounts(["b01", "b02", "b03"]))).toEqual(["beginner", "intermediate"]);
    expect(unlockedDifficulties(clearedCounts(["b01", "b02", "b03", "i01", "i02"]))).toEqual(["beginner", "intermediate"]);
    expect(unlockedDifficulties(clearedCounts(["b01", "b02", "b03", "i01", "i02", "i03"]))).toEqual(GAME_DIFFICULTIES);
  });

  it("counts each puzzle once and ignores unknown ids", () => {
    expect(clearedCounts(["b01", "b01", "b01"])).toEqual({ beginner: 1, intermediate: 0, expert: 0 });
    expect(clearedCounts(["zz", "b1", "e05"])).toEqual({ beginner: 0, intermediate: 0, expert: 1 });
    // Intermediate clears alone (which the server never allows) still don't open Expert past a locked Intermediate.
    expect(isDifficultyUnlocked("expert", clearedCounts(["i01", "i02", "i03"]))).toBe(false);
  });

  it("explains a lock: which level to clear and how many more", () => {
    expect(lockReason("beginner", clearedCounts([]))).toBeNull();
    expect(lockReason("intermediate", clearedCounts(["b01"]))).toEqual({ clearIn: "beginner", remaining: 2 });
    // Expert behind a locked Intermediate points at Beginner first.
    expect(lockReason("expert", clearedCounts(["b01"]))).toEqual({ clearIn: "beginner", remaining: 2 });
    expect(lockReason("expert", clearedCounts(["b01", "b02", "b03", "i09"]))).toEqual({
      clearIn: "intermediate",
      remaining: 2,
    });
    expect(lockReason("expert", clearedCounts(["b01", "b02", "b03", "i01", "i02", "i03"]))).toBeNull();
  });

  it("reports the level a clear newly opened, and nothing for a replay or an ordinary clear", () => {
    expect(newlyUnlockedDifficulty(["b01", "b02"], ["b01", "b02", "b03"])).toBe("intermediate");
    expect(newlyUnlockedDifficulty(["b01", "b02", "b03"], ["b01", "b02", "b03", "b04"])).toBeNull();
    expect(newlyUnlockedDifficulty(["b01", "b02", "b03", "i01", "i02"], ["b01", "b02", "b03", "i01", "i02", "i03"])).toBe(
      "expert",
    );
    expect(newlyUnlockedDifficulty(["b01", "b02", "b03"], ["b01", "b02", "b03"])).toBeNull();
    expect(newlyUnlockedDifficulty([], ["b01"])).toBeNull();
  });

  it("sends the browser only counts and open levels", () => {
    expect(progressView(["b01", "b02", "b03", "i04"])).toEqual({
      cleared: { beginner: 3, intermediate: 1, expert: 0 },
      unlocked: ["beginner", "intermediate"],
    });
  });
});

describe("games registry and celebration key", () => {
  it("registers Phase 1 only: solo Sudoku", () => {
    expect(GAME_KEYS).toEqual(["sudoku"]);
    expect(GAMES.map((g) => g.key)).toEqual(["sudoku"]);
    expect(GAMES[0].difficulties).toEqual(GAME_DIFFICULTIES);
    expect(isGameKey("sudoku")).toBe(true);
    expect(isGameKey("chess")).toBe(false);
  });

  it("celebrates each newly opened level once per person and game", () => {
    expect(celebrationSeenKey("games", "u1", "sudoku", { kind: "unlocked", level: difficultyLevelNumber("intermediate") })).toBe(
      "yukon3t.levelCelebration:games:u1:sudoku:level-2",
    );
    expect(celebrationSeenKey("games", "u1", "sudoku", { kind: "unlocked", level: 3 })).not.toBe(
      celebrationSeenKey("games", "u2", "sudoku", { kind: "unlocked", level: 3 }),
    );
  });
});
