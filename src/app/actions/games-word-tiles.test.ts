import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEAL_MIN_PLAY_MS, DEAL_MS_PER_STEP, dealSeed } from "@/lib/games/deals";
import { issueDealTicket } from "@/lib/games/deal-ticket";
import { chooseBotMove } from "@/lib/games/word-tiles/bot";
import { wordTilesDictionary } from "@/lib/games/word-tiles/dictionary-server";
import { formatMoveList, type WordTilesMove, type WordTilesState } from "@/lib/games/word-tiles/rules";
import {
  WORD_TILES_EN,
  WT_SOLO_MAX_PLAYER_TURNS,
  newSoloGame,
  soloComputerTurn,
  soloOutcome,
  soloPlayerMoves,
  soloPlayerTurn,
} from "@/lib/games/word-tiles/solo";
import { puzzleIdFor, type GameDifficulty } from "@/lib/games/progress";

// Solo Word Tiles (actions/games.ts loadWordTilesDeal / submitWordTilesGame): verified members only, Zod first, the
// limiters, levels open only from this person's own Word Tiles clears (N = 3), a clear decided by replaying the player's
// turns (every word checked against the dictionary) against the same deterministic, budgeted computer (finished with
// more points), recorded once per deal, a locked level refused even with a valid game, every submit needing its deal's
// own untampered ticket issued at least the plausibility floor before, and the longest replay within a bounded time.

const SECRET = "test-auth-secret-for-games-word-tiles-0123456789";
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

const { loadWordTilesDeal, submitWordTilesGame } = await import("@/app/actions/games");
const dict = wordTilesDictionary();

const ticketFor = (dealId: string, opts: { ago?: number; userId?: string; game?: "wordTiles" | "chess" } = {}) =>
  issueDealTicket(SECRET, {
    userId: opts.userId ?? ME,
    game: opts.game ?? "wordTiles",
    dealId,
    issuedAt: Date.now() - (opts.ago ?? 60 * 60 * 1000),
  });

/** A live solo game whose player turns come from a computer of `playerLevel` (or only passes). */
function play(level: GameDifficulty, dealId: string, playerLevel: GameDifficulty | "pass"): { state: WordTilesState; mine: WordTilesMove[] } {
  const seed = dealSeed("wordTiles", dealId);
  let state = newSoloGame(seed);
  const all: WordTilesMove[] = [];
  while (!state.over) {
    const move: WordTilesMove = playerLevel === "pass" ? { kind: "pass" } : chooseBotMove(WORD_TILES_EN, state, dict, playerLevel, seed ^ 0x5a5a);
    const out = soloPlayerTurn(state, move, dict, seed);
    if (!out.ok) throw new Error(out.error);
    all.push(move);
    state = out.state;
    if (state.over) break;
    const theirs = soloComputerTurn(state, dict, level, seed)!;
    all.push(theirs.move);
    state = theirs.state;
  }
  return { state, mine: soloPlayerMoves(all) };
}

function clearOf(level: GameDifficulty, from = 1): { dealId: string; moves: string } {
  for (let n = from; n <= 99; n++) {
    const dealId = puzzleIdFor(level, n);
    const { state, mine } = play(level, dealId, "expert");
    if (soloOutcome(state) === "cleared") return { dealId, moves: formatMoveList(mine) };
  }
  throw new Error(`no clear found at ${level}`);
}

beforeEach(() => {
  stored = {};
  requireVerifiedUser.mockReset().mockResolvedValue({ id: ME });
  rateLimit.mockReset().mockResolvedValue(true);
});

describe("solo Word Tiles", () => {
  it("deals Beginner with a ticket and keeps the later levels locked", async () => {
    const res = await loadWordTilesDeal({ difficulty: "beginner" });
    expect(res).toMatchObject({ error: null, deal: { id: "b01", difficulty: "beginner", seed: dealSeed("wordTiles", "b01") } });
    expect(await loadWordTilesDeal({ difficulty: "expert" })).toEqual({ error: "locked" });
    expect(await loadWordTilesDeal({ difficulty: "nope" as never })).toEqual({ error: "invalid" });
    expect(rateLimit).toHaveBeenCalledWith("gameWordTilesDeal", ME);
  });

  it("accepts a real win once and opens Intermediate after three", async () => {
    let from = 1;
    for (let i = 0; i < 3; i++) {
      const { dealId, moves } = clearOf("beginner", from);
      from = Number(dealId.slice(1)) + 1;
      const res = await submitWordTilesGame({ dealId, moves, ticket: await ticketFor(dealId) });
      expect(res).toMatchObject({ error: null, newlyCleared: true, unlocked: i === 2 ? "intermediate" : null });
      expect(await submitWordTilesGame({ dealId, moves, ticket: await ticketFor(dealId) })).toMatchObject({ error: null, newlyCleared: false });
    }
    expect(stored.wordTiles).toHaveLength(3);
    expect(rateLimit).toHaveBeenCalledWith("gameWordTilesCheck", ME);
    expect((await loadWordTilesDeal({ difficulty: "intermediate" })).error).toBeNull();
  }, 120_000);

  it("refuses a lost or unfinished game, a word not in the list and malformed turns", async () => {
    const lost = play("beginner", "b01", "pass");
    expect(soloOutcome(lost.state)).not.toBe("cleared");
    expect(await submitWordTilesGame({ dealId: "b01", moves: formatMoveList(lost.mine), ticket: await ticketFor("b01") })).toEqual({ error: "not_solved" });
    const { mine } = play("beginner", "b01", "expert");
    expect(await submitWordTilesGame({ dealId: "b01", moves: formatMoveList(mine.slice(0, 2)), ticket: await ticketFor("b01") })).toEqual({
      error: "not_solved",
    });
    expect(await submitWordTilesGame({ dealId: "b01", moves: "P77Q78Q", ticket: await ticketFor("b01") })).toEqual({ error: "not_solved" });
    for (const moves of ["", "P77", "Pff Q", "XQZ!", "-  -", "P78A77C", "-,-"]) {
      expect(await submitWordTilesGame({ dealId: "b01", moves, ticket: await ticketFor("b01") }), moves).toEqual({ error: "invalid" });
    }
    const tooMany = Array.from({ length: WT_SOLO_MAX_PLAYER_TURNS + 1 }, () => "-").join(" ");
    expect(await submitWordTilesGame({ dealId: "b01", moves: tooMany, ticket: await ticketFor("b01") })).toEqual({ error: "invalid" });
    expect(await submitWordTilesGame({ dealId: "z01", moves: "-", ticket: "x" })).toEqual({ error: "invalid" });
    expect(stored.wordTiles ?? []).toHaveLength(0);
  }, 60_000);

  it("needs this deal's own ticket, for this person and game, issued at least the floor before", async () => {
    const { dealId, moves } = clearOf("beginner");
    const steps = moves.split(" ").length;
    const floor = DEAL_MIN_PLAY_MS + steps * DEAL_MS_PER_STEP.wordTiles;
    expect(await submitWordTilesGame({ dealId, moves, ticket: await ticketFor(dealId, { ago: floor - 2000 }) })).toEqual({ error: "check_failed" });
    expect(await submitWordTilesGame({ dealId, moves, ticket: await ticketFor(dealId, { userId: "cotheruser001" }) })).toEqual({ error: "check_failed" });
    expect(await submitWordTilesGame({ dealId, moves, ticket: await ticketFor(dealId, { game: "chess" }) })).toEqual({ error: "check_failed" });
    expect(await submitWordTilesGame({ dealId, moves, ticket: await ticketFor("b98") })).toEqual({ error: "check_failed" });
    expect(stored.wordTiles ?? []).toHaveLength(0);
  }, 60_000);

  it("refuses a locked level even with a valid game, and is rate limited", async () => {
    expect(await submitWordTilesGame({ dealId: "i01", moves: "-", ticket: await ticketFor("i01") })).toEqual({ error: "locked" });
    rateLimit.mockResolvedValue(false);
    expect(await submitWordTilesGame({ dealId: "b01", moves: "-", ticket: await ticketFor("b01") })).toEqual({ error: "rate_limited" });
    expect(await loadWordTilesDeal({ difficulty: "beginner" })).toEqual({ error: "rate_limited" });
  });

  it("replays a long Expert claim within a bounded time", async () => {
    stored.wordTiles = ["b01", "b02", "b03", "i01", "i02", "i03"];
    let worst = 0;
    for (const player of ["intermediate", "pass"] as const) {
      const { mine } = play("expert", "e01", player);
      const started = performance.now();
      const res = await submitWordTilesGame({ dealId: "e01", moves: formatMoveList(mine), ticket: await ticketFor("e01") });
      worst = Math.max(worst, performance.now() - started);
      expect(res.error === null || res.error === "not_solved").toBe(true);
    }
    // Measured ~0.1-0.2 s on the dev machine; the bound is generous for a loaded machine.
    expect(worst).toBeLessThan(2000);
  }, 120_000);
});
