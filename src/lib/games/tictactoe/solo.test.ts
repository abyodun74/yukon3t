import { describe, expect, it } from "vitest";
import { seededRandom } from "@/lib/games/seeded";
import { searchCell } from "@/lib/games/tictactoe/ai";
import { emptyCells } from "@/lib/games/tictactoe/rules";
import {
  TTT_SOLO_MAX_PLAYER_MOVES,
  TTT_SOLO_PLAYER,
  isClearedTicTacToeGame,
  newTttSoloGame,
  playTttSoloMove,
  replayTttSoloGame,
  tttSoloComputerStep,
  tttSoloMaxPlayerMoves,
  tttSoloPlayerCells,
  tttSoloPlayerStep,
  type TttSoloGame,
} from "@/lib/games/tictactoe/solo";

const LEVELS = ["beginner", "intermediate", "expert"] as const;

function randomGame(level: (typeof LEVELS)[number], seed: number, pickSeed: number): TttSoloGame {
  const random = seededRandom(pickSeed);
  let game = newTttSoloGame(level);
  while (game.outcome === "playing") {
    const empty = emptyCells(game.state.board);
    game = playTttSoloMove(game, empty[Math.floor(random() * empty.length)], level, seed)!;
  }
  return game;
}

describe("solo Tic-Tac-Toe", () => {
  it("caps the player's squares at half the board, rounded up", () => {
    expect(tttSoloMaxPlayerMoves("beginner")).toBe(5);
    expect(tttSoloMaxPlayerMoves("intermediate")).toBe(8);
    expect(tttSoloMaxPlayerMoves("expert")).toBe(13);
    expect(TTT_SOLO_MAX_PLAYER_MOVES).toBe(13);
  });

  it("answers each move with the computer's, and the two halves equal the whole", () => {
    const game = newTttSoloGame("beginner");
    const afterPlayer = tttSoloPlayerStep(game, 4)!;
    expect(afterPlayer.state.moves).toEqual([4]);
    expect(tttSoloPlayerStep(afterPlayer, 0)).toBeNull();
    const afterComputer = tttSoloComputerStep(afterPlayer, "beginner", 5)!;
    expect(afterComputer).toEqual(playTttSoloMove(game, 4, "beginner", 5));
    expect(tttSoloComputerStep(afterComputer, "beginner", 5)).toBeNull();
  });

  it("replays every random game exactly, and accepts a clear only when the player made the line", () => {
    for (const level of LEVELS) {
      for (let g = 0; g < 40; g++) {
        const seed = 77 + g;
        const game = randomGame(level, seed, 5000 + g);
        const cells = tttSoloPlayerCells(game.state);
        expect(replayTttSoloGame(level, seed, cells)).toEqual(game);
        expect(isClearedTicTacToeGame(level, seed, cells)).toBe(game.outcome === "cleared");
      }
    }
  }, 120_000);

  it("refuses illegal lists: a taken square, a move after the end, too many squares, a square off the board", () => {
    const game = randomGame("beginner", 3, 11);
    const cells = tttSoloPlayerCells(game.state);
    const spare = emptyCells(game.state.board);
    if (spare.length > 0) expect(replayTttSoloGame("beginner", 3, [...cells, spare[0]])).toBeNull();
    expect(replayTttSoloGame("beginner", 3, [4, 4])).toBeNull();
    expect(replayTttSoloGame("beginner", 3, [9])).toBeNull();
    expect(replayTttSoloGame("beginner", 3, [0, 1, 2, 3, 4, 5])).toBeNull();
    expect(isClearedTicTacToeGame("beginner", 3, [])).toBe(false);
  });

  it("can be cleared at every level, and a clear replays from the player's squares alone", () => {
    for (const level of ["beginner", "intermediate"] as const) {
      let cleared = false;
      for (let g = 0; g < 400 && !cleared; g++) cleared = randomGame(level, g, 90_000 + g).outcome === "cleared";
      expect(cleared, level).toBe(true);
    }
    // Expert: a player who looks two moves ahead clears some deal.
    let cells: number[] | null = null;
    let seed = 0;
    for (; seed < 60 && !cells; seed++) {
      const random = seededRandom(31_000 + seed);
      let game = newTttSoloGame("expert");
      while (game.outcome === "playing") {
        const cell =
          game.state.moves.length === 0 ? 12 : searchCell([...game.state.board], game.state.variant, TTT_SOLO_PLAYER, random, { maxDepth: 2, nodes: 20_000 });
        game = playTttSoloMove(game, cell, "expert", seed)!;
      }
      if (game.outcome === "cleared") cells = tttSoloPlayerCells(game.state);
    }
    expect(cells).not.toBeNull();
    expect(isClearedTicTacToeGame("expert", seed - 1, cells!)).toBe(true);
  }, 300_000);
});
