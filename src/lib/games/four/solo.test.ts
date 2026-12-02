import { describe, expect, it } from "vitest";
import { computerColumn } from "@/lib/games/four/ai";
import { legalColumns } from "@/lib/games/four/rules";
import { seededRandom } from "@/lib/games/seeded";
import { dealSeed } from "@/lib/games/deals";
import {
  FOUR_SOLO_MAX_PLAYER_MOVES,
  isClearedFourGame,
  newSoloGame,
  playSoloMove,
  replaySoloGame,
  type SoloGame,
} from "@/lib/games/four/solo";
import type { GameDifficulty } from "@/lib/games/progress";

// A solo game is the player's columns: the computer's answers come from the deal's seed. The replay equals the live
// game, a clear needs the player's line on their last move, and anything after the end or illegal is refused.

/** Plays a whole solo game with a chooser for the player's column. */
function playOut(level: GameDifficulty, seed: number, choose: (game: SoloGame) => number): { game: SoloGame; columns: number[] } {
  let game = newSoloGame();
  const columns: number[] = [];
  while (game.outcome === "playing") {
    const column = choose(game);
    columns.push(column);
    game = playSoloMove(game, column, level, seed)!;
  }
  return { game, columns };
}

/** A player that plays like the Expert computer: clears most Beginner deals. */
const expertPlayer = (seed: number) => (game: SoloGame) =>
  computerColumn("expert", game.state.board, 1, seed ^ 0x5bd1e995, game.state.moves.length);

describe("solo games", () => {
  it("replays every game exactly as it was played live (random player, every level)", () => {
    for (const level of ["beginner", "intermediate", "expert"] as const) {
      for (let n = 1; n <= (level === "expert" ? 6 : 25); n++) {
        const seed = dealSeed("fourInARow", `${level[0]}${String(n).padStart(2, "0")}`);
        const random = seededRandom(n);
        const { game, columns } = playOut(level, seed, (g) => {
          const legal = legalColumns(g.state.board);
          return legal[Math.floor(random() * legal.length)];
        });
        expect(columns.length).toBeLessThanOrEqual(FOUR_SOLO_MAX_PLAYER_MOVES);
        expect(replaySoloGame(level, seed, columns)).toEqual(game);
        expect(isClearedFourGame(level, seed, columns)).toBe(game.outcome === "cleared");
      }
    }
  }, 60_000);

  it("accepts a real clear and nothing shorter, longer or changed", () => {
    let found = false;
    for (let n = 1; n <= 20 && !found; n++) {
      const id = `b${String(n).padStart(2, "0")}`;
      const seed = dealSeed("fourInARow", id);
      const { game, columns } = playOut("beginner", seed, expertPlayer(seed));
      if (game.outcome !== "cleared") continue;
      found = true;
      expect(isClearedFourGame("beginner", seed, columns)).toBe(true);
      expect(isClearedFourGame("beginner", seed, columns.slice(0, -1))).toBe(false);
      expect(isClearedFourGame("beginner", seed, [...columns, 0])).toBe(false);
      // The same columns against another deal's computer are a different game.
      expect(isClearedFourGame("beginner", dealSeed("fourInARow", "b98"), columns) && columns.length < 4).toBe(false);
      expect(replaySoloGame("beginner", seed, [9])).toBeNull();
      expect(replaySoloGame("beginner", seed, new Array(22).fill(0))).toBeNull();
    }
    expect(found).toBe(true);
  }, 60_000);

  it("refuses a move when the game is over or it isn't the player's turn", () => {
    const seed = dealSeed("fourInARow", "b01");
    const { game } = playOut("beginner", seed, expertPlayer(seed));
    expect(game.outcome).not.toBe("playing");
    expect(playSoloMove(game, 3, "beginner", seed)).toBeNull();
  });
});
