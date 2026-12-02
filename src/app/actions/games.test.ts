import { beforeEach, describe, expect, it, vi } from "vitest";
import { SUDOKU_BANK } from "@/lib/games/sudoku/bank";

// loadSudokuPuzzle / submitSudokuSolution (actions/games.ts): verified members only, Zod first, limiters, levels open
// only from the person's own clears, completion decided on the server against the stored solution, a clear recorded
// once (a replay or a second submit never counts twice), and the answer names only a level that newly opened. Never
// a solution or a User row in what the browser gets.

const ME = "cme00000000001";
const requireVerifiedUser = vi.fn();
const rateLimit = vi.fn<(name: string, id: string) => Promise<boolean>>();
const revalidatePath = vi.fn();
let stored: string[] | null;
const createMany = vi.fn();
const update = vi.fn();

vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidatePath(p) }));
vi.mock("@/lib/auth-guards", () => ({ requireVerifiedUser: () => requireVerifiedUser() }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: (name: string, id: string) => rateLimit(name, id) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    gameProgress: {
      findUnique: async () => (stored ? { clearedPuzzleIds: [...stored] } : null),
      createMany: async (args: { data: { userId: string; gameKey: string }[] }) => {
        createMany(args);
        if (!stored) stored = [];
        return { count: 1 };
      },
      // Mirrors Postgres: the guarded update matches only while the id isn't there yet (P2025 otherwise).
      update: async (args: { where: { NOT: { clearedPuzzleIds: { has: string } } }; data: { clearedPuzzleIds: { push: string } } }) => {
        update(args);
        const id = args.where.NOT.clearedPuzzleIds.has;
        if (!stored || stored.includes(id)) throw Object.assign(new Error("Record to update not found."), { code: "P2025" });
        stored = [...stored, args.data.clearedPuzzleIds.push];
        return { clearedPuzzleIds: [...stored] };
      },
    },
  },
}));

const { loadSudokuPuzzle, submitSudokuSolution } = await import("@/app/actions/games");

const entry = (id: string) => SUDOKU_BANK.find((e) => e.id === id)!;

beforeEach(() => {
  stored = null;
  requireVerifiedUser.mockReset().mockResolvedValue({ id: ME });
  rateLimit.mockReset().mockResolvedValue(true);
  revalidatePath.mockReset();
  createMany.mockReset();
  update.mockReset();
});

describe("loadSudokuPuzzle", () => {
  it("hands out the first uncleared Beginner puzzle: id, level and givens only", async () => {
    const res = await loadSudokuPuzzle({ difficulty: "beginner" });
    expect(res.error).toBeNull();
    if (res.error) return;
    expect(Object.keys(res.puzzle).sort()).toEqual(["difficulty", "givens", "id"]);
    expect(res.puzzle.id).toBe("b01");
    expect(res.puzzle.givens.join("")).toBe(entry("b01").givens);
    expect(JSON.stringify(res)).not.toContain(entry("b01").solution);
    expect(res.cleared).toBe(false);
    expect(res.progress).toEqual({ cleared: { beginner: 0, intermediate: 0, expert: 0 }, unlocked: ["beginner"] });
    expect(rateLimit).toHaveBeenCalledWith("gamePuzzle", ME);
  });

  it("skips cleared puzzles, goes on after the current one, and wraps to a replay once all are cleared", async () => {
    stored = ["b01", "b02"];
    expect(await loadSudokuPuzzle({ difficulty: "beginner" })).toMatchObject({ puzzle: { id: "b03" } });
    expect(await loadSudokuPuzzle({ difficulty: "beginner", afterId: "b05" })).toMatchObject({ puzzle: { id: "b06" } });
    stored = SUDOKU_BANK.filter((e) => e.difficulty === "beginner").map((e) => e.id);
    expect(await loadSudokuPuzzle({ difficulty: "beginner", afterId: "b30" })).toMatchObject({
      puzzle: { id: "b01" },
      cleared: true,
    });
  });

  it("refuses a locked level, bad input and an exhausted limiter", async () => {
    expect(await loadSudokuPuzzle({ difficulty: "intermediate" })).toEqual({ error: "locked" });
    stored = ["b01", "b02", "b03"];
    expect(await loadSudokuPuzzle({ difficulty: "intermediate" })).toMatchObject({ error: null, puzzle: { id: "i01" } });
    expect(await loadSudokuPuzzle({ difficulty: "expert" })).toEqual({ error: "locked" });
    expect(await loadSudokuPuzzle({ difficulty: "master" as never })).toEqual({ error: "invalid" });
    expect(await loadSudokuPuzzle({ difficulty: "beginner", afterId: "../x" })).toEqual({ error: "invalid" });
    rateLimit.mockResolvedValue(false);
    expect(await loadSudokuPuzzle({ difficulty: "beginner" })).toEqual({ error: "rate_limited" });
  });

  it("lets requireVerifiedUser's refusal (guest, unverified) through untouched", async () => {
    requireVerifiedUser.mockRejectedValue(new Error("Verify your account to use this feature."));
    await expect(loadSudokuPuzzle({ difficulty: "beginner" })).rejects.toThrow();
    expect(rateLimit).not.toHaveBeenCalled();
  });
});

describe("submitSudokuSolution", () => {
  const submit = (id: string, grid = entry(id).solution) => submitSudokuSolution({ puzzleId: id, grid });

  it("records a correct board once and answers whether a level newly opened", async () => {
    expect(await submit("b01")).toEqual({
      error: null,
      newlyCleared: true,
      unlocked: null,
      progress: { cleared: { beginner: 1, intermediate: 0, expert: 0 }, unlocked: ["beginner"] },
    });
    expect(revalidatePath).toHaveBeenCalledWith("/games");
    await submit("b02");
    const third = await submit("b03");
    expect(third).toMatchObject({ error: null, newlyCleared: true, unlocked: "intermediate" });
    expect(stored).toEqual(["b01", "b02", "b03"]);
    expect(rateLimit).toHaveBeenCalledWith("gameSolveCheck", ME);
  });

  it("never counts a replay or a repeated submit twice, and never re-announces an unlock", async () => {
    stored = ["b01", "b02"];
    expect(await submit("b03")).toMatchObject({ newlyCleared: true, unlocked: "intermediate" });
    revalidatePath.mockReset();
    expect(await submit("b03")).toEqual({
      error: null,
      newlyCleared: false,
      unlocked: null,
      progress: { cleared: { beginner: 3, intermediate: 0, expert: 0 }, unlocked: ["beginner", "intermediate"] },
    });
    expect(stored).toEqual(["b01", "b02", "b03"]);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("opens Expert after the third Intermediate clear", async () => {
    stored = ["b01", "b02", "b03", "i01", "i02"];
    expect(await submit("i03")).toMatchObject({ newlyCleared: true, unlocked: "expert" });
    expect(await submit("e01")).toMatchObject({ newlyCleared: true, unlocked: null });
  });

  it("refuses a board that isn't the stored solution, writing nothing", async () => {
    const solution = entry("b01").solution;
    // Swap two digits: a full board, but not the solution.
    const wrong = solution[1] + solution[0] + solution.slice(2);
    expect(await submit("b01", wrong)).toEqual({ error: "not_solved" });
    expect(createMany).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    // Another puzzle's solution doesn't count either.
    expect(await submit("b01", entry("b02").solution)).toEqual({ error: "not_solved" });
  });

  it("refuses a locked level's puzzle even with its real solution", async () => {
    expect(await submit("i01")).toEqual({ error: "locked" });
    expect(await submit("e01")).toEqual({ error: "locked" });
    expect(stored).toBeNull();
  });

  it("refuses malformed input before the limiter, and the limiter before any check", async () => {
    for (const bad of [
      { puzzleId: "b01", grid: "0".repeat(81) },
      { puzzleId: "b01", grid: "1".repeat(80) },
      { puzzleId: "b99", grid: entry("b01").solution },
      { puzzleId: "x01", grid: entry("b01").solution },
      { puzzleId: "b01", grid: `${entry("b01").solution.slice(0, 80)}a` },
    ]) {
      expect(await submitSudokuSolution(bad)).toEqual({ error: "invalid" });
    }
    expect(rateLimit).not.toHaveBeenCalled();
    rateLimit.mockResolvedValue(false);
    expect(await submit("b01")).toEqual({ error: "rate_limited" });
    expect(update).not.toHaveBeenCalled();
  });

  it("lets requireVerifiedUser's refusal through before anything else", async () => {
    requireVerifiedUser.mockRejectedValue(new Error("Create a free account to do this."));
    await expect(submit("b01")).rejects.toThrow();
    expect(rateLimit).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
});
