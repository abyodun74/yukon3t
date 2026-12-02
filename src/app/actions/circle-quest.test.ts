import { beforeEach, describe, expect, it, vi } from "vitest";

// startCircleQuest / submitCircleQuestAnswer (actions/circle-quest.ts): members only, three active members, both
// answer limiters before any check, answers normalised and compared on the server, and a guarded advance so two
// correct answers at once move the Circle on once.

const ME = "cme00000000001";
const CIRCLE = "ccircle0000001";

let membership: { circle: { slug: string } } | null;
let progress: { id: string; currentLevel: number; completedAt: Date | null } | null;
let activeMembers: number;
let advancedCount: number;
const rateLimit = vi.fn<(name: string, id: string) => Promise<boolean>>();
const progressCreateMany = vi.fn();
const progressUpdateMany = vi.fn();
const revalidatePath = vi.fn();
const requireVerifiedUser = vi.fn();

vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidatePath(p) }));
vi.mock("@/lib/auth-guards", () => ({ requireVerifiedUser: () => requireVerifiedUser() }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: (name: string, id: string) => rateLimit(name, id) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    circleMembership: {
      findUnique: async () => membership,
      count: async () => activeMembers,
    },
    circleQuestProgress: {
      findUnique: async () => progress,
      createMany: (...a: unknown[]) => progressCreateMany(...a),
      updateMany: async (...a: unknown[]) => {
        progressUpdateMany(...a);
        return { count: advancedCount };
      },
    },
  },
}));

const { startCircleQuest, submitCircleQuestAnswer } = await import("@/app/actions/circle-quest");

beforeEach(() => {
  membership = { circle: { slug: "lighthouse-fans" } };
  progress = { id: "cprogress00001", currentLevel: 1, completedAt: null };
  activeMembers = 3;
  advancedCount = 1;
  rateLimit.mockReset().mockResolvedValue(true);
  progressCreateMany.mockReset();
  progressUpdateMany.mockReset();
  revalidatePath.mockReset();
  requireVerifiedUser.mockReset().mockResolvedValue({ id: ME });
});

describe("startCircleQuest", () => {
  it("starts once for a member of a Circle with three active members", async () => {
    expect(await startCircleQuest(CIRCLE)).toEqual({ error: null });
    expect(progressCreateMany).toHaveBeenCalledWith({
      data: [{ circleId: CIRCLE, questKey: "lighthouse-ledger" }],
      skipDuplicates: true,
    });
    expect(revalidatePath).toHaveBeenCalledWith("/circles/lighthouse-fans");
  });

  it("refuses a non-member, a small Circle and a bad id, writing nothing", async () => {
    expect(await startCircleQuest("not-an-id")).toEqual({ error: "invalid" });
    membership = null;
    expect(await startCircleQuest(CIRCLE)).toEqual({ error: "unavailable" });
    membership = { circle: { slug: "x" } };
    activeMembers = 2;
    expect(await startCircleQuest(CIRCLE)).toEqual({ error: "not_enough_members" });
    expect(progressCreateMany).not.toHaveBeenCalled();
  });

  it("lets a guest's refusal from requireVerifiedUser through untouched", async () => {
    requireVerifiedUser.mockRejectedValue(new Error("Create a free account to do this."));
    await expect(startCircleQuest(CIRCLE)).rejects.toThrow();
    expect(progressCreateMany).not.toHaveBeenCalled();
  });
});

describe("submitCircleQuestAnswer", () => {
  const submit = (answer: string, level = 1) => submitCircleQuestAnswer({ circleId: CIRCLE, level, answer });

  it("accepts the right answer however it is typed, and advances guarded on the level", async () => {
    expect(await submit("  lu-mén ")).toEqual({ error: null, outcome: "solved" });
    expect(progressUpdateMany).toHaveBeenCalledWith({
      where: { id: "cprogress00001", currentLevel: 1, completedAt: null },
      data: { currentLevel: 2 },
    });
    expect(revalidatePath).toHaveBeenCalledWith("/circles/lighthouse-fans");
  });

  it("answers a wrong one as wrong, with nothing written and no hint", async () => {
    expect(await submit("LUMEO")).toEqual({ error: null, outcome: "wrong" });
    expect(progressUpdateMany).not.toHaveBeenCalled();
  });

  it("finishes the quest on the last level", async () => {
    progress = { id: "cprogress00001", currentLevel: 5, completedAt: null };
    expect(await submit("omega", 5)).toEqual({ error: null, outcome: "completed" });
    expect(progressUpdateMany.mock.calls[0][0]).toMatchObject({
      where: { currentLevel: 5, completedAt: null },
      data: { completedAt: expect.any(Date) },
    });
  });

  it("answers stale when another member's correct answer got there first", async () => {
    advancedCount = 0;
    expect(await submit("LUMEN")).toEqual({ error: "stale" });
  });

  it("answers stale for a form showing an earlier level, or a finished quest, without checking the answer", async () => {
    progress = { id: "cprogress00001", currentLevel: 2, completedAt: null };
    expect(await submit("LUMEN", 1)).toEqual({ error: "stale" });
    progress = { id: "cprogress00001", currentLevel: 5, completedAt: new Date() };
    expect(await submit("OMEGA", 5)).toEqual({ error: "stale" });
    expect(rateLimit).not.toHaveBeenCalled();
  });

  it("refuses non-members, unstarted and paused quests before counting an attempt", async () => {
    membership = null;
    expect(await submit("LUMEN")).toEqual({ error: "unavailable" });
    membership = { circle: { slug: "x" } };
    progress = null;
    expect(await submit("LUMEN")).toEqual({ error: "not_started" });
    progress = { id: "cprogress00001", currentLevel: 1, completedAt: null };
    activeMembers = 2;
    expect(await submit("LUMEN")).toEqual({ error: "paused" });
    expect(rateLimit).not.toHaveBeenCalled();
    expect(progressUpdateMany).not.toHaveBeenCalled();
  });

  it("counts every attempt per person per level and per Circle, and stops at either limit", async () => {
    await submit("WRONG");
    expect(rateLimit.mock.calls).toEqual([
      ["circleQuestAttempt", `${ME}:${CIRCLE}:1`],
      ["circleQuestAttemptCircle", CIRCLE],
    ]);
    rateLimit.mockReset().mockResolvedValueOnce(false);
    expect(await submit("LUMEN")).toEqual({ error: "rate_limited" });
    rateLimit.mockReset().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect(await submit("LUMEN")).toEqual({ error: "rate_limited" });
    expect(progressUpdateMany).not.toHaveBeenCalled();
  });

  it("refuses an empty, overlong or malformed answer", async () => {
    expect(await submit("   ")).toEqual({ error: "invalid" });
    expect(await submit("A".repeat(65))).toEqual({ error: "invalid" });
    expect(await submitCircleQuestAnswer({ circleId: CIRCLE, level: 0, answer: "LUMEN" })).toEqual({ error: "invalid" });
  });
});
