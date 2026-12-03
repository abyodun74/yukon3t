import { describe, expect, it } from "vitest";
import { chooseBotMove, WT_BOT_VERSION, type WordTilesBotLevel } from "@/lib/games/word-tiles/bot";
import { wordTilesDictionary } from "@/lib/games/word-tiles/dictionary-server";
import { formatMoveList, type WordTilesMove, type WordTilesState } from "@/lib/games/word-tiles/rules";
import {
  WORD_TILES_EN,
  WT_SOLO_MAX_PLAYER_TURNS,
  isClearedWordTilesGame,
  newSoloGame,
  replaySoloWordTiles,
  restoreSoloWordTiles,
  soloComputerTurn,
  soloOutcome,
  soloPlayerMoves,
  soloPlayerTurn,
} from "@/lib/games/word-tiles/solo";
import { createWordTilesSaveStore, restoreWordTilesGame, withWordTilesGame } from "@/lib/games/word-tiles/saved";
import { dealSeed } from "@/lib/games/deals";
import type { StorageLike } from "@/lib/games/device-save";

const dict = wordTilesDictionary();

type Player = "beginner" | "intermediate" | "expert" | "pass";

/** Plays a whole solo game live (the board's way: the player's turn, then the computer's), returning every turn. */
function liveGame(level: WordTilesBotLevel, seed: number, player: Player): { state: WordTilesState; all: WordTilesMove[] } {
  let state = newSoloGame(seed);
  const all: WordTilesMove[] = [];
  while (!state.over) {
    const move: WordTilesMove = player === "pass" ? { kind: "pass" } : chooseBotMove(WORD_TILES_EN, state, dict, player, seed + 99);
    const mine = soloPlayerTurn(state, move, dict, seed);
    if (!mine.ok) throw new Error(mine.error);
    all.push(move);
    state = mine.state;
    if (state.over) break;
    const theirs = soloComputerTurn(state, dict, level, seed);
    if (!theirs) throw new Error("no computer turn");
    all.push(theirs.move);
    state = theirs.state;
  }
  return { state, all };
}

describe("solo Word Tiles", () => {
  it("replays the player's turns to exactly the live game, at every level (fuzz)", () => {
    for (const level of ["beginner", "intermediate", "expert"] as const) {
      for (const [k, player] of (["beginner", "intermediate", "expert"] as const).entries()) {
        const seed = dealSeed("wordTiles", `${level[0]}0${k + 1}`);
        const { state, all } = liveGame(level, seed, player);
        expect(replaySoloWordTiles(level, seed, soloPlayerMoves(all), dict), `${level} vs ${player}`).toEqual(state);
        expect(restoreSoloWordTiles(seed, all)).toEqual(state);
        expect(isClearedWordTilesGame(level, seed, soloPlayerMoves(all), dict)).toBe(soloOutcome(state) === "cleared");
      }
    }
  }, 60_000);

  it("refuses a turn with a word not in the dictionary, a turn after the end and too many turns", () => {
    const seed = dealSeed("wordTiles", "b01");
    const fake: WordTilesMove = { kind: "place", tiles: [{ row: 7, col: 7, letter: "Q", blank: false }, { row: 7, col: 8, letter: "Q", blank: false }] };
    expect(replaySoloWordTiles("beginner", seed, [fake], dict)).toBeNull();
    const { all } = liveGame("beginner", seed, "expert");
    expect(replaySoloWordTiles("beginner", seed, [...soloPlayerMoves(all), { kind: "pass" }], dict)).toBeNull();
    expect(replaySoloWordTiles("beginner", seed, new Array(WT_SOLO_MAX_PLAYER_TURNS + 1).fill({ kind: "pass" }), dict)).toBeNull();
    // An unfinished game is not a clear.
    expect(isClearedWordTilesGame("beginner", seed, soloPlayerMoves(all).slice(0, 3), dict)).toBe(false);
  });

  it("is cleared only when the player finishes with more points", () => {
    let cleared = 0;
    for (let k = 1; k <= 4; k++) {
      const seed = dealSeed("wordTiles", `b0${k}`);
      const { state } = liveGame("beginner", seed, "expert");
      expect(state.over).toBe(true);
      const outcome = soloOutcome(state);
      expect(outcome).toBe(state.scores[0] > state.scores[1] ? "cleared" : state.scores[0] < state.scores[1] ? "computer" : "draw");
      if (outcome === "cleared") cleared++;
    }
    expect(cleared).toBeGreaterThan(0);
  });

  it("replays the longest games well within the server's time (measured)", () => {
    // Worst shapes: a strong player against the Expert (long games, blanks searched to the budget) and a player who only
    // passes (every turn of the game is the computer's search).
    let worst = 0;
    let longest = 0;
    for (const player of ["expert", "pass"] as const) {
      for (let k = 1; k <= 4; k++) {
        const seed = dealSeed("wordTiles", `e0${k}`);
        const { all } = liveGame("expert", seed, player);
        const moves = soloPlayerMoves(all);
        longest = Math.max(longest, moves.length);
        const t = performance.now();
        expect(replaySoloWordTiles("expert", seed, moves, dict)).not.toBeNull();
        worst = Math.max(worst, performance.now() - t);
      }
    }
    expect(longest).toBeLessThanOrEqual(WT_SOLO_MAX_PLAYER_TURNS);
    expect(worst).toBeLessThan(2000);
  }, 60_000);
});

describe("saved games", () => {
  const memory = (): StorageLike & { data: Map<string, string> } => {
    const data = new Map<string, string>();
    return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
  };

  it("keep an unfinished game and restore it by the rules", () => {
    const seed = dealSeed("wordTiles", "b02");
    const { all } = liveGame("beginner", seed, "intermediate");
    const part = all.slice(0, 6);
    const now = Date.now();
    const saved = { dealId: "b02", ticket: "t", receivedAt: now, bot: WT_BOT_VERSION, moves: formatMoveList(part) };
    const restored = restoreWordTilesGame(saved, "beginner", now);
    expect(restored?.state).toEqual(restoreSoloWordTiles(seed, part));
    const storage = memory();
    const store = createWordTilesSaveStore(() => storage);
    store.write("k", withWordTilesGame(null, "beginner", saved));
    expect(store.read("k")?.levels.beginner).toEqual(saved);
  });

  it("drop tampered, other-version, other-level, expired and lost games", () => {
    const seed = dealSeed("wordTiles", "b03");
    const { all, state } = liveGame("beginner", seed, "pass");
    const now = Date.now();
    const base = { dealId: "b03", ticket: "t", receivedAt: now, bot: WT_BOT_VERSION, moves: formatMoveList(all.slice(0, 4)) };
    expect(restoreWordTilesGame(base, "beginner", now)).not.toBeNull();
    expect(restoreWordTilesGame({ ...base, bot: WT_BOT_VERSION + 1 }, "beginner", now)).toBeNull();
    expect(restoreWordTilesGame(base, "expert", now)).toBeNull();
    expect(restoreWordTilesGame({ ...base, receivedAt: now - 8 * 24 * 3600 * 1000 }, "beginner", now)).toBeNull();
    expect(restoreWordTilesGame({ ...base, moves: "P77Q78Q" }, "beginner", now)).toBeNull();
    expect(restoreWordTilesGame({ ...base, moves: "nonsense" }, "beginner", now)).toBeNull();
    // A game the computer took (the player only passed) is not kept.
    if (soloOutcome(state) !== "cleared") {
      expect(restoreWordTilesGame({ ...base, moves: formatMoveList(all) }, "beginner", now)).toBeNull();
    }
  });
});
