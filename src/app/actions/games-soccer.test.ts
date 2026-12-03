import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEAL_MIN_PLAY_MS, DEAL_MS_PER_STEP, dealSeed } from "@/lib/games/deals";
import { issueDealTicket } from "@/lib/games/deal-ticket";
import { chooseBotDive, chooseBotKick } from "@/lib/games/soccer/bot";
import { formatDive, formatKick } from "@/lib/games/soccer/shootout";
import { newSoccerSolo, playerHistory, playerRole, soccerSoloOutcome, soloChoice, SOCCER_SOLO_MAX_PLAYER_CHOICES, type SoccerSolo } from "@/lib/games/soccer/solo";
import { puzzleIdFor, type GameDifficulty } from "@/lib/games/progress";

// Solo Penalty Shootout (actions/games.ts loadSoccerDeal / submitSoccerGame): verified members only, Zod first, the
// limiters, levels open only from this person's own clears (N = 3), a clear decided by replaying the player's choices
// through the same deterministic resolver against the same deterministic computer (the player taking the shootout),
// recorded once per deal, a locked level refused even with a valid game, every submit needing its deal's own untampered
// ticket issued at least the plausibility floor before (choices x 1.5 s), malformed input refused, and the replay time
// measured (the "~2 s worst case" guard).

const SECRET = "test-auth-secret-for-games-soccer-0123456789";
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

const { loadSoccerDeal, submitSoccerGame } = await import("@/app/actions/games");

const ticketFor = (dealId: string, opts: { ago?: number; userId?: string; game?: "soccer" | "pool" } = {}) =>
  issueDealTicket(SECRET, { userId: opts.userId ?? ME, game: opts.game ?? "soccer", dealId, issuedAt: Date.now() - (opts.ago ?? 60 * 60 * 1000) });

/** A live shootout whose player is the Expert computer from the other side (its own seed), as a board would play it. */
function play(level: GameDifficulty, dealId: string): SoccerSolo {
  const solo = newSoccerSolo(level, dealSeed("soccer", dealId));
  const seed = dealSeed("soccer", dealId) ^ 0x5a5a;
  while (playerRole(solo)) {
    const n = solo.state.kicks.length;
    const own = playerHistory(solo);
    // The "player" reads the computer's own past choices the way the Expert computer reads a player's.
    const theirKicks = solo.state.kicks.filter((k) => k.kicker === 1).map((k) => k.kick);
    const theirDives = solo.state.kicks.filter((k) => k.kicker === 0).map((k) => k.dive);
    const token =
      playerRole(solo) === "kick"
        ? formatKick(chooseBotKick("expert", seed, n, { kicks: theirKicks, dives: theirDives }))
        : formatDive(chooseBotDive("expert", seed, n, { kicks: theirKicks, dives: own.dives }));
    expect(soloChoice(solo, token)).toBe(true);
  }
  return solo;
}

function clearOf(level: GameDifficulty, from = 1): { dealId: string; choices: string } {
  for (let n = from; n <= 99; n++) {
    const dealId = puzzleIdFor(level, n);
    const solo = play(level, dealId);
    if (soccerSoloOutcome(solo) === "cleared") return { dealId, choices: solo.tokens.join(" ") };
  }
  throw new Error(`no clear found at ${level}`);
}

function notClearOf(level: GameDifficulty): { dealId: string; choices: string } {
  for (let n = 1; n <= 99; n++) {
    const dealId = puzzleIdFor(level, n);
    const solo = play(level, dealId);
    if (soccerSoloOutcome(solo) !== "cleared") return { dealId, choices: solo.tokens.join(" ") };
  }
  throw new Error("every deal cleared");
}

beforeEach(() => {
  stored = {};
  requireVerifiedUser.mockReset().mockResolvedValue({ id: ME });
  rateLimit.mockReset().mockResolvedValue(true);
});

describe("solo Penalty Shootout", () => {
  it("deals Beginner with a ticket and keeps the later levels locked", async () => {
    const res = await loadSoccerDeal({ difficulty: "beginner" });
    expect(res).toMatchObject({ error: null, deal: { id: "b01", difficulty: "beginner", seed: dealSeed("soccer", "b01") } });
    expect(await loadSoccerDeal({ difficulty: "expert" })).toEqual({ error: "locked" });
    expect(await loadSoccerDeal({ difficulty: "pro" as never })).toEqual({ error: "invalid" });
    expect(rateLimit).toHaveBeenCalledWith("gameSoccerDeal", ME);
  });

  it("accepts a real clear once and opens Intermediate after three", async () => {
    let from = 1;
    for (let i = 0; i < 3; i++) {
      const { dealId, choices } = clearOf("beginner", from);
      from = Number(dealId.slice(1)) + 1;
      const res = await submitSoccerGame({ dealId, choices, ticket: await ticketFor(dealId) });
      expect(res).toMatchObject({ error: null, newlyCleared: true, unlocked: i === 2 ? "intermediate" : null });
      expect(await submitSoccerGame({ dealId, choices, ticket: await ticketFor(dealId) })).toMatchObject({ error: null, newlyCleared: false });
    }
    expect(stored.soccer).toHaveLength(3);
    expect(rateLimit).toHaveBeenCalledWith("gameSoccerCheck", ME);
    expect((await loadSoccerDeal({ difficulty: "intermediate" })).error).toBeNull();
  });

  it("refuses a shootout the player didn't take, or one cut short or tampered with", async () => {
    const { dealId, choices } = notClearOf("beginner");
    const ticket = await ticketFor(dealId);
    expect(await submitSoccerGame({ dealId, choices, ticket })).toEqual({ error: "not_solved" });
    const real = clearOf("beginner");
    const t2 = await ticketFor(real.dealId);
    expect(await submitSoccerGame({ dealId: real.dealId, choices: real.choices.split(" ").slice(0, -1).join(" "), ticket: t2 })).toEqual({ error: "not_solved" });
    // The same choices against another deal (another seed) don't make the same shootout.
    const other = puzzleIdFor("beginner", Number(real.dealId.slice(1)) === 99 ? 1 : Number(real.dealId.slice(1)) + 1);
    const res = await submitSoccerGame({ dealId: other, choices: real.choices, ticket: await ticketFor(other) });
    expect(["not_solved", null]).toContain(res.error);
  });

  it("refuses a locked level even with a valid game", async () => {
    const { dealId, choices } = clearOf("intermediate");
    expect(await submitSoccerGame({ dealId, choices, ticket: await ticketFor(dealId) })).toEqual({ error: "locked" });
  });

  it("needs this person's own untampered ticket for this deal, old enough for the choices", async () => {
    const { dealId, choices } = clearOf("beginner");
    const steps = choices.split(" ").length;
    const floor = DEAL_MIN_PLAY_MS + steps * DEAL_MS_PER_STEP.soccer;
    expect(DEAL_MS_PER_STEP.soccer).toBe(1500);
    const cases = [
      await ticketFor(dealId, { ago: floor - 5000 }),
      await ticketFor(dealId, { userId: "someone-else" }),
      await ticketFor(dealId, { game: "pool" }),
      await ticketFor("b99" === dealId ? "b98" : "b99"),
      await ticketFor(dealId, { ago: 8 * 24 * 60 * 60 * 1000 }),
      await ticketFor(dealId, { ago: -60_000 }),
      "not-a-ticket",
    ];
    for (const ticket of cases) expect(await submitSoccerGame({ dealId, choices, ticket })).toEqual({ error: "check_failed" });
    expect(stored.soccer ?? []).toEqual([]);
    expect(await submitSoccerGame({ dealId, choices, ticket: await ticketFor(dealId, { ago: floor + 2000 }) })).toMatchObject({ error: null });
  });

  it("refuses malformed input before anything else", async () => {
    const ticket = await ticketFor("b01");
    for (const bad of [
      { dealId: "b01", choices: "", ticket },
      { dealId: "b01", choices: "K727d", ticket },
      { dealId: "b01", choices: "K527d  D21", ticket },
      { dealId: "b01", choices: "K527d,D21", ticket },
      { dealId: "b01", choices: Array.from({ length: SOCCER_SOLO_MAX_PLAYER_CHOICES + 1 }, () => "K327d").join(" "), ticket },
      { dealId: "x01", choices: "K327d", ticket },
      { dealId: "b00", choices: "K327d", ticket },
      { dealId: "b01", choices: "K327d", ticket: "" },
      { dealId: "b01", choices: 7 as unknown as string, ticket },
    ]) {
      expect(await submitSoccerGame(bad)).toEqual({ error: "invalid" });
    }
    expect(rateLimit).not.toHaveBeenCalled();
  });

  it("answers rate_limited when a limiter says no, and checks nothing", async () => {
    rateLimit.mockResolvedValue(false);
    expect(await loadSoccerDeal({ difficulty: "beginner" })).toEqual({ error: "rate_limited" });
    const { dealId, choices } = clearOf("beginner");
    expect(await submitSoccerGame({ dealId, choices, ticket: await ticketFor(dealId) })).toEqual({ error: "rate_limited" });
    expect(stored.soccer).toBeUndefined();
  });

  it("requires a verified member", async () => {
    requireVerifiedUser.mockRejectedValue(new Error("unauthorized"));
    await expect(loadSoccerDeal({ difficulty: "beginner" })).rejects.toThrow();
    await expect(submitSoccerGame({ dealId: "b01", choices: "K327d", ticket: "x" })).rejects.toThrow();
  });

  it("replays the longest shootouts well under 2 s on the server", async () => {
    let worst = 0;
    for (const level of ["beginner", "intermediate", "expert"] as const) {
      for (let n = 1; n <= 30; n++) {
        const solo = play(level, puzzleIdFor(level, n));
        const start = performance.now();
        const { isClearedSoccerGame } = await import("@/lib/games/soccer/solo");
        isClearedSoccerGame(level, dealSeed("soccer", puzzleIdFor(level, n)), solo.tokens);
        worst = Math.max(worst, performance.now() - start);
      }
    }
    expect(worst).toBeLessThan(2000);
  });
});
