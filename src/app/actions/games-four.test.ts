import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEAL_MIN_PLAY_MS, DEAL_MS_PER_STEP, dealSeed } from "@/lib/games/deals";
import { issueDealTicket } from "@/lib/games/deal-ticket";
import { computerColumn } from "@/lib/games/four/ai";
import { legalColumns } from "@/lib/games/four/rules";
import { newSoloGame, playSoloMove, soloPlayerColumns, type SoloGame } from "@/lib/games/four/solo";
import { puzzleIdFor, type GameDifficulty } from "@/lib/games/progress";

// Solo Four in a Row (actions/games.ts loadFourDeal / submitFourGame): verified members only, Zod first, the limiters,
// levels open only from this person's own Four in a Row clears (N = 3), a clear decided by replaying the player's
// columns against the same deterministic computer, recorded once per deal, a locked level refused even with a valid
// game, and every submit needing its deal's own untampered ticket issued at least the plausibility floor before.

const SECRET = "test-auth-secret-for-games-four-0123456789ab";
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

const { loadFourDeal, submitFourGame } = await import("@/app/actions/games");

const ticketFor = (dealId: string, opts: { ago?: number; userId?: string; game?: "fourInARow" | "merge" } = {}) =>
  issueDealTicket(SECRET, {
    userId: opts.userId ?? ME,
    game: opts.game ?? "fourInARow",
    dealId,
    issuedAt: Date.now() - (opts.ago ?? 60 * 60 * 1000),
  });

/** A clear of `level` deal number n or later, played by the Expert computer as the player (seed-varied). */
function clearOf(level: GameDifficulty, from = 1): { dealId: string; columns: number[] } {
  for (let n = from; n <= 99; n++) {
    const dealId = puzzleIdFor(level, n);
    const seed = dealSeed("fourInARow", dealId);
    let game: SoloGame = newSoloGame();
    while (game.outcome === "playing") {
      game = playSoloMove(game, computerColumn("expert", game.state.board, 1, seed ^ 0x2f6b, game.state.moves.length), level, seed)!;
    }
    if (game.outcome === "cleared") return { dealId, columns: soloPlayerColumns(game.state) };
  }
  throw new Error(`no clear found at ${level}`);
}

/** A lost or drawn Beginner game (a player spreading discs round the board), on the first deal that gives one. */
function notClear(): { dealId: string; columns: number[] } {
  for (let n = 1; n <= 99; n++) {
    const dealId = puzzleIdFor("beginner", n);
    const seed = dealSeed("fourInARow", dealId);
    let game: SoloGame = newSoloGame();
    let k = 0;
    while (game.outcome === "playing") {
      const legal = legalColumns(game.state.board);
      game = playSoloMove(game, legal[(k++ * 3) % legal.length], "beginner", seed)!;
    }
    if (game.outcome !== "cleared") return { dealId, columns: soloPlayerColumns(game.state) };
  }
  throw new Error("every game was a clear");
}

beforeEach(() => {
  stored = {};
  requireVerifiedUser.mockReset().mockResolvedValue({ id: ME });
  rateLimit.mockReset().mockResolvedValue(true);
});

describe("solo Four in a Row", () => {
  it("deals Beginner with a ticket and keeps the later levels locked", async () => {
    const res = await loadFourDeal({ difficulty: "beginner" });
    expect(res).toMatchObject({ error: null, deal: { id: "b01", difficulty: "beginner", seed: dealSeed("fourInARow", "b01") } });
    expect(await loadFourDeal({ difficulty: "intermediate" })).toEqual({ error: "locked" });
    expect(rateLimit).toHaveBeenCalledWith("gameFourDeal", ME);
  });

  it("accepts a real clear once and opens Intermediate after three", async () => {
    let from = 1;
    for (let i = 0; i < 3; i++) {
      const { dealId, columns } = clearOf("beginner", from);
      from = Number(dealId.slice(1)) + 1;
      const res = await submitFourGame({ dealId, moves: columns.join(""), ticket: await ticketFor(dealId) });
      expect(res).toMatchObject({ error: null, newlyCleared: true, unlocked: i === 2 ? "intermediate" : null });
      expect(await submitFourGame({ dealId, moves: columns.join(""), ticket: await ticketFor(dealId) })).toMatchObject({
        error: null,
        newlyCleared: false,
      });
    }
    expect(stored.fourInARow).toHaveLength(3);
    expect(rateLimit).toHaveBeenCalledWith("gameFourCheck", ME);
    expect((await loadFourDeal({ difficulty: "intermediate" })).error).toBeNull();
  }, 60_000);

  it("refuses a game the player didn't clear, an illegal list and a malformed one", async () => {
    const lost = notClear();
    expect(await submitFourGame({ dealId: lost.dealId, moves: lost.columns.join(""), ticket: await ticketFor(lost.dealId) })).toEqual({
      error: "not_solved",
    });
    expect(await submitFourGame({ dealId: "b01", moves: "0000000", ticket: await ticketFor("b01") })).toEqual({ error: "not_solved" });
    expect(await submitFourGame({ dealId: "b01", moves: "789", ticket: await ticketFor("b01") })).toEqual({ error: "invalid" });
    expect(await submitFourGame({ dealId: "z01", moves: "3333", ticket: "x" })).toEqual({ error: "invalid" });
    expect(stored.fourInARow ?? []).toHaveLength(0);
  });

  it("needs this deal's own ticket, for this person and game, issued at least the floor before", async () => {
    const { dealId, columns } = clearOf("beginner");
    const moves = columns.join("");
    const floor = DEAL_MIN_PLAY_MS + columns.length * DEAL_MS_PER_STEP.fourInARow;
    expect(await submitFourGame({ dealId, moves, ticket: await ticketFor(dealId, { ago: floor - 2000 }) })).toEqual({ error: "check_failed" });
    expect(await submitFourGame({ dealId, moves, ticket: await ticketFor(dealId, { userId: "cotheruser001" }) })).toEqual({ error: "check_failed" });
    expect(await submitFourGame({ dealId, moves, ticket: await ticketFor(dealId, { game: "merge" }) })).toEqual({ error: "check_failed" });
    expect(await submitFourGame({ dealId, moves, ticket: await ticketFor("b98") })).toEqual({ error: "check_failed" });
    expect(await submitFourGame({ dealId, moves, ticket: `${await ticketFor(dealId)}x` })).toEqual({ error: "check_failed" });
    expect(stored.fourInARow ?? []).toHaveLength(0);
  });

  it("refuses a locked level even with a valid game, and is rate limited", async () => {
    const { dealId, columns } = clearOf("intermediate");
    expect(await submitFourGame({ dealId, moves: columns.join(""), ticket: await ticketFor(dealId) })).toEqual({ error: "locked" });
    rateLimit.mockResolvedValue(false);
    expect(await submitFourGame({ dealId: "b01", moves: "3333", ticket: await ticketFor("b01") })).toEqual({ error: "rate_limited" });
  }, 60_000);
});
