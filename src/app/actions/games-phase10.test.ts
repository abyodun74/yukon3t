import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEAL_MIN_PLAY_MS, DEAL_MS_PER_STEP, dealSeed } from "@/lib/games/deals";
import { issueDealTicket } from "@/lib/games/deal-ticket";
import { puzzleIdFor, type GameDifficulty } from "@/lib/games/progress";
import { applyDecision, newBlackjackRound } from "@/lib/games/blackjack/rules";
import { suggestedDecision } from "@/lib/games/blackjack/strategy";
import { FULL_RACK } from "@/lib/games/bowling/physics";
import { formatRolls, type Roll } from "@/lib/games/bowling/roll";
import { playThrow } from "@/lib/games/bowling/game";
import { STRIKE_LINE, angleFor, spareTarget } from "@/lib/games/bowling/bot";
import { computerAim, newBowlingSolo, playerRolls, soloOutcome } from "@/lib/games/bowling/solo";

// Games hub Phase 10 (actions/games.ts loadBlackjackDeal / submitBlackjackGame, loadBowlingDeal / submitBowlingGame):
// verified members only, Zod first, the limiters, levels open only from this person's own clears (N = 3), a clear decided
// by replaying the round / game from the deal's seed (the cards dealt again; the throws rolled again with the computer),
// recorded once per deal, a locked level refused even with a valid game, and every submit needing its deal's own
// untampered ticket issued at least the plausibility floor before (checked BEFORE the replay).

const SECRET = "test-auth-secret-for-games-phase10-0123456789";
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

const { loadBlackjackDeal, submitBlackjackGame, loadBowlingDeal, submitBowlingGame } = await import("@/app/actions/games");

const ticketFor = (game: "blackjack" | "bowling" | "jigsaw", dealId: string, opts: { ago?: number; userId?: string } = {}) =>
  issueDealTicket(SECRET, { userId: opts.userId ?? ME, game, dealId, issuedAt: Date.now() - (opts.ago ?? 2 * 60 * 60 * 1000) });

/** A round of deal `dealId` played by basic strategy: [its decisions, whether it was taken]. */
function basicRound(level: GameDifficulty, dealId: string): { decisions: string; cleared: boolean } {
  let s = newBlackjackRound(level, dealSeed("blackjack", dealId));
  while (s.outcome === "playing") s = applyDecision(s, suggestedDecision(s)!)!;
  return { decisions: s.decisions, cleared: s.outcome === "cleared" };
}

function blackjackDeals(level: GameDifficulty, cleared: boolean, count: number): { dealId: string; decisions: string }[] {
  const out: { dealId: string; decisions: string }[] = [];
  for (let n = 1; n <= 99 && out.length < count; n++) {
    const dealId = puzzleIdFor(level, n);
    const r = basicRound(level, dealId);
    if (r.cleared === cleared && r.decisions.length > 0) out.push({ dealId, decisions: r.decisions });
  }
  return out;
}

function careful(standing: number): Roll {
  if (standing === FULL_RACK) return { x: STRIKE_LINE.x, p: STRIKE_LINE.p, h: STRIKE_LINE.h, a: angleFor(STRIKE_LINE.x, STRIKE_LINE.p, STRIKE_LINE.h, STRIKE_LINE.target) };
  const t = spareTarget(standing);
  const x = Math.round(-t / 3);
  return { x, p: 75, h: 0, a: angleFor(x, 75, 0, t) };
}

function bowlingGame(level: GameDifficulty, dealId: string, aim: (standing: number) => Roll): { rolls: string; cleared: boolean; count: number } {
  let g = newBowlingSolo(dealSeed("bowling", dealId));
  while (g.turn !== null) g = playThrow(g, g.turn === 1 ? computerAim(g, level)! : aim(g.standing))!.game;
  const rolls = playerRolls(g);
  return { rolls: formatRolls(rolls), cleared: soloOutcome(g) === "cleared", count: rolls.length };
}

function bowlingDeals(level: GameDifficulty, cleared: boolean, count: number, aim = careful) {
  const out: { dealId: string; rolls: string; count: number }[] = [];
  for (let n = 1; n <= 99 && out.length < count; n++) {
    const dealId = puzzleIdFor(level, n);
    const g = bowlingGame(level, dealId, aim);
    if (g.cleared === cleared) out.push({ dealId, rolls: g.rolls, count: g.count });
  }
  return out;
}

beforeEach(() => {
  stored = {};
  requireVerifiedUser.mockReset().mockResolvedValue({ id: ME });
  rateLimit.mockReset().mockResolvedValue(true);
});

describe("loadBlackjackDeal / loadBowlingDeal", () => {
  it("hand out a Beginner deal with a ticket, and refuse a locked level", async () => {
    const b = await loadBlackjackDeal({ difficulty: "beginner" });
    expect(b.error).toBeNull();
    if (!b.error) expect(b.deal.seed).toBe(dealSeed("blackjack", "b01"));
    expect((await loadBlackjackDeal({ difficulty: "intermediate" })).error).toBe("locked");
    expect(rateLimit).toHaveBeenCalledWith("gameBlackjackDeal", ME);
    const w = await loadBowlingDeal({ difficulty: "beginner" });
    expect(w.error).toBeNull();
    if (!w.error) expect(w.deal.ticket.length).toBeGreaterThan(20);
    expect((await loadBowlingDeal({ difficulty: "expert" })).error).toBe("locked");
    expect(rateLimit).toHaveBeenCalledWith("gameBowlingDeal", ME);
  });

  it("refuse a guest or unverified session before anything else, a limited caller and bad input", async () => {
    requireVerifiedUser.mockRejectedValueOnce(new Error("unverified"));
    await expect(loadBlackjackDeal({ difficulty: "beginner" })).rejects.toThrow("unverified");
    requireVerifiedUser.mockRejectedValueOnce(new Error("unverified"));
    await expect(submitBowlingGame({ dealId: "b01", rolls: "x0a0p50h0", ticket: "x".repeat(40) })).rejects.toThrow("unverified");
    expect(rateLimit).not.toHaveBeenCalled();
    expect((await loadBowlingDeal({ difficulty: "nope" as GameDifficulty })).error).toBe("invalid");
    rateLimit.mockResolvedValue(false);
    expect((await loadBlackjackDeal({ difficulty: "beginner" })).error).toBe("rate_limited");
  });
});

describe("submitBlackjackGame", () => {
  it("clears a round taken, once, and opens the next level after 3", async () => {
    const deals = blackjackDeals("beginner", true, 3);
    expect(deals).toHaveLength(3);
    for (const [i, { dealId, decisions }] of deals.entries()) {
      const res = await submitBlackjackGame({ dealId, decisions, ticket: await ticketFor("blackjack", dealId) });
      expect(res.error).toBeNull();
      if (res.error) return;
      expect(res.newlyCleared).toBe(true);
      expect(res.unlocked).toBe(i === 2 ? "intermediate" : null);
    }
    const again = await submitBlackjackGame({ ...deals[0], ticket: await ticketFor("blackjack", deals[0].dealId) });
    expect(again.error).toBeNull();
    if (!again.error) expect(again.newlyCleared).toBe(false);
    expect(rateLimit).toHaveBeenCalledWith("gameBlackjackCheck", ME);
  });

  it("does not clear a round the dealer took, an unfinished one, another deal's decisions or an extra decision", async () => {
    const [lost] = blackjackDeals("beginner", false, 1);
    expect((await submitBlackjackGame({ ...lost, ticket: await ticketFor("blackjack", lost.dealId) })).error).toBe("not_solved");
    const [won] = blackjackDeals("beginner", true, 1);
    const ticket = await ticketFor("blackjack", won.dealId);
    expect((await submitBlackjackGame({ dealId: won.dealId, decisions: won.decisions.slice(0, -1), ticket })).error).toBe("not_solved");
    expect((await submitBlackjackGame({ dealId: won.dealId, decisions: won.decisions + "s", ticket })).error).toBe("not_solved");
    expect(stored.blackjack ?? []).toEqual([]);
  });

  it("refuses a locked level even with a valid round, and needs the deal's own ticket, old enough (before the replay)", async () => {
    const [exp] = blackjackDeals("expert", true, 1);
    expect((await submitBlackjackGame({ ...exp, ticket: await ticketFor("blackjack", exp.dealId) })).error).toBe("locked");
    const [{ dealId, decisions }] = blackjackDeals("beginner", true, 1);
    const tooSoon = DEAL_MIN_PLAY_MS + decisions.length * DEAL_MS_PER_STEP.blackjack - 2000;
    expect((await submitBlackjackGame({ dealId, decisions, ticket: await ticketFor("blackjack", dealId, { ago: tooSoon }) })).error).toBe("check_failed");
    expect((await submitBlackjackGame({ dealId, decisions, ticket: await ticketFor("blackjack", dealId, { userId: "cme00000000002" }) })).error).toBe("check_failed");
    expect((await submitBlackjackGame({ dealId, decisions, ticket: await ticketFor("bowling", dealId) })).error).toBe("check_failed");
    expect((await submitBlackjackGame({ dealId, decisions, ticket: await ticketFor("blackjack", "b99") })).error).toBe("check_failed");
  });

  it("refuses malformed input before the limiter", async () => {
    for (const decisions of ["H", "hx", "h s", "h".repeat(401)]) {
      expect((await submitBlackjackGame({ dealId: "b01", decisions, ticket: "x".repeat(40) })).error).toBe("invalid");
    }
    expect((await submitBlackjackGame({ dealId: "z01", decisions: "h", ticket: "x".repeat(40) })).error).toBe("invalid");
    expect(rateLimit).not.toHaveBeenCalled();
  });
});

describe("submitBowlingGame", () => {
  it("clears a game with a higher total than the computer's, once, and opens the next level after 3", { timeout: 60_000 }, async () => {
    const deals = bowlingDeals("beginner", true, 3);
    expect(deals).toHaveLength(3);
    for (const [i, { dealId, rolls }] of deals.entries()) {
      const res = await submitBowlingGame({ dealId, rolls, ticket: await ticketFor("bowling", dealId) });
      expect(res.error).toBeNull();
      if (res.error) return;
      expect(res.newlyCleared).toBe(true);
      expect(res.unlocked).toBe(i === 2 ? "intermediate" : null);
    }
    expect(stored.bowling).toEqual(deals.map((d) => d.dealId));
    expect(rateLimit).toHaveBeenCalledWith("gameBowlingCheck", ME);
  });

  it("does not clear a lost game, an unfinished one, or extra throws", { timeout: 60_000 }, async () => {
    const gutterish = (): Roll => ({ x: 400, a: 600, p: 60, h: 0 });
    const [lost] = bowlingDeals("beginner", false, 1, gutterish);
    expect((await submitBowlingGame({ dealId: lost.dealId, rolls: lost.rolls, ticket: await ticketFor("bowling", lost.dealId) })).error).toBe("not_solved");
    const [won] = bowlingDeals("beginner", true, 1);
    const ticket = await ticketFor("bowling", won.dealId);
    const tokens = won.rolls.split(" ");
    expect((await submitBowlingGame({ dealId: won.dealId, rolls: tokens.slice(0, -1).join(" "), ticket })).error).toBe("not_solved");
    expect((await submitBowlingGame({ dealId: won.dealId, rolls: `${won.rolls} ${tokens[0]}`, ticket })).error).toBe("not_solved");
    expect(stored.bowling ?? []).toEqual([]);
  });

  it("refuses a locked level, a ticket too young or not this deal's (before the replay), and malformed throws", { timeout: 60_000 }, async () => {
    const [{ dealId, rolls, count }] = bowlingDeals("beginner", true, 1);
    expect((await submitBowlingGame({ dealId: "e01", rolls, ticket: await ticketFor("bowling", "e01") })).error).toBe("locked");
    const tooSoon = DEAL_MIN_PLAY_MS + count * DEAL_MS_PER_STEP.bowling - 2000;
    expect((await submitBowlingGame({ dealId, rolls, ticket: await ticketFor("bowling", dealId, { ago: tooSoon }) })).error).toBe("check_failed");
    expect((await submitBowlingGame({ dealId, rolls, ticket: await ticketFor("jigsaw", dealId) })).error).toBe("check_failed");
    rateLimit.mockClear();
    for (const bad of ["", "x0a0p0h0", "x0a0p50h0  x0a0p50h0", "x0a0p50h9", Array(22).fill("x0a0p50h0").join(" "), "<script>"]) {
      expect((await submitBowlingGame({ dealId, rolls: bad, ticket: "x".repeat(40) })).error, bad).toBe("invalid");
    }
    expect(rateLimit).not.toHaveBeenCalled();
  });
});
