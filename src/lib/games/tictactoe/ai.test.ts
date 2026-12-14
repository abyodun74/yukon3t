import { describe, expect, it } from "vitest";
import type { GameDifficulty } from "@/lib/games/progress";
import { seededRandom } from "@/lib/games/seeded";
import { TTT_EXPERT_SEARCH, computerCell, searchCell, winningCells } from "@/lib/games/tictactoe/ai";
import { TTT_VARIANTS, newTttState, playCell, replayCells, type TttState, type TttVariant } from "@/lib/games/tictactoe/rules";

// The computer opponent: always legal, deterministic for a deal and move number, each level clearly stronger than the
// one below, never losing 3x3 at Expert, and still beatable at Expert (a searching player wins some deals).

type Side = (state: TttState, ply: number) => number;

const computer =
  (level: GameDifficulty, seed: number): Side =>
  (state, ply) =>
    computerCell(level, state.variant, state.board, state.toMove, seed, ply);

function play(variant: TttVariant, x: Side, o: Side): TttState {
  let state = newTttState(variant);
  while (!state.over) {
    const side = state.toMove === 1 ? x : o;
    const next = playCell(state, side(state, state.moves.length));
    if (!next) throw new Error("illegal move");
    state = next;
  }
  return state;
}

/** strong vs weak over `games` seeds, who moves first alternating: [strong's lines, weak's lines]. */
function series(variant: TttVariant, strong: GameDifficulty, weak: GameDifficulty, games: number, base: number): [number, number] {
  let s = 0;
  let w = 0;
  for (let g = 0; g < games; g++) {
    const seed = base + g;
    const strongFirst = g % 2 === 0;
    const end = strongFirst
      ? play(variant, computer(strong, seed), computer(weak, seed + 7))
      : play(variant, computer(weak, seed + 7), computer(strong, seed));
    if (end.winner === 0) continue;
    if ((end.winner === 1) === strongFirst) s++;
    else w++;
  }
  return [s, w];
}

/** How many of `games` deals a searching player (moving first, varied openings) makes a line in against `level`. */
function searcherLines(level: GameDifficulty, depth: number, games: number): number {
  const v = TTT_VARIANTS.expert;
  const openings = [6, 7, 8, 11, 12, 13, 16, 17, 18];
  let lines = 0;
  for (let g = 0; g < games; g++) {
    const random = seededRandom(9000 + g);
    const player: Side = (state, ply) =>
      ply === 0 ? openings[g % openings.length] : searchCell([...state.board], v, 1, random, { maxDepth: depth, nodes: 20_000 });
    if (play(v, player, computer(level, 700 + g)).winner === 1) lines++;
  }
  return lines;
}

describe("Tic-Tac-Toe computer", () => {
  it("is deterministic for the deal's seed and the move number", () => {
    const state = replayCells(TTT_VARIANTS.expert, [12, 6, 13])!;
    for (const level of ["beginner", "intermediate", "expert"] as const) {
      const a = computerCell(level, state.variant, state.board, 2, 42, 3);
      expect(computerCell(level, state.variant, state.board, 2, 42, 3)).toBe(a);
      expect(state.board[a]).toBe(0);
    }
  });

  it("only ever plays legal squares (full games at every level and board)", () => {
    for (const level of ["beginner", "intermediate", "expert"] as const) {
      for (const variant of Object.values(TTT_VARIANTS)) {
        for (let seed = 0; seed < 3; seed++) expect(() => play(variant, computer(level, seed), computer(level, seed + 1))).not.toThrow();
      }
    }
  }, 60_000);

  it("takes a line it can make, and blocks a single threat (Intermediate and Expert)", () => {
    const v = TTT_VARIANTS.beginner;
    // X: 0, 1, 8; O: 4, 5. O can make a line at 3 (and X threatens 2): O takes its own line.
    const s = replayCells(v, [0, 4, 1, 5, 8])!;
    expect(winningCells([...s.board], v, 2)).toContain(3);
    expect(computerCell("intermediate", v, s.board, 2, 1, 5)).toBe(3);
    expect(computerCell("expert", v, s.board, 2, 1, 5)).toBe(3);
    // X: 0, 1 threatens 2.
    const block = replayCells(v, [0, 4, 1])!;
    expect(computerCell("intermediate", v, block.board, 2, 3, 3)).toBe(2);
    expect(computerCell("expert", v, block.board, 2, 3, 3)).toBe(2);
  });

  it("gets stronger level by level on the Expert board", () => {
    // Intermediate beats Beginner almost every time.
    const [ib, bi] = series(TTT_VARIANTS.expert, "intermediate", "beginner", 30, 100);
    expect(ib).toBeGreaterThanOrEqual(25);
    expect(bi).toBe(0);
    // Against the same searching player (moving first, as in a solo game), each level gives up fewer lines than the one
    // below it, and Expert still gives up some.
    const beginner = searcherLines("beginner", 2, 20);
    const intermediate = searcherLines("intermediate", 4, 40);
    const expert = searcherLines("expert", 4, 40);
    expect(beginner).toBe(20);
    expect(intermediate).toBeGreaterThanOrEqual(20);
    expect(expert).toBeGreaterThanOrEqual(1);
    expect(intermediate).toBeGreaterThan(expert * 3);
  }, 300_000);

  it("never loses 3x3 at Expert", () => {
    const v = TTT_VARIANTS.beginner;
    for (let seed = 0; seed < 30; seed++) {
      const random = seededRandom(seed);
      const randomSide: Side = (state) => {
        const empty = state.board.flatMap((m, i) => (m === 0 ? [i] : []));
        return empty[Math.floor(random() * empty.length)];
      };
      expect(play(v, randomSide, computer("expert", seed)).winner).not.toBe(1);
      expect(play(v, computer("expert", seed), randomSide).winner).not.toBe(2);
    }
  });

  it("can be beaten at Expert even by a player who looks only two moves ahead", () => {
    expect(searcherLines("expert", 2, 40)).toBeGreaterThanOrEqual(1);
    expect(TTT_EXPERT_SEARCH.maxDepth).toBe(4);
  }, 300_000);
});
