import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEAL_MIN_PLAY_MS, DEAL_MS_PER_STEP, dealSeed } from "@/lib/games/deals";
import { issueDealTicket } from "@/lib/games/deal-ticket";
import { computerGhost, driveRun } from "@/lib/games/racing/ai";
import { RACING_MAX_STREAM_CHARS } from "@/lib/games/racing/inputs";
import { trackForLevel } from "@/lib/games/racing/solo";
import { ASSIST_DRIVER } from "@/lib/games/racing/ai";
import { humanRun } from "@/lib/testing/racing-drivers";
import { puzzleIdFor, type GameDifficulty } from "@/lib/games/progress";

// Solo Ghost Racing (actions/games.ts loadRacingDeal / submitRacingGame): verified members only, Zod first, the
// limiters, levels open only from this person's own clears (N = 3), a clear decided by replaying the run's input stream
// through the same simulation and finishing ahead of the deal's computer ghost (driven again on the server), recorded once
// per deal, a locked level refused even with a valid run, every submit needing its deal's own untampered ticket issued at
// least the plausibility floor before (ticks x 16 ms + 3 s: no run is faster than real time), malformed and oversized
// streams refused, and the replay time measured.

const SECRET = "test-auth-secret-for-games-racing-0123456789";
vi.stubEnv("AUTH_SECRET", SECRET);

const ME = "cme00000000001";
const requireVerifiedUser = vi.fn();
const rateLimit = vi.fn<(name: string, id: string) => Promise<boolean>>();
let stored: Record<string, string[] | undefined>;

type Where = { userId_gameKey: { userId: string; gameKey: string } };

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth-guards", () => ({ requireVerifiedUser: () => requireVerifiedUser() }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: (name: string, id: string) => rateLimit(name, id) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    gameProgress: {
      findUnique: async (args: { where: Where }) => {
        const ids = stored[args.where.userId_gameKey.gameKey];
        return ids ? { clearedPuzzleIds: [...ids] } : null;
      },
      createMany: async (args: { data: { gameKey: string }[] }) => {
        const game = args.data[0].gameKey;
        if (!stored[game]) stored[game] = [];
        return { count: 1 };
      },
      update: async (args: { where: Where & { NOT: { clearedPuzzleIds: { has: string } } }; data: { clearedPuzzleIds: { push: string } } }) => {
        const game = args.where.userId_gameKey.gameKey;
        const ids = stored[game];
        if (!ids || ids.includes(args.where.NOT.clearedPuzzleIds.has)) throw Object.assign(new Error("not found"), { code: "P2025" });
        stored[game] = [...ids, args.data.clearedPuzzleIds.push];
        return { clearedPuzzleIds: [...stored[game]!] };
      },
    },
  },
}));

const { loadRacingDeal, submitRacingGame } = await import("@/app/actions/games");

const ticketFor = (dealId: string, opts: { ago?: number; userId?: string; game?: "racing" | "soccer" } = {}) =>
  issueDealTicket(SECRET, { userId: opts.userId ?? ME, game: opts.game ?? "racing", dealId, issuedAt: Date.now() - (opts.ago ?? 60 * 60 * 1000) });

/** A run driven the way a person drives (the board's hold ramp, quick reactions): finishes ahead of the ghosts used here. */
const cleanRuns = new Map<GameDifficulty, ReturnType<typeof humanRun>>();
function clean(level: GameDifficulty) {
  if (!cleanRuns.has(level)) cleanRuns.set(level, humanRun(trackForLevel(level), { reactionTicks: 3 }));
  return cleanRuns.get(level)!;
}

beforeEach(() => {
  stored = {};
  requireVerifiedUser.mockReset().mockResolvedValue({ id: ME });
  rateLimit.mockReset().mockResolvedValue(true);
});

describe("loadRacingDeal", () => {
  it("hands out a Beginner deal with a ticket, and refuses a locked level", async () => {
    const res = await loadRacingDeal({ difficulty: "beginner" });
    expect(res.error).toBeNull();
    if (res.error) return;
    expect(res.deal.id).toBe("b01");
    expect(res.deal.seed).toBe(dealSeed("racing", "b01"));
    expect(res.deal.ticket.length).toBeGreaterThan(20);
    expect((await loadRacingDeal({ difficulty: "expert" })).error).toBe("locked");
    expect(rateLimit).toHaveBeenCalledWith("gameRacingDeal", ME);
  });

  it("refuses a guest or unverified session before anything else", async () => {
    requireVerifiedUser.mockRejectedValue(new Error("unverified"));
    await expect(loadRacingDeal({ difficulty: "beginner" })).rejects.toThrow("unverified");
    expect(rateLimit).not.toHaveBeenCalled();
  });
});

describe("submitRacingGame", () => {
  it("clears a run that finished ahead of the ghost, once, and opens the next level after 3", async () => {
    const run = clean("beginner");
    for (let n = 1; n <= 3; n++) {
      const dealId = puzzleIdFor("beginner", n);
      const res = await submitRacingGame({ dealId, inputs: run.stream, ticket: await ticketFor(dealId) });
      expect(res.error).toBeNull();
      if (res.error) return;
      expect(res.newlyCleared).toBe(true);
      expect(res.unlocked).toBe(n === 3 ? "intermediate" : null);
    }
    const again = await submitRacingGame({ dealId: "b01", inputs: run.stream, ticket: await ticketFor("b01") });
    expect(again.error).toBeNull();
    if (!again.error) expect(again.newlyCleared).toBe(false);
    expect(stored.racing).toEqual(["b01", "b02", "b03"]);
    expect(rateLimit).toHaveBeenCalledWith("gameRacingCheck", ME);
  });

  it("does not clear a run level with or behind the ghost, or one that never finished", async () => {
    const dealId = "b05";
    const slow = humanRun(trackForLevel("beginner"), { reactionTicks: 6, line: { pace: 650, mistakes: [] } });
    expect((await submitRacingGame({ dealId, inputs: slow.stream, ticket: await ticketFor(dealId) })).error).toBe("not_solved");
    // Never finished (straight on, accelerating, for 10 seconds).
    expect((await submitRacingGame({ dealId, inputs: "k600", ticket: await ticketFor(dealId) })).error).toBe("not_solved");
    expect(stored.racing ?? []).toEqual([]);
  });

  it("refuses an assisted run (it never counts), and steering no board makes as a failed check", async () => {
    const dealId = "b04";
    // The computer's own line steering (what an assisted run steers), at any pace: "assisted".
    const assisted = driveRun(trackForLevel("beginner"), { ...ASSIST_DRIVER, pace: 1024 });
    expect((await submitRacingGame({ dealId, inputs: assisted.stream, ticket: await ticketFor(dealId) })).error).toBe("assisted");
    // The computer's ghost (its own line with a wide mistake: not the assist, not the board's hold ramp): check_failed.
    const ghost = computerGhost(trackForLevel("beginner"), "beginner", dealSeed("racing", dealId));
    expect((await submitRacingGame({ dealId, inputs: ghost.stream, ticket: await ticketFor(dealId) })).error).toBe("check_failed");
    expect(stored.racing ?? []).toEqual([]);
  });

  it("refuses a locked level even with a valid run", async () => {
    const run = clean("expert");
    expect((await submitRacingGame({ dealId: "e01", inputs: run.stream, ticket: await ticketFor("e01") })).error).toBe("locked");
  });

  it("needs the deal's own ticket, old enough for the run's ticks (no run is faster than real time)", async () => {
    const run = clean("beginner");
    const floor = DEAL_MIN_PLAY_MS + run.finishTicks! * DEAL_MS_PER_STEP.racing;
    // A run of T ticks lasted at least T / 60 s: the floor allows 16 ms a tick (slack under the real 16.67 ms).
    expect(DEAL_MS_PER_STEP.racing).toBeLessThan(1000 / 60);
    expect(floor).toBeGreaterThan((run.finishTicks! / 60) * 1000 * 0.9);
    expect((await submitRacingGame({ dealId: "b01", inputs: run.stream, ticket: await ticketFor("b01", { ago: floor - 5000 }) })).error).toBe("check_failed");
    expect((await submitRacingGame({ dealId: "b01", inputs: run.stream, ticket: await ticketFor("b02") })).error).toBe("check_failed");
    expect((await submitRacingGame({ dealId: "b01", inputs: run.stream, ticket: await ticketFor("b01", { userId: "cother0000001" }) })).error).toBe("check_failed");
    expect((await submitRacingGame({ dealId: "b01", inputs: run.stream, ticket: await ticketFor("b01", { game: "soccer" }) })).error).toBe("check_failed");
    expect((await submitRacingGame({ dealId: "b01", inputs: run.stream, ticket: "not-a-ticket" })).error).toBe("check_failed");
    expect((await submitRacingGame({ dealId: "b01", inputs: run.stream, ticket: await ticketFor("b01", { ago: floor + 2000 }) })).error).toBeNull();
  });

  it("refuses malformed and oversized streams before any check", async () => {
    const ticket = await ticketFor("b01");
    for (const inputs of ["", "j1", "jj", "j01", "J3", "zz", `j${18001}`, "jk".repeat(RACING_MAX_STREAM_CHARS / 2 + 1)]) {
      expect((await submitRacingGame({ dealId: "b01", inputs, ticket })).error, inputs.slice(0, 20)).toBe("invalid");
    }
    expect((await submitRacingGame({ dealId: "x01", inputs: "j3", ticket })).error).toBe("invalid");
    expect(rateLimit).not.toHaveBeenCalledWith("gameRacingCheck", ME);
  });

  it("stops at the limiter", async () => {
    rateLimit.mockResolvedValue(false);
    expect((await submitRacingGame({ dealId: "b01", inputs: clean("beginner").stream, ticket: await ticketFor("b01") })).error).toBe("rate_limited");
  });

  it("checks the longest real runs well inside the guard (measured)", async () => {
    const started = performance.now();
    const res = await submitRacingGame({ dealId: "b09", inputs: clean("beginner").stream, ticket: await ticketFor("b09") });
    expect(res.error).toBeNull();
    expect(performance.now() - started).toBeLessThan(2000);
  });
});
