import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEAL_MIN_PLAY_MS, DEAL_MS_PER_STEP, dealSeed } from "@/lib/games/deals";
import { issueDealTicket } from "@/lib/games/deal-ticket";
import { puzzleIdFor, type GameDifficulty } from "@/lib/games/progress";
import { seededRandom } from "@/lib/games/seeded";
import { searchCell } from "@/lib/games/tictactoe/ai";
import { formatCells } from "@/lib/games/tictactoe/rules";
import { TTT_SOLO_PLAYER, newTttSoloGame, playTttSoloMove, tttSoloPlayerCells } from "@/lib/games/tictactoe/solo";
import { formatPlacements, jigsawDeal, type Placement } from "@/lib/games/jigsaw/rules";

// Games hub Phase 9 (actions/games.ts loadTicTacToeDeal / submitTicTacToeGame, loadJigsawDeal / submitJigsawGame):
// verified members only, Zod first, the limiters, levels open only from this person's own clears (N = 3), a clear decided
// by replaying the game from the deal's seed (the player's squares against the computer; every placement tried), recorded
// once per deal, a locked level refused even with a valid game, and every submit needing its deal's own untampered ticket
// issued at least the plausibility floor before.

const SECRET = "test-auth-secret-for-games-phase9-0123456789";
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

const { loadTicTacToeDeal, submitTicTacToeGame, loadJigsawDeal, submitJigsawGame } = await import("@/app/actions/games");

const ticketFor = (game: "ticTacToe" | "jigsaw" | "fourInARow", dealId: string, opts: { ago?: number; userId?: string } = {}) =>
  issueDealTicket(SECRET, { userId: opts.userId ?? ME, game, dealId, issuedAt: Date.now() - (opts.ago ?? 60 * 60 * 1000) });

/** A game of deal `dealId` played by a searching player: [the player's squares, whether they made a line]. */
function searchedGame(level: GameDifficulty, dealId: string): { moves: string; cleared: boolean } {
  const seed = dealSeed("ticTacToe", dealId);
  const random = seededRandom(5);
  let game = newTttSoloGame(level);
  while (game.outcome === "playing") {
    const cell = searchCell([...game.state.board], game.state.variant, TTT_SOLO_PLAYER, random, { maxDepth: 4, nodes: 20_000 });
    game = playTttSoloMove(game, cell, level, seed)!;
  }
  return { moves: formatCells(tttSoloPlayerCells(game.state)), cleared: game.outcome === "cleared" };
}

/** The first Beginner deals a searching player clears, in order. */
function clearableBeginnerDeals(count: number): { dealId: string; moves: string }[] {
  const out: { dealId: string; moves: string }[] = [];
  for (let n = 1; n <= 99 && out.length < count; n++) {
    const dealId = puzzleIdFor("beginner", n);
    const g = searchedGame("beginner", dealId);
    if (g.cleared) out.push({ dealId, moves: g.moves });
  }
  return out;
}

function perfectPlacements(level: GameDifficulty, dealId: string): Placement[] {
  return jigsawDeal(level, dealSeed("jigsaw", dealId)).slotOfPiece.map((slot, piece) => ({ piece, slot }));
}

beforeEach(() => {
  stored = {};
  requireVerifiedUser.mockReset().mockResolvedValue({ id: ME });
  rateLimit.mockReset().mockResolvedValue(true);
});

describe("loadTicTacToeDeal / loadJigsawDeal", () => {
  it("hand out a Beginner deal with a ticket, and refuse a locked level", async () => {
    const t = await loadTicTacToeDeal({ difficulty: "beginner" });
    expect(t.error).toBeNull();
    if (!t.error) expect(t.deal.seed).toBe(dealSeed("ticTacToe", "b01"));
    expect((await loadTicTacToeDeal({ difficulty: "intermediate" })).error).toBe("locked");
    expect(rateLimit).toHaveBeenCalledWith("gameTicTacToeDeal", ME);
    const j = await loadJigsawDeal({ difficulty: "beginner" });
    expect(j.error).toBeNull();
    if (!j.error) expect(j.deal.ticket.length).toBeGreaterThan(20);
    expect((await loadJigsawDeal({ difficulty: "expert" })).error).toBe("locked");
    expect(rateLimit).toHaveBeenCalledWith("gameJigsawDeal", ME);
  });

  it("refuse a guest or unverified session before anything else", async () => {
    requireVerifiedUser.mockRejectedValue(new Error("unverified"));
    await expect(loadTicTacToeDeal({ difficulty: "beginner" })).rejects.toThrow("unverified");
    await expect(loadJigsawDeal({ difficulty: "beginner" })).rejects.toThrow("unverified");
    expect(rateLimit).not.toHaveBeenCalled();
  });

  it("refuse a limited caller and bad input", async () => {
    expect((await loadJigsawDeal({ difficulty: "nope" as GameDifficulty })).error).toBe("invalid");
    rateLimit.mockResolvedValue(false);
    expect((await loadTicTacToeDeal({ difficulty: "beginner" })).error).toBe("rate_limited");
  });
});

describe("submitTicTacToeGame", () => {
  it("clears a game the player won, once, and opens the next level after 3", async () => {
    const deals = clearableBeginnerDeals(3);
    expect(deals).toHaveLength(3);
    for (const [i, { dealId, moves }] of deals.entries()) {
      const res = await submitTicTacToeGame({ dealId, moves, ticket: await ticketFor("ticTacToe", dealId) });
      expect(res.error).toBeNull();
      if (res.error) return;
      expect(res.newlyCleared).toBe(true);
      expect(res.unlocked).toBe(i === 2 ? "intermediate" : null);
    }
    const first = deals[0];
    const again = await submitTicTacToeGame({ dealId: first.dealId, moves: first.moves, ticket: await ticketFor("ticTacToe", first.dealId) });
    expect(again.error).toBeNull();
    if (!again.error) expect(again.newlyCleared).toBe(false);
    expect(rateLimit).toHaveBeenCalledWith("gameTicTacToeCheck", ME);
  });

  it("does not clear a game that isn't a win, and refuses squares off the level's board", async () => {
    const [{ dealId, moves }] = clearableBeginnerDeals(1);
    // The same squares without the last one: no line yet.
    expect((await submitTicTacToeGame({ dealId, moves: moves.slice(0, -1).padEnd(3, "a"), ticket: await ticketFor("ticTacToe", dealId) })).error).toMatch(
      /not_solved|invalid/,
    );
    // "y" is a 5x5 square, off a Beginner board.
    expect((await submitTicTacToeGame({ dealId, moves: "aey", ticket: await ticketFor("ticTacToe", dealId) })).error).toBe("invalid");
    expect(stored.ticTacToe ?? []).toEqual([]);
  });

  it("refuses a locked level even with a valid game, and needs the deal's own ticket, old enough", async () => {
    const level: GameDifficulty = "intermediate";
    const dealId = "i01";
    const game = searchedGame(level, dealId);
    expect((await submitTicTacToeGame({ dealId, moves: game.moves, ticket: await ticketFor("ticTacToe", dealId) })).error).toBe("locked");
    const [{ dealId: b, moves }] = clearableBeginnerDeals(1);
    const tooSoon = DEAL_MIN_PLAY_MS + moves.length * DEAL_MS_PER_STEP.ticTacToe - 2000;
    expect((await submitTicTacToeGame({ dealId: b, moves, ticket: await ticketFor("ticTacToe", b, { ago: tooSoon }) })).error).toBe("check_failed");
    expect((await submitTicTacToeGame({ dealId: b, moves, ticket: await ticketFor("ticTacToe", b, { userId: "cme00000000002" }) })).error).toBe("check_failed");
    expect((await submitTicTacToeGame({ dealId: b, moves, ticket: await ticketFor("fourInARow", b) })).error).toBe("check_failed");
    expect((await submitTicTacToeGame({ dealId: b, moves, ticket: await ticketFor("ticTacToe", "b99") })).error).toBe("check_failed");
  });

  it("refuses malformed input before the limiter", async () => {
    for (const moves of ["", "ab", "aZb", "a".repeat(14)]) {
      expect((await submitTicTacToeGame({ dealId: "b01", moves, ticket: "x".repeat(40) })).error).toBe("invalid");
    }
    expect(rateLimit).not.toHaveBeenCalled();
  });
});

describe("submitJigsawGame", () => {
  it("records a finished picture once, and opens the next level after 3", async () => {
    for (let n = 1; n <= 3; n++) {
      const dealId = puzzleIdFor("beginner", n);
      const placements = formatPlacements(perfectPlacements("beginner", dealId));
      const res = await submitJigsawGame({ dealId, placements, ticket: await ticketFor("jigsaw", dealId) });
      expect(res.error).toBeNull();
      if (res.error) return;
      expect(res.newlyCleared).toBe(true);
      expect(res.unlocked).toBe(n === 3 ? "intermediate" : null);
    }
    expect(stored.jigsaw).toEqual(["b01", "b02", "b03"]);
    expect(rateLimit).toHaveBeenCalledWith("gameJigsawCheck", ME);
  });

  it("counts wrong tries as placements and still accepts the finished picture", async () => {
    const dealId = "b07";
    const right = perfectPlacements("beginner", dealId);
    const wrong = { piece: 0, slot: right[1].slot };
    const list = formatPlacements([wrong, ...right]);
    const res = await submitJigsawGame({ dealId, placements: list, ticket: await ticketFor("jigsaw", dealId) });
    expect(res.error).toBeNull();
  });

  it("does not accept an unfinished picture, another deal's placements, or an illegal list", async () => {
    const dealId = "b05";
    const right = perfectPlacements("beginner", dealId);
    const ticket = await ticketFor("jigsaw", dealId);
    // 8 right + one wrong try: not finished.
    const unfinished = formatPlacements([...right.slice(0, 8), { piece: right[8].piece, slot: right[0].slot === 0 ? 1 : 0 }].slice(0, 9));
    expect((await submitJigsawGame({ dealId, placements: unfinished, ticket })).error).toMatch(/not_solved/);
    expect((await submitJigsawGame({ dealId, placements: formatPlacements(perfectPlacements("beginner", "b06")), ticket })).error).toBe("not_solved");
    // A piece placed twice.
    expect((await submitJigsawGame({ dealId, placements: formatPlacements([right[0], ...right]), ticket })).error).toBe("not_solved");
    expect(stored.jigsaw ?? []).toEqual([]);
  });

  it("refuses a locked level, a ticket that is too young or not this deal's, and malformed lists", async () => {
    const exp = "e01";
    expect((await submitJigsawGame({ dealId: exp, placements: formatPlacements(perfectPlacements("expert", exp)), ticket: await ticketFor("jigsaw", exp) })).error).toBe("locked");
    const dealId = "b01";
    const placements = formatPlacements(perfectPlacements("beginner", dealId));
    const tooSoon = DEAL_MIN_PLAY_MS + 9 * DEAL_MS_PER_STEP.jigsaw - 2000;
    expect((await submitJigsawGame({ dealId, placements, ticket: await ticketFor("jigsaw", dealId, { ago: tooSoon }) })).error).toBe("check_failed");
    expect((await submitJigsawGame({ dealId, placements, ticket: await ticketFor("ticTacToe", dealId) })).error).toBe("check_failed");
    rateLimit.mockClear();
    for (const bad of ["", "0", "0-".repeat(9), "00".repeat(2001)]) {
      expect((await submitJigsawGame({ dealId, placements: bad, ticket: "x".repeat(40) })).error).toBe("invalid");
    }
    expect(rateLimit).not.toHaveBeenCalled();
  });
});
