import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEAL_MIN_PLAY_MS, DEAL_MS_PER_STEP, DEAL_TICKET_MAX_AGE_MS, dealSeed, type DealtGame } from "@/lib/games/deals";
import { DEAL_TICKET_SALT, checkDealTicket, issueDealTicket } from "@/lib/games/deal-ticket";
import { memoryDeck } from "@/lib/games/memory/rules";
import { MERGE_DIRECTIONS, MERGE_MAX_MOVES, applyMove, canMove, formatMoves, hasTarget, newMergeBoard, slide, type MergeDirection } from "@/lib/games/merge/rules";

// Phase 2 actions (actions/games.ts): loadMemoryDeal / submitMemoryGame / loadMergeDeal / submitMergeGame. Verified
// members only, Zod first, then the limiter (the checks on the database fallback), levels open only from the person's
// own clears in that game, a finished game decided by replaying it on the server, a clear recorded once per deal and
// game (a replay or a repeated submit never counts twice), and a locked level refused even with a valid game. Every
// deal comes with a ticket; a submit needs that deal's own untampered, unexpired ticket for this same person, issued
// at least the plausibility floor before ("check_failed" otherwise).

const SECRET = "test-auth-secret-for-games-phase2-0123456789";
vi.stubEnv("AUTH_SECRET", SECRET);

const ME = "cme00000000001";
const requireVerifiedUser = vi.fn();
const rateLimit = vi.fn<(name: string, id: string) => Promise<boolean>>();
const revalidatePath = vi.fn();
let stored: Record<string, string[] | undefined>;
const update = vi.fn();

type Where = { userId_gameKey: { userId: string; gameKey: string } };

vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidatePath(p) }));
vi.mock("@/lib/auth-guards", () => ({ requireVerifiedUser: () => requireVerifiedUser() }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: (name: string, id: string) => rateLimit(name, id) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    gameProgress: {
      findUnique: async (args: { where: Where }) => {
        const ids = stored[args.where.userId_gameKey.gameKey];
        return ids ? { clearedPuzzleIds: [...ids] } : null;
      },
      createMany: async (args: { data: { userId: string; gameKey: string }[] }) => {
        const game = args.data[0].gameKey;
        if (!stored[game]) stored[game] = [];
        return { count: 1 };
      },
      // Mirrors Postgres: the guarded update matches only while the id isn't there yet (P2025 otherwise).
      update: async (args: { where: Where & { NOT: { clearedPuzzleIds: { has: string } } }; data: { clearedPuzzleIds: { push: string } } }) => {
        update(args);
        const game = args.where.userId_gameKey.gameKey;
        const id = args.where.NOT.clearedPuzzleIds.has;
        const ids = stored[game];
        if (!ids || ids.includes(id)) throw Object.assign(new Error("Record to update not found."), { code: "P2025" });
        stored[game] = [...ids, args.data.clearedPuzzleIds.push];
        return { clearedPuzzleIds: [...stored[game]!] };
      },
    },
  },
}));

const { loadMemoryDeal, submitMemoryGame, loadMergeDeal, submitMergeGame } = await import("@/app/actions/games");

/** A ticket for `dealId` issued `ago` ms ago (an hour by default: past any floor in these tests) to `userId`. */
function ticketFor(game: DealtGame, dealId: string, opts: { ago?: number; userId?: string } = {}): Promise<string> {
  return issueDealTicket(SECRET, { userId: opts.userId ?? ME, game, dealId, issuedAt: Date.now() - (opts.ago ?? 60 * 60 * 1000) });
}

async function memory(dealId: string, flips: number[], opts?: { ago?: number; userId?: string }) {
  return submitMemoryGame({ dealId, flips, ticket: await ticketFor("memory", dealId, opts) });
}

async function merge(dealId: string, moves: string, opts?: { ago?: number; userId?: string }) {
  return submitMergeGame({ dealId, moves, ticket: await ticketFor("merge", dealId, opts) });
}

beforeEach(() => {
  stored = {};
  requireVerifiedUser.mockReset().mockResolvedValue({ id: ME });
  rateLimit.mockReset().mockResolvedValue(true);
  revalidatePath.mockReset();
  update.mockReset();
});

function perfectFlips(dealId: string): number[] {
  const level = dealId[0] === "b" ? "beginner" : dealId[0] === "i" ? "intermediate" : "expert";
  const deck = memoryDeck(level, dealSeed("memory", dealId));
  const seen = new Map<string, number>();
  const flips: number[] = [];
  deck.forEach((icon, i) => (seen.has(icon) ? flips.push(seen.get(icon)!, i) : seen.set(icon, i)));
  return flips;
}

/** A greedy Beginner game that reaches 512 on the first deal it can (see merge/rules.test.ts). */
function winningMergeGame(): { dealId: string; moves: MergeDirection[] } {
  const score = (cells: number[]) => cells.filter((v) => v === 0).length * 10 + (cells[0] > 0 ? Math.log2(cells[0]) * 3 : 0);
  for (let n = 1; n <= 20; n++) {
    const dealId = `b${String(n).padStart(2, "0")}`;
    let board = newMergeBoard("beginner", dealSeed("merge", dealId));
    const moves: MergeDirection[] = [];
    while (canMove(board) && !hasTarget(board, 512) && moves.length < MERGE_MAX_MOVES) {
      const options = MERGE_DIRECTIONS.map((d) => ({ d, s: slide(board, d) })).filter((o) => o.s.changed);
      options.sort((a, b) => score(b.s.cells) - score(a.s.cells));
      board = applyMove(board, options[0].d)!.board;
      moves.push(options[0].d);
    }
    if (hasTarget(board, 512)) return { dealId, moves };
  }
  throw new Error("no winning game found");
}

describe("loadMemoryDeal / loadMergeDeal", () => {
  it("hand out the first uncleared deal of an open level: id, level and seed only", async () => {
    const res = await loadMemoryDeal({ difficulty: "beginner" });
    expect(res).toEqual({
      error: null,
      deal: { id: "b01", difficulty: "beginner", seed: dealSeed("memory", "b01"), ticket: expect.any(String) },
      cleared: false,
      progress: { cleared: { beginner: 0, intermediate: 0, expert: 0 }, unlocked: ["beginner"] },
    });
    expect(rateLimit).toHaveBeenCalledWith("gameMemoryDeal", ME);
    // The ticket is this person's, for this game and deal, and opaque (encrypted: the claims aren't readable).
    const ticket = res.error === null ? res.deal.ticket : "";
    expect(ticket).not.toContain(ME);
    const expected = { userId: ME, game: "memory" as const, dealId: "b01", steps: 12 };
    expect(await checkDealTicket(ticket, SECRET, expected, Date.now() + 60_000)).toBe("ok");
    expect(await checkDealTicket(ticket, SECRET, expected)).toBe("too_fast");
    expect(await checkDealTicket(ticket, SECRET, { ...expected, dealId: "b02" }, Date.now() + 60_000)).toBe("bad");
    expect(await checkDealTicket(ticket, SECRET, { ...expected, game: "merge" }, Date.now() + 60_000)).toBe("bad");
    stored.merge = ["b01"];
    expect(await loadMergeDeal({ difficulty: "beginner" })).toMatchObject({ deal: { id: "b02", seed: dealSeed("merge", "b02") } });
    expect(rateLimit).toHaveBeenCalledWith("gameMergeDeal", ME);
    expect(await loadMergeDeal({ difficulty: "beginner", afterId: "b05" })).toMatchObject({ deal: { id: "b06" } });
  });

  it("keep each game's progress apart and refuse locked levels, bad input and an exhausted limiter", async () => {
    stored.sudoku = ["b01", "b02", "b03"]; // Sudoku's clears open nothing in the other games
    expect(await loadMemoryDeal({ difficulty: "intermediate" })).toEqual({ error: "locked" });
    expect(await loadMergeDeal({ difficulty: "intermediate" })).toEqual({ error: "locked" });
    stored.memory = ["b01", "b02", "b03"];
    expect(await loadMemoryDeal({ difficulty: "intermediate" })).toMatchObject({ error: null, deal: { id: "i01" } });
    expect(await loadMergeDeal({ difficulty: "intermediate" })).toEqual({ error: "locked" });
    expect(await loadMemoryDeal({ difficulty: "master" as never })).toEqual({ error: "invalid" });
    expect(await loadMergeDeal({ difficulty: "beginner", afterId: "../x" })).toEqual({ error: "invalid" });
    rateLimit.mockResolvedValue(false);
    expect(await loadMemoryDeal({ difficulty: "beginner" })).toEqual({ error: "rate_limited" });
  });

  it("let requireVerifiedUser's refusal through before anything else", async () => {
    requireVerifiedUser.mockRejectedValue(new Error("Verify your account to use this feature."));
    await expect(loadMemoryDeal({ difficulty: "beginner" })).rejects.toThrow();
    await expect(loadMergeDeal({ difficulty: "beginner" })).rejects.toThrow();
    expect(rateLimit).not.toHaveBeenCalled();
  });
});

describe("submitMemoryGame", () => {
  it("records a finished game once and reports the level it opened", async () => {
    expect(await memory("b01", perfectFlips("b01"))).toEqual({
      error: null,
      newlyCleared: true,
      unlocked: null,
      progress: { cleared: { beginner: 1, intermediate: 0, expert: 0 }, unlocked: ["beginner"] },
    });
    expect(rateLimit).toHaveBeenCalledWith("gameMemoryCheck", ME);
    expect(revalidatePath).toHaveBeenCalledWith("/games");
    await memory("b02", perfectFlips("b02"));
    expect(await memory("b03", perfectFlips("b03"))).toMatchObject({ newlyCleared: true, unlocked: "intermediate" });
    // The same deal again: counts nothing, announces nothing.
    revalidatePath.mockReset();
    expect(await memory("b03", perfectFlips("b03"))).toMatchObject({ newlyCleared: false, unlocked: null });
    expect(stored.memory).toEqual(["b01", "b02", "b03"]);
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(stored.merge).toBeUndefined();
  });

  it("refuses an unfinished or illegal game, another deal's game and a locked level's real game", async () => {
    const flips = perfectFlips("b01");
    expect(await memory("b01", flips.slice(0, -2))).toEqual({ error: "not_solved" });
    expect(await memory("b01", [flips[0], flips[0], ...flips])).toEqual({ error: "not_solved" });
    expect(await memory("b02", flips)).toEqual({ error: "not_solved" });
    expect(await memory("i01", perfectFlips("i01"))).toEqual({ error: "locked" });
    expect(update).not.toHaveBeenCalled();
  });

  it("refuses malformed input before the limiter", async () => {
    for (const bad of [
      { dealId: "b00", flips: perfectFlips("b01") },
      { dealId: "x01", flips: perfectFlips("b01") },
      { dealId: "b01", flips: [] },
      { dealId: "b01", flips: [0, 48] },
      { dealId: "b01", flips: [0, 1.5] },
      { dealId: "b01", flips: Array(4001).fill(0) },
    ]) {
      expect(await submitMemoryGame({ ...bad, ticket: await ticketFor("memory", "b01") })).toEqual({ error: "invalid" });
    }
    for (const ticket of ["", "x".repeat(2049), undefined, 7]) {
      expect(await submitMemoryGame({ dealId: "b01", flips: perfectFlips("b01"), ticket: ticket as string })).toEqual({ error: "invalid" });
    }
    expect(rateLimit).not.toHaveBeenCalled();
    rateLimit.mockResolvedValue(false);
    expect(await memory("b01", perfectFlips("b01"))).toEqual({ error: "rate_limited" });
    expect(update).not.toHaveBeenCalled();
  });
});

describe("submitMergeGame", () => {
  const win = winningMergeGame();

  it("records a claim once the target appeared, once per deal", async () => {
    expect(await merge(win.dealId, formatMoves(win.moves))).toMatchObject({
      error: null,
      newlyCleared: true,
      unlocked: null,
      progress: { cleared: { beginner: 1, intermediate: 0, expert: 0 } },
    });
    expect(rateLimit).toHaveBeenCalledWith("gameMergeCheck", ME);
    expect(await merge(win.dealId, formatMoves(win.moves))).toMatchObject({ newlyCleared: false });
    expect(stored.merge).toEqual([win.dealId]);
  });

  it("opens Intermediate on the third different Beginner clear", async () => {
    stored.merge = ["b97", "b98"].filter((id) => id !== win.dealId).slice(0, 2);
    expect(await merge(win.dealId, formatMoves(win.moves))).toMatchObject({ unlocked: "intermediate" });
  });

  it("refuses a game short of the target, illegal moves, another deal and a locked level", async () => {
    expect(await merge(win.dealId, formatMoves(win.moves.slice(0, -1)))).toEqual({ error: "not_solved" });
    const other = win.dealId === "b50" ? "b51" : "b50";
    expect(await merge(other, formatMoves(win.moves))).toEqual({ error: "not_solved" });
    expect(await merge(`i${win.dealId.slice(1)}`, formatMoves(win.moves))).toEqual({ error: "locked" });
    expect(update).not.toHaveBeenCalled();
  });

  it("refuses malformed or overlong input before the limiter", async () => {
    for (const bad of [
      { dealId: "b01", moves: "" },
      { dealId: "b01", moves: "LRUDX" },
      { dealId: "b01", moves: "l" },
      { dealId: "b00", moves: "L" },
      { dealId: "b01", moves: "L".repeat(MERGE_MAX_MOVES + 1) },
    ]) {
      expect(await submitMergeGame({ ...bad, ticket: await ticketFor("merge", "b01") })).toEqual({ error: "invalid" });
    }
    for (const ticket of ["", "x".repeat(2049), undefined]) {
      expect(await submitMergeGame({ dealId: "b01", moves: "L", ticket: ticket as string })).toEqual({ error: "invalid" });
    }
    expect(rateLimit).not.toHaveBeenCalled();
  });

  it("replays the longest allowed claim quickly (bounded CPU)", async () => {
    // A legal-looking but refused list of the maximum length: the replay stops at the first illegal move; and a long
    // legal random game is replayed well inside a request's budget.
    const start = performance.now();
    expect(await merge("b01", "L".repeat(MERGE_MAX_MOVES))).toEqual({ error: "not_solved" });
    let board = newMergeBoard("expert", dealSeed("merge", "e01"));
    const moves: MergeDirection[] = [];
    for (let k = 0; moves.length < 3000 && canMove(board); k++) {
      const out = applyMove(board, MERGE_DIRECTIONS[(k * 7 + (k >> 2)) % 4]);
      if (out) {
        board = out.board;
        moves.push(MERGE_DIRECTIONS[(k * 7 + (k >> 2)) % 4]);
      }
    }
    await merge("e01", formatMoves(moves));
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe("deal tickets (the plausibility check)", () => {
  const win = winningMergeGame();
  const memoryFloor = (flips: number) => DEAL_MIN_PLAY_MS + flips * DEAL_MS_PER_STEP.memory;
  const mergeFloor = (moves: number) => DEAL_MIN_PLAY_MS + moves * DEAL_MS_PER_STEP.merge;

  it("accepts a real game with the ticket its own loader handed out, once the floor has passed", async () => {
    const res = await loadMemoryDeal({ difficulty: "beginner" });
    if (res.error !== null) throw new Error(res.error);
    const flips = perfectFlips(res.deal.id);
    // Straight away: too quick for 12 flips (3s + 12 x 250ms), refused and nothing recorded.
    expect(await submitMemoryGame({ dealId: res.deal.id, flips, ticket: res.deal.ticket })).toEqual({ error: "check_failed" });
    expect(update).not.toHaveBeenCalled();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.now() + memoryFloor(flips.length) + 1);
      expect(await submitMemoryGame({ dealId: res.deal.id, flips, ticket: res.deal.ticket })).toMatchObject({ error: null, newlyCleared: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses a game sent sooner than the floor for its length (memory per flip, merge per move)", async () => {
    const flips = perfectFlips("b01");
    expect(await memory("b01", flips, { ago: memoryFloor(flips.length) - 2000 })).toEqual({ error: "check_failed" });
    expect(await memory("b01", flips, { ago: memoryFloor(flips.length) + 100 })).toMatchObject({ error: null });
    const moves = formatMoves(win.moves);
    expect(await merge(win.dealId, moves, { ago: mergeFloor(moves.length) - 2000 })).toEqual({ error: "check_failed" });
    expect(await merge(win.dealId, moves, { ago: mergeFloor(moves.length) + 100 })).toMatchObject({ error: null });
  });

  it("refuses an expired ticket, one from the future, and another person's", async () => {
    const flips = perfectFlips("b01");
    expect(await memory("b01", flips, { ago: DEAL_TICKET_MAX_AGE_MS + 1000 })).toEqual({ error: "check_failed" });
    expect(await memory("b01", flips, { ago: -60_000 })).toEqual({ error: "check_failed" });
    expect(await memory("b01", flips, { userId: "cme00000000002" })).toEqual({ error: "check_failed" });
    expect(await merge(win.dealId, formatMoves(win.moves), { userId: "cme00000000002" })).toEqual({ error: "check_failed" });
    expect(update).not.toHaveBeenCalled();
  });

  it("refuses a ticket for another deal or game, a tampered one, and one signed with another secret or salt", async () => {
    const flips = perfectFlips("b01");
    const own = await ticketFor("memory", "b01");
    expect(await submitMemoryGame({ dealId: "b01", flips, ticket: await ticketFor("memory", "b02") })).toEqual({ error: "check_failed" });
    expect(await submitMemoryGame({ dealId: "b01", flips, ticket: await ticketFor("merge", "b01") })).toEqual({ error: "check_failed" });
    const flipped = own.slice(0, 40) + (own[40] === "A" ? "B" : "A") + own.slice(41);
    expect(await submitMemoryGame({ dealId: "b01", flips, ticket: flipped })).toEqual({ error: "check_failed" });
    expect(await submitMemoryGame({ dealId: "b01", flips, ticket: own.slice(0, -4) })).toEqual({ error: "check_failed" });
    expect(await submitMemoryGame({ dealId: "b01", flips, ticket: "not-a-ticket" })).toEqual({ error: "check_failed" });
    const otherSecret = await issueDealTicket("another-secret-entirely-0123456789", { userId: ME, game: "memory", dealId: "b01", issuedAt: Date.now() - 3_600_000 });
    expect(await submitMemoryGame({ dealId: "b01", flips, ticket: otherSecret })).toEqual({ error: "check_failed" });
    const { encode } = await import("next-auth/jwt");
    const otherSalt = await encode({
      token: { sub: ME, game: "memory", dealId: "b01", issuedAt: Date.now() - 3_600_000 },
      secret: SECRET,
      salt: `${DEAL_TICKET_SALT}.other`,
    });
    expect(await submitMemoryGame({ dealId: "b01", flips, ticket: otherSalt })).toEqual({ error: "check_failed" });
    expect(update).not.toHaveBeenCalled();
    // The untouched ticket still works.
    expect(await submitMemoryGame({ dealId: "b01", flips, ticket: own })).toMatchObject({ error: null, newlyCleared: true });
  });

  it("checks the level lock first and replays only after the ticket passes", async () => {
    expect(await memory("i01", perfectFlips("i01"), { userId: "cme00000000002" })).toEqual({ error: "locked" });
    expect(await memory("b01", perfectFlips("b01").slice(0, -2), { ago: 0 })).toEqual({ error: "check_failed" });
  });
});
