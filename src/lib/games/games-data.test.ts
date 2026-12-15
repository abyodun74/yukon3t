import { beforeEach, describe, expect, it, vi } from "vitest";

// recordPuzzleCleared (src/lib/games/games-data.ts): the row is created idempotently, the id appended by ONE update
// guarded on the id not being there yet (Postgres re-checks that on the locked row, so racing submits append once),
// `before` is exactly `after` minus this puzzle, a no-match (P2025) counts nothing, and any other error is thrown.

const createMany = vi.fn();
const update = vi.fn();
const findUnique = vi.fn();
const findMany = vi.fn();

vi.mock("@/lib/prisma", () => ({
  prisma: { gameProgress: { createMany: (a: unknown) => createMany(a), update: (a: unknown) => update(a), findUnique: (a: unknown) => findUnique(a), findMany: (a: unknown) => findMany(a) } },
}));

const { loadAllClearedPuzzleIds, loadClearedPuzzleIds, recordPuzzleCleared } = await import("@/lib/games/games-data");

beforeEach(() => {
  createMany.mockReset().mockResolvedValue({ count: 0 });
  update.mockReset();
  findUnique.mockReset();
  findMany.mockReset();
});

describe("game progress in the database", () => {
  it("creates the row with skipDuplicates and appends with a guarded update, selecting only the ids", async () => {
    update.mockResolvedValue({ clearedPuzzleIds: ["b01", "b07", "b02"] });
    expect(await recordPuzzleCleared("u1", "sudoku", "b02")).toEqual({
      newlyCleared: true,
      before: ["b01", "b07"],
      after: ["b01", "b07", "b02"],
    });
    expect(createMany).toHaveBeenCalledWith({ data: [{ userId: "u1", gameKey: "sudoku" }], skipDuplicates: true });
    expect(update).toHaveBeenCalledWith({
      where: { userId_gameKey: { userId: "u1", gameKey: "sudoku" }, NOT: { clearedPuzzleIds: { has: "b02" } } },
      data: { clearedPuzzleIds: { push: "b02" } },
      select: { clearedPuzzleIds: true },
    });
  });

  it("counts nothing when the puzzle was already cleared (no match)", async () => {
    update.mockRejectedValue(Object.assign(new Error("Record to update not found."), { code: "P2025" }));
    findUnique.mockResolvedValue({ clearedPuzzleIds: ["b02"] });
    expect(await recordPuzzleCleared("u1", "sudoku", "b02")).toEqual({ newlyCleared: false, before: ["b02"], after: ["b02"] });
  });

  it("throws any other database error", async () => {
    update.mockRejectedValue(Object.assign(new Error("connection reset"), { code: "P1001" }));
    await expect(recordPuzzleCleared("u1", "sudoku", "b02")).rejects.toThrow("connection reset");
  });

  it("reads only the cleared ids, [] before a first clear", async () => {
    findUnique.mockResolvedValue(null);
    expect(await loadClearedPuzzleIds("u1", "sudoku")).toEqual([]);
    expect(findUnique).toHaveBeenCalledWith({
      where: { userId_gameKey: { userId: "u1", gameKey: "sudoku" } },
      select: { clearedPuzzleIds: true },
    });
  });

  it("reads every game's cleared ids in one query, [] for a game never played, unknown games ignored", async () => {
    findMany.mockResolvedValue([
      { gameKey: "memory", clearedPuzzleIds: ["b01", "b02"] },
      { gameKey: "retired-game", clearedPuzzleIds: ["b01"] },
    ]);
    expect(await loadAllClearedPuzzleIds("u1")).toEqual({ sudoku: [], memory: ["b01", "b02"], merge: [], fourInARow: [], chess: [], pool: [], snooker: [], wordTiles: [], soccer: [], racing: [], ticTacToe: [], jigsaw: [], blackjack: [], bowling: [] });
    expect(findMany).toHaveBeenCalledWith({ where: { userId: "u1" }, select: { gameKey: true, clearedPuzzleIds: true } });
  });

  it("records each game's clears in its own row (the same id in another game is another clear)", async () => {
    update.mockResolvedValue({ clearedPuzzleIds: ["b01"] });
    await recordPuzzleCleared("u1", "merge", "b01");
    expect(createMany).toHaveBeenCalledWith({ data: [{ userId: "u1", gameKey: "merge" }], skipDuplicates: true });
    expect(update.mock.calls[0][0].where).toEqual({
      userId_gameKey: { userId: "u1", gameKey: "merge" },
      NOT: { clearedPuzzleIds: { has: "b01" } },
    });
  });
});
