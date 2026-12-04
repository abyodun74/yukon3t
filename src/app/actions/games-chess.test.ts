import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEAL_MIN_PLAY_MS, DEAL_MS_PER_STEP, dealSeed } from "@/lib/games/deals";
import { issueDealTicket } from "@/lib/games/deal-ticket";
import { chooseBotMove } from "@/lib/games/chess/bot";
import { moveToUci } from "@/lib/games/chess/engine";
import { newChessGame, type ChessGame } from "@/lib/games/chess/rules";
import {
  CHESS_SOLO_MAX_PLAYER_MOVES,
  soloComputerMove,
  soloOutcome,
  soloPlayerMove,
  soloPlayerMoves,
} from "@/lib/games/chess/solo";
import { puzzleIdFor, type GameDifficulty } from "@/lib/games/progress";

// Solo Chess (actions/games.ts loadChessDeal / submitChessGame): verified members only, Zod first, the limiters,
// levels open only from this person's own Chess clears (N = 3), a clear decided by replaying the player's moves against
// the same deterministic, node-budgeted computer (the player's checkmate), recorded once per deal, a locked level
// refused even with a valid game, every submit needing its deal's own untampered ticket issued at least the
// plausibility floor before, and the replay of the longest possible claim kept within a bounded time.

const SECRET = "test-auth-secret-for-games-chess-0123456789a";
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

const { loadChessDeal, submitChessGame } = await import("@/app/actions/games");

const ticketFor = (dealId: string, opts: { ago?: number; userId?: string; game?: "chess" | "fourInARow" } = {}) =>
  issueDealTicket(SECRET, {
    userId: opts.userId ?? ME,
    game: opts.game ?? "chess",
    dealId,
    issuedAt: Date.now() - (opts.ago ?? 60 * 60 * 1000),
  });

/** A live solo game in which the player's moves come from a computer of `playerLevel` (its own seed). */
function play(level: GameDifficulty, dealId: string, playerLevel: GameDifficulty): ChessGame {
  const seed = dealSeed("chess", dealId);
  const game = newChessGame();
  while (!game.status.over && soloPlayerMoves(game).length < CHESS_SOLO_MAX_PLAYER_MOVES) {
    const choice = chooseBotMove(game.position, playerLevel, seed ^ 0x5a5a, game.moves.length)!;
    soloPlayerMove(game, moveToUci(choice.move));
    if (!game.status.over) soloComputerMove(game, level, seed);
  }
  return game;
}

/** A Beginner clear (the player's checkmate) on deal n or later. */
function clearOf(level: GameDifficulty, from = 1): { dealId: string; moves: string[] } {
  for (let n = from; n <= 99; n++) {
    const dealId = puzzleIdFor(level, n);
    const game = play(level, dealId, "intermediate");
    if (soloOutcome(game) === "cleared") return { dealId, moves: soloPlayerMoves(game) };
  }
  throw new Error(`no clear found at ${level}`);
}

beforeEach(() => {
  stored = {};
  requireVerifiedUser.mockReset().mockResolvedValue({ id: ME });
  rateLimit.mockReset().mockResolvedValue(true);
});

describe("solo Chess", () => {
  it("deals Beginner with a ticket and keeps the later levels locked", async () => {
    const res = await loadChessDeal({ difficulty: "beginner" });
    expect(res).toMatchObject({ error: null, deal: { id: "b01", difficulty: "beginner", seed: dealSeed("chess", "b01") } });
    expect(await loadChessDeal({ difficulty: "expert" })).toEqual({ error: "locked" });
    expect(await loadChessDeal({ difficulty: "grandmaster" as never })).toEqual({ error: "invalid" });
    expect(rateLimit).toHaveBeenCalledWith("gameChessDeal", ME);
  });

  it("accepts a real checkmate once and opens Intermediate after three", async () => {
    let from = 1;
    for (let i = 0; i < 3; i++) {
      const { dealId, moves } = clearOf("beginner", from);
      from = Number(dealId.slice(1)) + 1;
      const res = await submitChessGame({ dealId, moves: moves.join(" "), ticket: await ticketFor(dealId) });
      expect(res).toMatchObject({ error: null, newlyCleared: true, unlocked: i === 2 ? "intermediate" : null });
      expect(await submitChessGame({ dealId, moves: moves.join(" "), ticket: await ticketFor(dealId) })).toMatchObject({
        error: null,
        newlyCleared: false,
      });
    }
    expect(stored.chess).toHaveLength(3);
    expect(rateLimit).toHaveBeenCalledWith("gameChessCheck", ME);
    expect((await loadChessDeal({ difficulty: "intermediate" })).error).toBeNull();
  }, 120_000);

  it("refuses a game without the player's checkmate, an illegal list and a malformed one", async () => {
    // The computer checkmates a Beginner-strength player at Expert: no clear.
    const lost = play("expert", "b01", "beginner");
    expect(soloOutcome(lost)).toBe("computer");
    // (The level is the deal's: b01 is Beginner, so replaying these moves against Beginner is simply not a mate.)
    expect(await submitChessGame({ dealId: "b01", moves: soloPlayerMoves(lost).join(" "), ticket: await ticketFor("b01") })).toEqual({
      error: "not_solved",
    });
    expect(await submitChessGame({ dealId: "b01", moves: "e2e4 e2e4", ticket: await ticketFor("b01") })).toEqual({ error: "not_solved" });
    expect(await submitChessGame({ dealId: "b01", moves: "e7e5", ticket: await ticketFor("b01") })).toEqual({ error: "not_solved" });
    for (const moves of ["e2e9", "e2e4,e7e5", "e2e4  d2d4", "", "E2E4"]) {
      expect(await submitChessGame({ dealId: "b01", moves, ticket: await ticketFor("b01") }), moves).toEqual({ error: "invalid" });
    }
    expect(await submitChessGame({ dealId: "z01", moves: "e2e4", ticket: "x" })).toEqual({ error: "invalid" });
    const tooMany = Array.from({ length: CHESS_SOLO_MAX_PLAYER_MOVES + 1 }, () => "g1f3").join(" ");
    expect(await submitChessGame({ dealId: "b01", moves: tooMany, ticket: await ticketFor("b01") })).toEqual({ error: "invalid" });
    expect(stored.chess ?? []).toHaveLength(0);
  }, 60_000);

  it("needs this deal's own ticket, for this person and game, issued at least the floor before", async () => {
    const { dealId, moves } = clearOf("beginner");
    const text = moves.join(" ");
    const floor = DEAL_MIN_PLAY_MS + moves.length * DEAL_MS_PER_STEP.chess;
    expect(await submitChessGame({ dealId, moves: text, ticket: await ticketFor(dealId, { ago: floor - 2000 }) })).toEqual({ error: "check_failed" });
    expect(await submitChessGame({ dealId, moves: text, ticket: await ticketFor(dealId, { userId: "cotheruser001" }) })).toEqual({ error: "check_failed" });
    expect(await submitChessGame({ dealId, moves: text, ticket: await ticketFor(dealId, { game: "fourInARow" }) })).toEqual({ error: "check_failed" });
    expect(await submitChessGame({ dealId, moves: text, ticket: await ticketFor("b98") })).toEqual({ error: "check_failed" });
    expect(await submitChessGame({ dealId, moves: text, ticket: `${await ticketFor(dealId)}x` })).toEqual({ error: "check_failed" });
    expect(stored.chess ?? []).toHaveLength(0);
  }, 60_000);

  it("refuses a locked level even with a valid game, and is rate limited", async () => {
    expect(await submitChessGame({ dealId: "i01", moves: "e2e4", ticket: await ticketFor("i01") })).toEqual({ error: "locked" });
    rateLimit.mockResolvedValue(false);
    expect(await submitChessGame({ dealId: "b01", moves: "e2e4", ticket: await ticketFor("b01") })).toEqual({ error: "rate_limited" });
    expect(await loadChessDeal({ difficulty: "beginner" })).toEqual({ error: "rate_limited" });
  });

  it("replays the longest claim (every player move answered at Expert) within a bounded time", async () => {
    stored.chess = ["b01", "b02", "b03", "i01", "i02", "i03"];
    // A long Expert game: the player (Intermediate strength) moves until the game ends or the cap.
    const game = play("expert", "e01", "intermediate");
    const moves = soloPlayerMoves(game);
    // The median of five timed replays: up to two runs slowed by other work on the machine (a full test run of ~490
    // files in parallel, typecheck and lint side by side) don't decide it; the bounds below are unchanged.
    const ticket = await ticketFor("e01");
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const started = performance.now();
      const res = await submitChessGame({ dealId: "e01", moves: moves.join(" "), ticket });
      times.push(performance.now() - started);
      expect(res.error).toBe("not_solved");
    }
    const ms = times.sort((a, b) => a - b)[2];
    // ~23 ms average per Expert answer on the dev machine (~1.4 s for the 60-move cap). Generous bounds so a loaded
    // machine still passes, while staying far inside a serverless function's ~10 s limit.
    expect(ms / Math.max(1, moves.length)).toBeLessThan(120);
    expect(ms).toBeLessThan(7_000);
  }, 180_000);
});
