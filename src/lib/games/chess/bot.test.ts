import { describe, expect, it } from "vitest";
import { CHESS_BOT_LEVELS, botMoveAfter, chooseBotMove, evaluate, type ChessBotLevel } from "@/lib/games/chess/bot";
import { Position, moveToUci } from "@/lib/games/chess/engine";
import { newChessGame, playUci, type ChessGame } from "@/lib/games/chess/rules";

// The built-in chess computer: always legal, deterministic for a level, position, seed and move number (it never
// reads a clock: its effort is a node budget, which it respects), takes a mate in one at the levels that look ahead,
// and the levels really are in order of strength in a seeded batch (each side White half the time). A game that runs
// past the batch's length is decided by material (3+ pawns ahead), as a stand-in for a finish.

const LEVELS: ChessBotLevel[] = ["beginner", "intermediate", "expert"];

function material(game: ChessGame): number {
  const value = [0, 1, 3, 3, 5, 9, 0];
  let total = 0;
  for (let sq = 0; sq < 128; sq++) {
    if (sq & 0x88) continue;
    const p = game.position.board[sq];
    if (p) total += (p & 8 ? -1 : 1) * value[p & 7];
  }
  return total;
}

/** One game between two levels: 1 White took it, -1 Black, 0 neither. */
function botGame(white: ChessBotLevel, black: ChessBotLevel, seed: number, maxPlies: number): number {
  const game = newChessGame();
  while (!game.status.over && game.moves.length < maxPlies) {
    const level = game.position.turn === 0 ? white : black;
    const choice = chooseBotMove(game.position, level, seed, game.moves.length)!;
    expect(playUci(game, moveToUci(choice.move))).not.toBeNull();
  }
  if (game.status.over) return game.status.winner === null ? 0 : game.status.winner === 0 ? 1 : -1;
  const m = material(game);
  return m >= 3 ? 1 : m <= -3 ? -1 : 0;
}

function batch(strong: ChessBotLevel, weak: ChessBotLevel, games: number, maxPlies: number) {
  let strongWins = 0;
  let weakWins = 0;
  for (let g = 0; g < games; g++) {
    const strongWhite = g % 2 === 0;
    const r = strongWhite ? botGame(strong, weak, 500 + g, maxPlies) : -botGame(weak, strong, 500 + g, maxPlies);
    if (r > 0) strongWins++;
    else if (r < 0) weakWins++;
  }
  return { strongWins, weakWins };
}

describe("computer moves", () => {
  it("is deterministic and legal at every level", { timeout: 30_000 }, () => {
    const history = ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4"];
    for (const level of LEVELS) {
      const a = botMoveAfter(history, level, 42);
      expect(a, level).toBe(botMoveAfter(history, level, 42));
      const pos = Position.start();
      const game = newChessGame();
      for (const m of history) playUci(game, m);
      expect(game.position.legalMoves().map(moveToUci)).toContain(a);
      expect(pos.fen()).toBe(Position.start().fen());
    }
  });

  it("leaves the position exactly as it found it", () => {
    const game = newChessGame();
    for (const m of ["d2d4", "d7d5", "c2c4", "e7e6"]) playUci(game, m);
    const before = { fen: game.position.fen(), keys: [...game.position.keys] };
    for (const level of LEVELS) chooseBotMove(game.position, level, 7, game.moves.length);
    expect(game.position.fen()).toBe(before.fen);
    expect(game.position.keys).toEqual(before.keys);
  });

  it("varies with the deal's seed (Beginner especially)", () => {
    const answers = new Set<string | null>();
    for (let seed = 1; seed <= 12; seed++) answers.add(botMoveAfter(["e2e4"], "beginner", seed));
    expect(answers.size).toBeGreaterThan(2);
  });

  it("stays within its node budget (no clock)", { timeout: 30_000 }, () => {
    const game = newChessGame();
    for (const m of ["e2e4", "e7e5", "g1f3", "b8c6", "f1b5", "a7a6", "b5a4", "g8f6", "e1g1"]) playUci(game, m);
    for (const level of LEVELS) {
      const choice = chooseBotMove(game.position, level, 3, game.moves.length)!;
      // One node past the budget is where an iteration notices and stops (depth 1 always completes).
      expect(choice.nodes, level).toBeLessThanOrEqual(Math.max(CHESS_BOT_LEVELS[level].nodeBudget + 1, 2000));
    }
  });

  it("takes a mate in one when it looks ahead", { timeout: 30_000 }, () => {
    // White: Ra8#. Black (to move in the second): ...Qh4#-like back rank: Re1#.
    expect(botMoveAfterFen("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1", "intermediate")).toBe("a1a8");
    expect(botMoveAfterFen("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1", "expert")).toBe("a1a8");
    expect(botMoveAfterFen("4r1k1/8/8/8/8/8/5PPP/6K1 b - - 0 1", "expert")).toBe("e8e1");
    // And sees one coming at Expert: the only defence against Ra8# is to make luft or cover the back rank.
    const defence = botMoveAfterFen("6k1/5ppp/8/8/8/8/5PPP/R5K1 b - - 0 1", "expert");
    expect(["f7f6", "g7g6", "h7h6", "f7f5", "g7g5", "h7h5", "g8f8"]).toContain(defence);
  });

  it("scores from the side to move", () => {
    const up = Position.fromFen("4k3/8/8/8/8/8/8/Q3K3 w - - 0 1")!;
    expect(evaluate(up)).toBeGreaterThan(500);
    const down = Position.fromFen("4k3/8/8/8/8/8/8/Q3K3 b - - 0 1")!;
    expect(evaluate(down)).toBeLessThan(-500);
  });
});

function botMoveAfterFen(fen: string, level: ChessBotLevel): string | null {
  const pos = Position.fromFen(fen)!;
  const choice = chooseBotMove(pos, level, 11, 0);
  return choice ? moveToUci(choice.move) : null;
}

describe("strength order", () => {
  it("Intermediate beats Beginner in a seeded batch", { timeout: 60_000 }, () => {
    const { strongWins, weakWins } = batch("intermediate", "beginner", 8, 160);
    expect(strongWins).toBeGreaterThanOrEqual(7);
    expect(weakWins).toBe(0);
  });

  it("Expert beats Intermediate in a seeded batch", { timeout: 120_000 }, () => {
    const { strongWins, weakWins } = batch("expert", "intermediate", 4, 140);
    expect(strongWins).toBeGreaterThanOrEqual(3);
    expect(weakWins).toBe(0);
  });

  it("Expert beats Beginner", { timeout: 60_000 }, () => {
    const { strongWins, weakWins } = batch("expert", "beginner", 2, 160);
    expect(strongWins).toBe(2);
    expect(weakWins).toBe(0);
  });
});
