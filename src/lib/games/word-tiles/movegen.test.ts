import { describe, expect, it } from "vitest";
import { generateMoves } from "@/lib/games/word-tiles/movegen";
import { ENGLISH_TILES, BLANK, type TileSet } from "@/lib/games/word-tiles/language";
import { PREMIUM, WORD_TILES_LAYOUT, makeLayout } from "@/lib/games/word-tiles/layout";
import {
  checkPlacement,
  formatMove,
  newWordTilesGame,
  playWordTilesMove,
  seededWordTilesRandom,
  type Placement,
  type WordTilesGame,
  type WordTilesState,
} from "@/lib/games/word-tiles/rules";
import { wordTilesDictionary } from "@/lib/games/word-tiles/dictionary-server";
import { seededRandom } from "@/lib/games/seeded";

// The move generator is complete and exact: on small boards, the set of moves it finds equals the set a brute-force
// search over every line, every span and every arrangement of rack tiles accepts through the rules' own checker
// (rules.ts checkPlacement), and every generated move's points equal the checker's.

const dict = wordTilesDictionary();

const small: WordTilesGame = {
  tiles: ENGLISH_TILES,
  layout: makeLayout(7, [
    [0, 0, PREMIUM.tripleWord],
    [0, 2, PREMIUM.doubleLetter],
    [1, 1, PREMIUM.doubleWord],
    [1, 3, PREMIUM.tripleLetter],
    [2, 2, PREMIUM.doubleLetter],
  ]),
};

function permutations(tiles: string[], k: number): string[][] {
  if (k === 0) return [[]];
  const out: string[][] = [];
  const used = new Set<string>();
  for (let i = 0; i < tiles.length; i++) {
    if (used.has(tiles[i])) continue;
    used.add(tiles[i]);
    const rest = [...tiles.slice(0, i), ...tiles.slice(i + 1)];
    for (const p of permutations(rest, k - 1)) out.push([tiles[i], ...p]);
  }
  return out;
}

/** Every legal placement, by brute force through checkPlacement. Keyed by token, with its score. */
function bruteForce(game: WordTilesGame, state: WordTilesState, blankLetters: string): Map<string, number> {
  const n = game.layout.size;
  const rack = [...state.racks[state.toMove]];
  const out = new Map<string, number>();
  for (const horizontal of [true, false]) {
    for (let line = 0; line < n; line++) {
      for (let s = 0; s < n; s++) {
        for (let e = s; e < n; e++) {
          const empties: [number, number][] = [];
          for (let pos = s; pos <= e; pos++) {
            const [r, c] = horizontal ? [line, pos] : [pos, line];
            if (!state.board[r * n + c]) empties.push([r, c]);
          }
          if (empties.length === 0 || empties.length > rack.length) continue;
          for (const perm of permutations(rack, empties.length)) {
            // Each blank in the arrangement tries every letter of `blankLetters`.
            let choices: Placement[][] = [[]];
            perm.forEach((tile, k) => {
              const [row, col] = empties[k];
              const letters = tile === BLANK ? [...blankLetters] : [tile];
              choices = choices.flatMap((sofar) => letters.map((letter) => [...sofar, { row, col, letter, blank: tile === BLANK }]));
            });
            for (const tiles of choices) {
              const check = checkPlacement(game, state, tiles, dict);
              if (check.ok) out.set(formatMove({ kind: "place", tiles }), check.score);
            }
          }
        }
      }
    }
  }
  return out;
}

function generated(game: WordTilesGame, state: WordTilesState, blankLetters?: string): Map<string, number> {
  const { moves, complete } = generateMoves(game, state.board, state.racks[state.toMove], dict, 10_000_000);
  expect(complete).toBe(true);
  const out = new Map<string, number>();
  for (const m of moves) {
    const key = formatMove({ kind: "place", tiles: m.tiles });
    expect(out.has(key), `duplicate ${key}`).toBe(false);
    out.set(key, m.score);
  }
  if (blankLetters === undefined) return out;
  // The brute force only tries a few letters for a blank: compare on those.
  return new Map([...out].filter(([key]) => [...key.slice(1)].every((ch, i) => i % 3 !== 2 || ch === ch.toUpperCase() || blankLetters.includes(ch.toUpperCase()))));
}

function withRack(state: WordTilesState, rack: string): WordTilesState {
  const racks: [string, string] = [...state.racks];
  racks[state.toMove] = rack;
  return { ...state, racks };
}

describe("move generator vs brute force on a 7 x 7 board", () => {
  it("finds exactly every first move, with the checker's points", () => {
    const state = withRack(newWordTilesGame(small, seededWordTilesRandom(1)), "CATS");
    const brute = bruteForce(small, state, "");
    expect(brute.size).toBeGreaterThan(10);
    expect(generated(small, state)).toEqual(brute);
  });

  it("matches brute force through a seeded series of positions, blanks included", () => {
    const random = seededRandom(20261202);
    let checked = 0;
    let found = 0;
    for (let game = 0; game < 6; game++) {
      let state = newWordTilesGame(small, seededWordTilesRandom(100 + game));
      for (let turn = 0; turn < 8 && !state.over; turn++) {
        // A short rack keeps the brute force small; one game in three carries a blank.
        const rack = state.racks[state.toMove].replace(/\?/g, "").slice(0, 4) + (game % 3 === 0 && turn % 2 === 0 ? BLANK : "");
        const probe = withRack(state, rack.slice(0, 4));
        const blankLetters = "AEST";
        const brute = bruteForce(small, probe, blankLetters);
        expect(generated(small, probe, blankLetters), `game ${game} turn ${turn}`).toEqual(brute);
        checked++;
        found += brute.size;
        // Move on with a random legal move of the real rack (or a pass).
        const { moves } = generateMoves(small, state.board, state.racks[state.toMove], dict);
        const pick = moves.length > 0 ? moves[Math.floor(random() * moves.length)] : null;
        const out = playWordTilesMove(small, state, pick ? { kind: "place", tiles: pick.tiles } : { kind: "pass" }, dict, seededWordTilesRandom(100 + game));
        expect(out.ok).toBe(true);
        if (out.ok) state = out.state;
      }
    }
    expect(checked).toBeGreaterThan(20);
    expect(found).toBeGreaterThan(500);
  }, 60_000);
});

describe("move generator on the full board", () => {
  const full: WordTilesGame = { tiles: ENGLISH_TILES as TileSet, layout: WORD_TILES_LAYOUT };

  it("only produces moves the rules accept, with the same points, and stops at its budget deterministically", () => {
    let state = newWordTilesGame(full, seededWordTilesRandom(7));
    for (let turn = 0; turn < 10 && !state.over; turn++) {
      const { moves } = generateMoves(full, state.board, state.racks[state.toMove], dict);
      for (const m of moves.slice(0, 400)) {
        const check = checkPlacement(full, state, m.tiles, dict);
        expect(check.ok && check.score, formatMove({ kind: "place", tiles: m.tiles })).toBe(m.score);
      }
      const best = [...moves].sort((a, b) => b.score - a.score)[0];
      const out = playWordTilesMove(full, state, best ? { kind: "place", tiles: best.tiles } : { kind: "pass" }, dict, seededWordTilesRandom(7));
      if (!out.ok) throw new Error(out.error);
      state = out.state;
    }
    const a = generateMoves(full, state.board, "??ESTRA", dict, 5000);
    const b = generateMoves(full, state.board, "??ESTRA", dict, 5000);
    expect(a.complete).toBe(false);
    expect(a.moves).toEqual(b.moves);
    expect(a.examined).toBe(b.examined);
  });
});
