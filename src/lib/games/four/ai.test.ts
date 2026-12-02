import { describe, expect, it } from "vitest";
import { computerColumn } from "@/lib/games/four/ai";
import { newFourState, playColumn, replayColumns, type FourState, type Player } from "@/lib/games/four/rules";
import { GAME_DIFFICULTIES, type GameDifficulty } from "@/lib/games/progress";

// The built-in computer: always legal, deterministic for a seed and move number (no clocks), takes wins and blocks
// threats at the levels that promise it, and the levels really are in order of strength: in a seeded batch, each
// level beats the one below it far more often than the other way round (both sides playing first half the time).

function state(columns: number[]): FourState {
  const s = replayColumns(columns);
  if (!s) throw new Error("illegal");
  return s;
}

/** One game between two levels; returns the winning level, or null for a draw. */
function match(first: GameDifficulty, second: GameDifficulty, seed: number): 1 | 2 | 0 {
  let s = newFourState();
  while (!s.over) {
    const level = s.toMove === 1 ? first : second;
    s = playColumn(s, computerColumn(level, s.board, s.toMove, seed, s.moves.length))!;
  }
  return s.winner;
}

function batch(strong: GameDifficulty, weak: GameDifficulty, games: number) {
  let strongWins = 0;
  let weakWins = 0;
  for (let g = 0; g < games; g++) {
    const seed = 1000 + g;
    const strongFirst = g % 2 === 0;
    const winner = strongFirst ? match(strong, weak, seed) : match(weak, strong, seed);
    if (winner === 0) continue;
    if ((winner === 1) === strongFirst) strongWins++;
    else weakWins++;
  }
  return { strongWins, weakWins };
}

describe("computer moves", () => {
  it("are always legal and the same every time for the same seed and move number", () => {
    for (const level of GAME_DIFFICULTIES) {
      for (let seed = 1; seed <= 6; seed++) {
        let s = newFourState();
        const first: number[] = [];
        while (!s.over) {
          const c = computerColumn(level, s.board, s.toMove, seed, s.moves.length);
          expect(computerColumn(level, s.board, s.toMove, seed, s.moves.length)).toBe(c);
          const next = playColumn(s, c);
          expect(next, `${level} ${seed}`).not.toBeNull();
          first.push(c);
          s = next!;
        }
        // A replay of the same seed gives the same game.
        let again = newFourState();
        const second: number[] = [];
        while (!again.over) {
          const c = computerColumn(level, again.board, again.toMove, seed, again.moves.length);
          second.push(c);
          again = playColumn(again, c)!;
        }
        expect(second).toEqual(first);
      }
    }
  }, 60_000);

  it("refuses a full board", () => {
    const full = state([5, 1, 0, 4, 3, 4, 1, 3, 3, 3, 3, 4, 2, 1, 5, 5, 2, 1, 4, 6, 6, 5, 3, 0, 2, 5, 1, 4, 1, 0, 4, 6, 0, 0, 5, 2, 0, 6, 2, 2, 6, 6]);
    expect(() => computerColumn("expert", full.board, 1, 1, 42)).toThrow();
  });

  it("takes a win and blocks a threat at Intermediate and Expert", () => {
    // Player 2 (computer) has three across at the bottom (columns 0-2) and can win in 3.
    const win = state([6, 0, 6, 1, 5, 2, 4]);
    // Player 1 to move? No: after 7 moves it is player 2's turn.
    expect(win.toMove).toBe(2);
    for (const level of ["intermediate", "expert"] as const) {
      for (let seed = 1; seed <= 5; seed++) expect(computerColumn(level, win.board, 2, seed, 7)).toBe(3);
    }
    // Player 1 has three in column 4 and threatens the top of it: player 2 must block there.
    const block = state([4, 0, 4, 6, 4]);
    expect(block.toMove).toBe(2);
    for (const level of ["intermediate", "expert"] as const) {
      for (let seed = 1; seed <= 5; seed++) expect(computerColumn(level, block.board, 2 as Player, seed, 5)).toBe(4);
    }
  });

  it("varies between deals at Beginner (random-ish), but never between runs", () => {
    const empty = newFourState();
    const firsts = new Set<number>();
    for (let seed = 1; seed <= 40; seed++) firsts.add(computerColumn("beginner", empty.board, 1, seed, 0));
    expect(firsts.size).toBeGreaterThan(2);
  });
});

describe("strength ordering", () => {
  it("Intermediate beats Beginner in a seeded batch", () => {
    const { strongWins, weakWins } = batch("intermediate", "beginner", 40);
    expect(strongWins).toBeGreaterThanOrEqual(30);
    expect(strongWins).toBeGreaterThan(weakWins * 4);
  });

  it("Expert beats Intermediate in a seeded batch", () => {
    const { strongWins, weakWins } = batch("expert", "intermediate", 20);
    expect(strongWins).toBeGreaterThanOrEqual(13);
    expect(strongWins).toBeGreaterThan(weakWins * 2);
  }, 60_000);

  it("Expert beats Beginner almost always", () => {
    const { strongWins } = batch("expert", "beginner", 10);
    expect(strongWins).toBeGreaterThanOrEqual(9);
  }, 60_000);
});
