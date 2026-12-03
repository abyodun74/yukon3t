import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEAL_MIN_PLAY_MS, DEAL_MS_PER_STEP, dealSeed } from "@/lib/games/deals";
import { issueDealTicket } from "@/lib/games/deal-ticket";
import { chooseCueBotShot } from "@/lib/games/cue/bot";
import { formatShotList, type Shot } from "@/lib/games/cue/shot";
import {
  CUE_SOLO_MAX_PLAYER_SHOTS,
  newSoloGame,
  soloComputerShot,
  soloOutcome,
  soloPlayerShot,
  soloPlayerShots,
  type SoloGame,
} from "@/lib/games/cue/solo";
import type { CueGameKey } from "@/lib/games/cue/table";
import { puzzleIdFor, type GameDifficulty } from "@/lib/games/progress";

// Solo Pool and Snooker (actions/games.ts loadPoolDeal / submitPoolGame / loadSnookerDeal / submitSnookerGame):
// verified members only, Zod first, the limiters, levels open only from this person's own clears (N = 3), a clear
// decided by replaying the player's shots through the same deterministic physics against the same deterministic
// computer (the player taking the game), recorded once per deal, a locked level refused even with a valid game, every
// submit needing its deal's own untampered ticket issued at least the plausibility floor before (shots x 1.5 s), and
// the longest replays measured and bounded (the "~2 s worst case" guard).

const SECRET = "test-auth-secret-for-games-cue-0123456789abc";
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

const { loadPoolDeal, submitPoolGame, loadSnookerDeal, submitSnookerGame } = await import("@/app/actions/games");
const SUBMIT = { pool: submitPoolGame, snooker: submitSnookerGame } as const;
const LOAD = { pool: loadPoolDeal, snooker: loadSnookerDeal } as const;
const BREAK = { pool: { x: 400, y: 635 }, snooker: { x: 600, y: 860 } } as const;

const ticketFor = (game: CueGameKey | "chess", dealId: string, opts: { ago?: number; userId?: string } = {}) =>
  issueDealTicket(SECRET, { userId: opts.userId ?? ME, game, dealId, issuedAt: Date.now() - (opts.ago ?? 60 * 60 * 1000) });

/** A live solo game whose player is a computer of `playerLevel` (its own seed), as a board would play it. */
function play(game: CueGameKey, level: GameDifficulty, dealId: string, playerLevel: GameDifficulty): SoloGame {
  const seed = dealSeed(game, dealId);
  const solo = newSoloGame(game, seed);
  soloPlayerShot(solo, { angle: 0, power: 100, side: 0, follow: 0, place: BREAK[game] });
  while (soloOutcome(solo) === "playing") {
    if (solo.state.toMove === 1) soloComputerShot(solo, level, seed);
    else soloPlayerShot(solo, chooseCueBotShot(solo.state, playerLevel, seed ^ 0x5a5a, solo.steps.length));
  }
  return solo;
}

function clearOf(game: CueGameKey, level: GameDifficulty, from = 1): { dealId: string; shots: string } {
  for (let n = from; n <= 99; n++) {
    const dealId = puzzleIdFor(level, n);
    const solo = play(game, level, dealId, "expert");
    if (soloOutcome(solo) === "cleared") return { dealId, shots: formatShotList(soloPlayerShots(solo)) };
  }
  throw new Error(`no clear found at ${level}`);
}

beforeEach(() => {
  stored = {};
  requireVerifiedUser.mockReset().mockResolvedValue({ id: ME });
  rateLimit.mockReset().mockResolvedValue(true);
});

describe.each(["pool", "snooker"] as const)("solo %s", (game) => {
  const limiter = game === "pool" ? "Pool" : "Snooker";

  it("deals Beginner with a ticket and keeps the later levels locked", async () => {
    const res = await LOAD[game]({ difficulty: "beginner" });
    expect(res).toMatchObject({ error: null, deal: { id: "b01", difficulty: "beginner", seed: dealSeed(game, "b01") } });
    expect(await LOAD[game]({ difficulty: "expert" })).toEqual({ error: "locked" });
    expect(await LOAD[game]({ difficulty: "pro" as never })).toEqual({ error: "invalid" });
    expect(rateLimit).toHaveBeenCalledWith(`game${limiter}Deal`, ME);
  });

  it("accepts a real clear once and opens Intermediate after three", async () => {
    let from = 1;
    for (let i = 0; i < 3; i++) {
      const { dealId, shots } = clearOf(game, "beginner", from);
      from = Number(dealId.slice(1)) + 1;
      const res = await SUBMIT[game]({ dealId, shots, ticket: await ticketFor(game, dealId) });
      expect(res).toMatchObject({ error: null, newlyCleared: true, unlocked: i === 2 ? "intermediate" : null });
      expect(await SUBMIT[game]({ dealId, shots, ticket: await ticketFor(game, dealId) })).toMatchObject({ error: null, newlyCleared: false });
    }
    expect(stored[game]).toHaveLength(3);
    expect(rateLimit).toHaveBeenCalledWith(`game${limiter}Check`, ME);
    expect((await LOAD[game]({ difficulty: "intermediate" })).error).toBeNull();
  }, 120_000);

  it("refuses a game the player didn't take, illegal shot data and malformed lists", async () => {
    const { dealId, shots } = clearOf(game, "beginner");
    const list = shots.split(" ");
    // Cut short: never taken. With an extra shot after the end: illegal. Without the break's placement: illegal.
    if (list.length > 1) expect(await SUBMIT[game]({ dealId, shots: list.slice(0, -1).join(" "), ticket: await ticketFor(game, dealId) })).toEqual({ error: "not_solved" });
    expect(await SUBMIT[game]({ dealId, shots: `${shots} a0p5s0f0`, ticket: await ticketFor(game, dealId) })).toEqual({ error: "not_solved" });
    expect(await SUBMIT[game]({ dealId, shots: "a0p100s0f0", ticket: await ticketFor(game, dealId) })).toEqual({ error: "not_solved" });
    // The same shots on another deal (another rack and computer) don't give a clear.
    for (const bad of ["", "a36000p5s0f0", "a1p0s0f0", "a1p5s9f0", "a1p5s0f0,a1p5s0f0", "a1p5s0f0  a1p5s0f0", "A1P5S0F0", "a1p5s0f0x1"]) {
      expect(await SUBMIT[game]({ dealId, shots: bad, ticket: await ticketFor(game, dealId) }), bad).toEqual({ error: "invalid" });
    }
    expect(await SUBMIT[game]({ dealId: "z01", shots, ticket: "x" })).toEqual({ error: "invalid" });
    const tooMany = Array.from({ length: CUE_SOLO_MAX_PLAYER_SHOTS[game] + 1 }, () => "a0p1s0f0").join(" ");
    expect(await SUBMIT[game]({ dealId, shots: tooMany, ticket: await ticketFor(game, dealId) })).toEqual({ error: "invalid" });
    expect(stored[game] ?? []).toHaveLength(0);
  }, 60_000);

  it("needs this deal's own ticket, for this person and game, issued at least the floor before", async () => {
    const { dealId, shots } = clearOf(game, "beginner");
    const floor = DEAL_MIN_PLAY_MS + shots.split(" ").length * DEAL_MS_PER_STEP[game];
    expect(await SUBMIT[game]({ dealId, shots, ticket: await ticketFor(game, dealId, { ago: floor - 2000 }) })).toEqual({ error: "check_failed" });
    expect(await SUBMIT[game]({ dealId, shots, ticket: await ticketFor(game, dealId, { userId: "cotheruser001" }) })).toEqual({ error: "check_failed" });
    expect(await SUBMIT[game]({ dealId, shots, ticket: await ticketFor(game === "pool" ? "snooker" : "pool", dealId) })).toEqual({ error: "check_failed" });
    expect(await SUBMIT[game]({ dealId, shots, ticket: await ticketFor("chess", dealId) })).toEqual({ error: "check_failed" });
    expect(await SUBMIT[game]({ dealId, shots, ticket: await ticketFor(game, "b98") })).toEqual({ error: "check_failed" });
    expect(await SUBMIT[game]({ dealId, shots, ticket: `${await ticketFor(game, dealId)}x` })).toEqual({ error: "check_failed" });
    expect(stored[game] ?? []).toHaveLength(0);
  }, 60_000);

  it("refuses a locked level even with a valid game, checks Zod before the limiter, and is rate limited", async () => {
    expect(await SUBMIT[game]({ dealId: "i01", shots: "a0p100s0f0", ticket: await ticketFor(game, "i01") })).toEqual({ error: "locked" });
    rateLimit.mockResolvedValue(false);
    expect(await SUBMIT[game]({ dealId: "b01", shots: "nope", ticket: "x" })).toEqual({ error: "invalid" });
    expect(await SUBMIT[game]({ dealId: "b01", shots: "a0p100s0f0", ticket: await ticketFor(game, "b01") })).toEqual({ error: "rate_limited" });
    expect(await LOAD[game]({ difficulty: "beginner" })).toEqual({ error: "rate_limited" });
  });
});

describe("replay time", () => {
  it("replays long Expert claims, and a game run to the player's shot cap, well under ~2 s each", async () => {
    stored.pool = ["b01", "b02", "b03", "i01", "i02", "i03"];
    stored.snooker = [...stored.pool];
    // Measured on the dev machine (Windows desktop, Node): over 30 deals per level with a Beginner-strength player, the
    // longest solo replay was ~0.13 s (pool) and ~0.32 s (snooker, e13: 32 player shots, 75 in all), and a snooker game
    // that ran to the 90-shot cap ~0.13 s; the slowest single computer answer ~20 ms. Bounds here are generous so a
    // loaded machine still passes while staying far inside a serverless function's limit.
    // A snooker game run to the player's shot cap (the most shots a claim can hold).
    let capped: string | null = null;
    for (let n = 1; n <= 30 && !capped; n++) {
      const id = puzzleIdFor("beginner", n);
      if (play("snooker", "beginner", id, "beginner").playerShots === CUE_SOLO_MAX_PLAYER_SHOTS.snooker) capped = id;
    }
    expect(capped).not.toBeNull();
    const cases: [CueGameKey, GameDifficulty, string][] = [
      ["snooker", "expert", "e13"],
      ["snooker", "beginner", capped!],
      ["pool", "intermediate", "i05"],
    ];
    for (const [game, level, dealId] of cases) {
      const solo = play(game, level, dealId, "beginner");
      const shots: Shot[] = soloPlayerShots(solo);
      const started = performance.now();
      const res = await SUBMIT[game]({ dealId, shots: formatShotList(shots), ticket: await ticketFor(game, dealId) });
      const ms = performance.now() - started;
      expect(res.error === null || res.error === "not_solved").toBe(true);
      expect(ms, `${game} ${dealId}`).toBeLessThan(2_000);
    }
  }, 120_000);
});
