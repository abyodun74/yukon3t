import { describe, expect, it } from "vitest";
import { ENGLISH_TILES, fullBag, rackValue, tileValue } from "@/lib/games/word-tiles/language";
import { PREMIUM, WORD_TILES_LAYOUT } from "@/lib/games/word-tiles/layout";
import {
  WT_MAX_SCORELESS_TURNS,
  boardFromPublicMoves,
  checkPlacement,
  formatMove,
  formatMoveList,
  newWordTilesGame,
  parseMove,
  parseMoveList,
  playWordTilesMove,
  publicMoveList,
  replayWordTiles,
  seededWordTilesRandom,
  type Placement,
  type WordTilesGame,
  type WordTilesMove,
  type WordTilesState,
} from "@/lib/games/word-tiles/rules";
import { wordTilesDictionary } from "@/lib/games/word-tiles/dictionary-server";
import { generateMoves } from "@/lib/games/word-tiles/movegen";

const dict = wordTilesDictionary();
const game: WordTilesGame = { tiles: ENGLISH_TILES, layout: WORD_TILES_LAYOUT };
const N = 15;
const random = seededWordTilesRandom(42);

/** A state with the given racks and words already on the board (written straight onto it). */
function position(racks: [string, string], words: { row: number; col: number; word: string; down?: boolean }[] = [], bag?: string): WordTilesState {
  const s = newWordTilesGame(game, random);
  const board = s.board.slice();
  for (const w of words) {
    [...w.word].forEach((ch, k) => {
      const r = w.down ? w.row + k : w.row;
      const c = w.down ? w.col : w.col + k;
      board[r * N + c] = { letter: ch.toUpperCase(), blank: ch !== ch.toUpperCase() };
    });
  }
  return { ...s, board, racks, bag: bag ?? s.bag };
}

const tiles = (row: number, col: number, word: string, down = false): Placement[] =>
  [...word].map((ch, k) => ({
    row: down ? row + k : row,
    col: down ? col : col + k,
    letter: ch.toUpperCase(),
    blank: ch !== ch.toUpperCase(),
  }));

const v = (letter: string) => tileValue(ENGLISH_TILES, letter);

describe("our own tile set and board", () => {
  it("is 100 tiles with 2 blanks, the documented counts and values, face value 199", () => {
    expect(fullBag(ENGLISH_TILES)).toHaveLength(100);
    expect([...fullBag(ENGLISH_TILES)].filter((t) => t === "?")).toHaveLength(2);
    expect(rackValue(ENGLISH_TILES, fullBag(ENGLISH_TILES))).toBe(199);
    expect(ENGLISH_TILES.counts.join(",")).toBe("8,2,3,4,11,2,2,3,7,1,1,5,3,6,7,3,1,7,5,6,3,2,2,1,2,1");
    expect(ENGLISH_TILES.values.join(",")).toBe("1,4,3,2,1,4,3,3,1,9,6,1,3,1,1,3,9,1,1,1,2,5,4,7,4,8");
    expect(ENGLISH_TILES.fullRackBonus).toBe(40);
  });

  it("has a 15 x 15 board, the start in the middle with no multiplier, premiums the same from every side", () => {
    const p = WORD_TILES_LAYOUT.premium;
    expect(WORD_TILES_LAYOUT.size).toBe(15);
    expect(WORD_TILES_LAYOUT.start).toBe(7 * 15 + 7);
    expect(p[WORD_TILES_LAYOUT.start]).toBe(PREMIUM.start);
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const here = p[r * N + c];
        expect(p[c * N + r]).toBe(here);
        expect(p[(N - 1 - r) * N + c]).toBe(here);
        expect(p[r * N + (N - 1 - c)]).toBe(here);
      }
    }
    const count = (kind: number) => [...p].filter((x) => x === kind).length;
    expect([count(PREMIUM.doubleLetter), count(PREMIUM.tripleLetter), count(PREMIUM.doubleWord), count(PREMIUM.tripleWord)]).toEqual([
      24, 16, 12, 8,
    ]);
    // Our own pattern: double-word corners, triple-word squares four in along the edges.
    expect(p[0]).toBe(PREMIUM.doubleWord);
    expect(p[4]).toBe(PREMIUM.tripleWord);
    expect(p[7]).toBe(PREMIUM.tripleLetter);
  });
});

describe("the bag", () => {
  it("is the same for the same seed and different for another, and deals 7 + 7", () => {
    const a = newWordTilesGame(game, seededWordTilesRandom(7));
    const b = newWordTilesGame(game, seededWordTilesRandom(7));
    const c = newWordTilesGame(game, seededWordTilesRandom(8));
    expect(a.racks).toEqual(b.racks);
    expect(a.bag).toBe(b.bag);
    expect(a.bag).not.toBe(c.bag);
    expect(a.racks[0]).toHaveLength(7);
    expect(a.racks[1]).toHaveLength(7);
    expect(a.bag).toHaveLength(86);
    expect([...a.racks[0], ...a.racks[1], ...a.bag].sort().join("")).toBe([...fullBag(ENGLISH_TILES)].sort().join(""));
  });
});

describe("placing tiles", () => {
  it("needs the first move on the start square with at least two tiles", () => {
    const s = position(["CATSXYZ", "AEIOUAE"]);
    expect(checkPlacement(game, s, tiles(0, 0, "CAT"), dict)).toMatchObject({ ok: false, error: "first_on_start" });
    expect(checkPlacement(game, s, tiles(7, 7, "C"), dict)).toMatchObject({ ok: false, error: "first_too_short" });
    const ok = checkPlacement(game, s, tiles(7, 6, "CAT"), dict);
    expect(ok).toMatchObject({ ok: true, score: v("C") + v("A") + v("T") });
  });

  it("refuses off-board, occupied, duplicate, not in rack, not in line, gaps and unconnected tiles", () => {
    const s = position(["CATSDOG", "AEIOUAE"], [{ row: 7, col: 6, word: "CAT" }]);
    expect(checkPlacement(game, s, [{ row: 15, col: 0, letter: "A", blank: false }], dict)).toMatchObject({ error: "off_board" });
    expect(checkPlacement(game, s, tiles(7, 7, "A"), dict)).toMatchObject({ error: "occupied" });
    expect(checkPlacement(game, s, [...tiles(8, 6, "D"), ...tiles(8, 6, "D")], dict)).toMatchObject({ error: "duplicate" });
    expect(checkPlacement(game, s, tiles(8, 6, "Z"), dict)).toMatchObject({ error: "not_in_rack" });
    expect(checkPlacement(game, s, [...tiles(8, 6, "D"), ...tiles(9, 7, "O")], dict)).toMatchObject({ error: "not_in_line" });
    expect(checkPlacement(game, s, [...tiles(8, 6, "D"), ...tiles(8, 8, "G")], dict)).toMatchObject({ error: "gap" });
    expect(checkPlacement(game, s, tiles(1, 1, "DOG"), dict)).toMatchObject({ error: "not_connected" });
  });

  it("refuses a word that isn't in the dictionary, naming it, and leaves the turn with the player", () => {
    const s = position(["XQZCATS", "AEIOUAE"]);
    const out = playWordTilesMove(game, s, { kind: "place", tiles: tiles(7, 7, "QXZ") }, dict, random);
    expect(out).toMatchObject({ ok: false, error: "not_words", badWords: ["QXZ"] });
  });

  it("checks every crossing word and adds them all up", () => {
    // TO across from the start; OX placed under it forms OX across and TO / OX down.
    const s = position(["OXQZJKV", "AEIOUAE"], [{ row: 7, col: 7, word: "TO" }]);
    const lm = (r: number, c: number) => {
      const sq = WORD_TILES_LAYOUT.premium[r * N + c];
      return sq === PREMIUM.doubleLetter ? 2 : sq === PREMIUM.tripleLetter ? 3 : 1;
    };
    const wm = (r: number, c: number) => {
      const sq = WORD_TILES_LAYOUT.premium[r * N + c];
      return sq === PREMIUM.doubleWord ? 2 : sq === PREMIUM.tripleWord ? 3 : 1;
    };
    const o = v("O") * lm(8, 7);
    const x = v("X") * lm(8, 8);
    const across = (o + x) * wm(8, 7) * wm(8, 8);
    const down1 = (v("T") + o) * wm(8, 7);
    const down2 = (v("O") + x) * wm(8, 8);
    const out = checkPlacement(game, s, tiles(8, 7, "OX"), dict);
    expect(out.ok && out.words.map((w) => w.word)).toEqual(["OX", "TO", "OX"]);
    expect(out).toMatchObject({ ok: true, score: across + down1 + down2 });
    // A crossing word that isn't one refuses the whole move.
    expect(checkPlacement(game, { ...s, racks: ["QZOJKVX", "AEIOUAE"] }, tiles(8, 7, "Q"), dict)).toMatchObject({ ok: false, error: "not_words" });
  });

  it("counts a letter premium and a word premium under new tiles only, once", () => {
    expect(WORD_TILES_LAYOUT.premium[4 * N + 7]).toBe(PREMIUM.doubleLetter);
    expect(WORD_TILES_LAYOUT.premium[2 * N + 7]).toBe(PREMIUM.doubleWord);
    const s = position(["STRANGE", "AEIOUAE"]);
    // GRANTS down column 7 from row 2 to row 7: G on 2W (row 2), A on 2L (row 4).
    const first = checkPlacement(game, s, tiles(2, 7, "GRANTS", true), dict);
    const base = v("G") + v("R") + v("A") * 2 + v("N") + v("T") + v("S");
    expect(first).toMatchObject({ ok: true, score: base * 2 });
    const after = playWordTilesMove(game, s, { kind: "place", tiles: tiles(2, 7, "GRANTS", true) }, dict, random);
    if (!after.ok) throw new Error(after.error);
    // A later word through the 2W square (GO, with O beside the G) pays no premium for it any more.
    const st2 = { ...after.state, racks: ["OXYZQJK", after.state.racks[1]] as [string, string], toMove: 0 as const };
    const go = checkPlacement(game, st2, tiles(2, 8, "O"), dict);
    // GO: G already on the 2W square (no premium again), O on a plain square.
    expect(WORD_TILES_LAYOUT.premium[2 * N + 8]).toBe(PREMIUM.none);
    expect(go).toMatchObject({ ok: true, score: v("G") + v("O") });
  });

  it("scores a blank as 0, even on a letter premium", () => {
    const s = position(["?AT?XYZ", "AEIOUAE"]);
    // C (blank) A T across from (7,6): blank C worth 0.
    const out = checkPlacement(game, s, tiles(7, 6, "cAT"), dict);
    expect(out).toMatchObject({ ok: true, score: v("A") + v("T") });
    // Played: the board keeps it as a blank, the rack loses a "?".
    const played = playWordTilesMove(game, s, { kind: "place", tiles: tiles(7, 6, "cAT") }, dict, random);
    if (!played.ok) throw new Error(played.error);
    expect(played.state.board[7 * N + 6]).toEqual({ letter: "C", blank: true });
    expect(played.state.racks[0].split("?").length - 1).toBe(1);
  });

  it("adds the full-rack bonus for all seven tiles", () => {
    const s = position(["RETAINS", "AEIOUAE"]);
    const out = checkPlacement(game, s, tiles(7, 4, "RETAINS"), dict);
    // RETAINS from (7,4) to (7,10), through the start square; points worked out from the layout.
    const letters = [..."RETAINS"].reduce((sum, ch, k) => {
      const sq = WORD_TILES_LAYOUT.premium[7 * N + 4 + k];
      return sum + v(ch) * (sq === PREMIUM.doubleLetter ? 2 : sq === PREMIUM.tripleLetter ? 3 : 1);
    }, 0);
    let mult = 1;
    for (let k = 0; k < 7; k++) {
      const sq = WORD_TILES_LAYOUT.premium[7 * N + 4 + k];
      mult *= sq === PREMIUM.doubleWord ? 2 : sq === PREMIUM.tripleWord ? 3 : 1;
    }
    expect(out).toMatchObject({ ok: true, fullRack: true, score: letters * mult + 40 });
  });

  it("draws back up to seven after a move", () => {
    const s = position(["CATXYZQ", "AEIOUAE"]);
    const out = playWordTilesMove(game, s, { kind: "place", tiles: tiles(7, 6, "CAT") }, dict, random);
    if (!out.ok) throw new Error(out.error);
    expect(out.state.racks[0]).toHaveLength(7);
    expect(out.state.bag).toHaveLength(s.bag.length - 3);
    expect(out.state.toMove).toBe(1);
    expect(out.state.scores[0]).toBe(v("C") + v("A") + v("T"));
  });
});

describe("swapping, passing and the end", () => {
  it("swaps only while the bag holds seven or more, and only tiles on the rack", () => {
    const s = position(["CATXYZQ", "AEIOUAE"]);
    const ok = playWordTilesMove(game, s, { kind: "exchange", tiles: "XQ" }, dict, random);
    if (!ok.ok) throw new Error(ok.error);
    expect(ok.state.racks[0]).toHaveLength(7);
    expect(ok.state.bag).toHaveLength(s.bag.length);
    expect([...ok.state.racks[0], ...ok.state.bag].sort().join("")).toBe([..."CATXYZQ", ...s.bag].sort().join(""));
    expect(ok.state.scoreless).toBe(1);
    expect(playWordTilesMove(game, { ...s, bag: s.bag.slice(0, 6) }, { kind: "exchange", tiles: "X" }, dict, random)).toMatchObject({
      ok: false,
      error: "bag_too_small",
    });
    expect(playWordTilesMove(game, { ...s, bag: s.bag.slice(0, 7) }, { kind: "exchange", tiles: "X" }, dict, random).ok).toBe(true);
    expect(playWordTilesMove(game, s, { kind: "exchange", tiles: "EE" }, dict, random)).toMatchObject({ ok: false, error: "bad_exchange" });
  });

  it("ends after six turns in a row with no tile placed, each player losing their own rack", () => {
    let s = position(["CATXYZQ", "AEIOUAE"]);
    for (let i = 0; i < WT_MAX_SCORELESS_TURNS; i++) {
      const out = playWordTilesMove(game, s, { kind: "pass" }, dict, random);
      if (!out.ok) throw new Error(out.error);
      s = out.state;
    }
    expect(s.over).toBe(true);
    expect(s.end).toBe("stalled");
    expect(s.scores).toEqual([-rackValue(ENGLISH_TILES, "CATXYZQ"), -rackValue(ENGLISH_TILES, "AEIOUAE")]);
    expect(s.winner).toBe(1);
    expect(playWordTilesMove(game, s, { kind: "pass" }, dict, random)).toMatchObject({ ok: false, error: "game_over" });
  });

  it("ends when the bag is empty and a rack is played out: the other rack's value moves across", () => {
    const s = { ...position(["CAT", "QZ"], [], ""), scores: [10, 30] as [number, number] };
    const out = playWordTilesMove(game, s, { kind: "place", tiles: tiles(7, 6, "CAT") }, dict, random);
    if (!out.ok) throw new Error(out.error);
    const cat = v("C") + v("A") + v("T");
    const qz = v("Q") + v("Z");
    expect(out.state.over).toBe(true);
    expect(out.state.end).toBe("out");
    expect(out.state.scores).toEqual([10 + cat + qz, 30 - qz]);
    expect(out.state.winner).toBe(0);
  });

  it("is a draw on equal totals", () => {
    let s = { ...position(["E", "E"], [], ""), scores: [5, 5] as [number, number] };
    for (let i = 0; i < WT_MAX_SCORELESS_TURNS; i++) {
      const out = playWordTilesMove(game, s, { kind: "pass" }, dict, random);
      if (!out.ok) throw new Error(out.error);
      s = out.state;
    }
    expect(s.winner).toBeNull();
  });
});

describe("tokens", () => {
  it("write and read every kind of move, one spelling only", () => {
    const place: WordTilesMove = { kind: "place", tiles: [...tiles(7, 8, "A"), ...tiles(7, 7, "C"), { row: 7, col: 9, letter: "T", blank: true }] };
    expect(formatMove(place)).toBe("P77C78A79t");
    expect(parseMove("P77C78A79t")).toEqual({ kind: "place", tiles: [...tiles(7, 7, "C"), ...tiles(7, 8, "A"), { row: 7, col: 9, letter: "T", blank: true }] });
    expect(parseMove("P78A77C")).toBeNull(); // not in board order
    expect(parseMove("Pe0Q")).toEqual({ kind: "place", tiles: [{ row: 14, col: 0, letter: "Q", blank: false }] });
    expect(parseMove("Pf0Q")).toBeNull();
    expect(parseMove("XAB?")).toEqual({ kind: "exchange", tiles: "AB?" });
    expect(parseMove("-")).toEqual({ kind: "pass" });
    expect(parseMove("X")).toBeNull();
    expect(parseMoveList("P77C78A - XQ")).toHaveLength(3);
    expect(publicMoveList("P77C78A XQZ? -")).toBe("P77C78A X3 -");
    expect(formatMoveList(parseMoveList("P77C78A - XQ")!)).toBe("P77C78A - XQ");
  });

  it("rebuilds the shared board from public moves only", () => {
    const board = boardFromPublicMoves(game, "P77C78A79t X3 -")!;
    expect(board[7 * N + 7]).toEqual({ letter: "C", blank: false });
    expect(board[7 * N + 9]).toEqual({ letter: "T", blank: true });
    expect(board.filter(Boolean)).toHaveLength(3);
    expect(boardFromPublicMoves(game, "P77C P77A")).toBeNull();
  });
});

describe("replay", () => {
  it("replays a seeded random game to the same state as it was played, with and without the dictionary", () => {
    for (const seed of [1, 2, 3]) {
      const r = seededWordTilesRandom(seed);
      let s = newWordTilesGame(game, r);
      const moves: WordTilesMove[] = [];
      let k = 0;
      while (!s.over && moves.length < 120) {
        const { moves: options } = generateMoves(game, s.board, s.racks[s.toMove], dict, 50_000);
        const move: WordTilesMove =
          options.length === 0 || k % 9 === 8
            ? s.bag.length >= 7
              ? { kind: "exchange", tiles: s.racks[s.toMove].slice(0, 2) }
              : { kind: "pass" }
            : { kind: "place", tiles: options[(k * 7919) % options.length].tiles };
        k++;
        const out = playWordTilesMove(game, s, move, dict, r);
        if (!out.ok) throw new Error(out.error);
        moves.push(move);
        s = out.state;
      }
      expect(s.over).toBe(true);
      const token = formatMoveList(moves);
      const again = replayWordTiles(game, parseMoveList(token)!, dict, seededWordTilesRandom(seed));
      const trusted = replayWordTiles(game, parseMoveList(token)!, null, seededWordTilesRandom(seed));
      expect(again).toEqual(s);
      expect(trusted).toEqual(s);
    }
  });
});
