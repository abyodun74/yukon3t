import { describe, expect, it } from "vitest";
import { ENGLISH_TILES, RACK_SIZE, fullBag, rackValue } from "@/lib/games/word-tiles/language";
import { wordTilesDictionary } from "@/lib/games/word-tiles/dictionary-server";
import { generateMoves } from "@/lib/games/word-tiles/movegen";
import { seededRandom } from "@/lib/games/seeded";
import {
  WORD_TILES_EN,
  newWordTilesGame,
  playWordTilesMove,
  seededWordTilesRandom,
  type WordTilesMove,
} from "@/lib/games/word-tiles/rules";
import {
  boardFromGroupPublicMoves,
  formatGroupMove,
  groupScorelessLimit,
  leaveGroupSeat,
  newGroupGame,
  parseGroupMove,
  parseGroupMoveList,
  playGroupMove,
  replayGroupGame,
  type GroupMove,
  type GroupState,
} from "@/lib/games/word-tiles/group";
import { publicGroupMoveList } from "@/lib/games/word-tiles/group-match";

// Word Tiles for N seats (group.ts): dealing, turn rotation, passes and the 2 x N stall rule, the "out" and "stalled"
// tallies, a seat leaving mid-game (rack back to the bag, turn passes on), the last seat left taking the game, joint
// winners, determinism of the bag for every N, and a fuzz of whole random games (with leaves) where replaying the
// stored tokens gives exactly the live game, for N = 2, 3 and 4. With N = 2 and nobody leaving, the group engine is
// the two-player game move for move (until its shorter stall rule: 4 turns instead of 6).

const dict = wordTilesDictionary();
const game = WORD_TILES_EN;
const N = game.layout.size;

function play(state: GroupState, move: GroupMove, random = seededWordTilesRandom(1)): GroupState {
  const out = playGroupMove(game, state, move, dict, random);
  if (!out.ok) throw new Error(`refused: ${out.error}`);
  return out.state;
}

/** A state with chosen racks, bag and (optionally) a word on the board. */
function position(racks: string[], bag: string, words: { row: number; col: number; word: string }[] = []): GroupState {
  const s = newGroupGame(game, racks.length, seededWordTilesRandom(7));
  const board = s.board.slice();
  for (const w of words) [...w.word].forEach((ch, k) => (board[w.row * N + w.col + k] = { letter: ch, blank: false }));
  return { ...s, racks: racks.slice(), bag, board };
}

describe("dealing", () => {
  it("deals seven tiles a seat from one shuffled bag, deterministically for every N", () => {
    for (const seats of [2, 3, 4]) {
      const a = newGroupGame(game, seats, seededWordTilesRandom(99));
      expect(newGroupGame(game, seats, seededWordTilesRandom(99))).toEqual(a);
      expect(a.racks).toHaveLength(seats);
      for (const r of a.racks) expect(r).toHaveLength(RACK_SIZE);
      expect(a.bag).toHaveLength(100 - seats * RACK_SIZE);
      expect([...a.racks.join(""), ...a.bag].sort().join("")).toBe([...fullBag(ENGLISH_TILES)].sort().join(""));
      expect(newGroupGame(game, seats, seededWordTilesRandom(100)).bag).not.toBe(a.bag);
      expect(a.toMove).toBe(0);
    }
    // N = 2 deals exactly the two-player game's deal from the same generator family.
    const two = newWordTilesGame(game, seededWordTilesRandom(5));
    const g = newGroupGame(game, 2, seededWordTilesRandom(5));
    expect(g.racks).toEqual(two.racks);
    expect(g.bag).toBe(two.bag);
    expect(() => newGroupGame(game, 5, seededWordTilesRandom(5))).toThrow();
  });
});

describe("turns", () => {
  it("rotates through the seats and skips one that left", () => {
    let s = newGroupGame(game, 4, seededWordTilesRandom(3));
    s = play(s, { kind: "pass" });
    expect(s.toMove).toBe(1);
    s = play(s, { kind: "pass" });
    expect(s.toMove).toBe(2);
    s = play(s, { kind: "leave", seat: 3 });
    expect(s.toMove).toBe(2);
    s = play(s, { kind: "pass" });
    expect(s.toMove).toBe(0);
  });

  it("ends after 2 x (seats still in) turns in a row with no tile placed, each losing their own rack", () => {
    for (const seats of [3, 4]) {
      let s = newGroupGame(game, seats, seededWordTilesRandom(11));
      expect(groupScorelessLimit(seats)).toBe(seats * 2);
      for (let i = 0; i < seats * 2 - 1; i++) s = play(s, { kind: "pass" });
      expect(s.over).toBe(false);
      const left = s.racks.map((r) => rackValue(ENGLISH_TILES, r));
      s = play(s, { kind: "pass" });
      expect(s.over).toBe(true);
      expect(s.end).toBe("stalled");
      expect(s.scores).toEqual(left.map((v) => -v));
      const best = Math.max(...s.scores);
      expect(s.winners).toEqual(s.scores.map((v, i) => (v === best ? i : -1)).filter((i) => i >= 0));
    }
  });

  it("refuses a move after the end, a swap with fewer than 7 in the bag, and a leave of a seat already out", () => {
    let s = position(["CATSXYZ", "DOGEFGH", "BIRDJKL"], "AE");
    expect(playGroupMove(game, s, { kind: "exchange", tiles: "X" }, dict, seededWordTilesRandom(1))).toEqual({ ok: false, error: "bag_too_small" });
    s = play(s, { kind: "leave", seat: 1 });
    expect(leaveGroupSeat(s, 1, seededWordTilesRandom(1))).toEqual({ ok: false, error: "seat_out" });
    expect(leaveGroupSeat(s, 7, seededWordTilesRandom(1))).toEqual({ ok: false, error: "bad_seat" });
  });
});

describe("the end-of-game tally", () => {
  it("gives the seat that plays out the value of every other rack still in; each of them loses their own", () => {
    // Seat 0 plays CAT on the start square with an empty bag and nothing else on its rack.
    const s = position(["CAT", "QZ", "EE", "AA"], "");
    const after = play(s, { kind: "place", tiles: [{ row: 7, col: 6, letter: "C", blank: false }, { row: 7, col: 7, letter: "A", blank: false }, { row: 7, col: 8, letter: "T", blank: false }] });
    expect(after.over).toBe(true);
    expect(after.end).toBe("out");
    const others = ["QZ", "EE", "AA"].map((r) => rackValue(ENGLISH_TILES, r));
    expect(after.endAdjust).toEqual([others.reduce((a, b) => a + b, 0), ...others.map((v) => -v)]);
    expect(after.winners).toEqual([0]);
  });

  it("leaves seats that already left out of the tally and the result", () => {
    let s = position(["CAT", "QZ", "EE"], "");
    s = { ...s, scores: [0, 500, 0] };
    s = play(s, { kind: "leave", seat: 1 });
    // The left seat's rack went back into the (otherwise empty) bag, so nobody can play out now; it ends by passes.
    expect(s.bag.length).toBe(2);
    expect(s.racks[1]).toBe("");
    for (let i = 0; i < groupScorelessLimit(2); i++) s = play(s, { kind: "pass" });
    expect(s.over).toBe(true);
    expect(s.endAdjust![1]).toBe(0);
    expect(s.winners).not.toContain(1);
  });

  it("makes equal highest totals joint winners", () => {
    let s = position(["E", "E", "E"], "");
    s = { ...s, scores: [10, 10, 3] };
    for (let i = 0; i < 6; i++) s = play(s, { kind: "pass" });
    expect(s.end).toBe("stalled");
    expect(s.scores).toEqual([9, 9, 2]);
    expect(s.winners).toEqual([0, 1]);
  });
});

describe("leaving", () => {
  it("puts the rack back into the bag, passes the turn on, and keeps the game going while 2+ remain", () => {
    const random = seededWordTilesRandom(21);
    let s = newGroupGame(game, 3, random);
    const rack = s.racks[0];
    const bagBefore = s.bag;
    s = play(s, { kind: "leave", seat: 0 }, random);
    expect(s.out).toEqual([true, false, false]);
    expect(s.racks[0]).toBe("");
    expect(s.bag).toHaveLength(bagBefore.length + rack.length);
    expect([...s.bag].sort().join("")).toBe([...bagBefore + rack].sort().join(""));
    expect(s.toMove).toBe(1);
    expect(s.over).toBe(false);
    expect(s.log.at(-1)).toEqual({ seat: 0, kind: "leave" });
  });

  it("gives the game to the last seat left (whatever the points), with no adjustment", () => {
    let s = newGroupGame(game, 4, seededWordTilesRandom(8));
    s = { ...s, scores: [50, 0, 70, 90] };
    s = play(s, { kind: "leave", seat: 3 });
    s = play(s, { kind: "leave", seat: 2 });
    expect(s.over).toBe(false);
    s = play(s, { kind: "leave", seat: 0 });
    expect(s.over).toBe(true);
    expect(s.end).toBe("last");
    expect(s.winners).toEqual([1]);
    expect(s.endAdjust).toEqual([0, 0, 0, 0]);
  });
});

describe("tokens", () => {
  it("round-trips leave tokens and keeps leaves out of the board", () => {
    expect(parseGroupMove("L2")).toEqual({ kind: "leave", seat: 2 });
    expect(formatGroupMove({ kind: "leave", seat: 3 })).toBe("L3");
    expect(parseGroupMove("L4")).toBeNull();
    expect(parseGroupMoveList("- L1 XAB")).toEqual([{ kind: "pass" }, { kind: "leave", seat: 1 }, { kind: "exchange", tiles: "AB" }]);
    expect(publicGroupMoveList("P77C78A79T XAB? L1 -")).toBe("P77C78A79T X3 L1 -");
    const board = boardFromGroupPublicMoves(game, "P77C78A79T X3 L1 -")!;
    expect(board[7 * N + 7]).toEqual({ letter: "C", blank: false });
    expect(board[7 * N + 8]).toEqual({ letter: "A", blank: false });
  });
});

/** One random but legal token for the state (a leave now and then, else a placement, a swap or a pass). */
function randomMove(s: GroupState, next: () => number): GroupMove {
  const r = next();
  const live = s.out.map((o, i) => (o ? -1 : i)).filter((i) => i >= 0);
  if (r < 0.03 && live.length > 0) return { kind: "leave", seat: live[Math.floor(next() * live.length)] };
  if (r < 0.08) return { kind: "pass" };
  if (r < 0.13 && s.bag.length >= RACK_SIZE && s.racks[s.toMove].length > 0) {
    return { kind: "exchange", tiles: s.racks[s.toMove].slice(0, 1 + Math.floor(next() * s.racks[s.toMove].length)) };
  }
  const { moves } = generateMoves(game, s.board, s.racks[s.toMove], dict, 12_000);
  if (moves.length === 0) return { kind: "pass" };
  const pick = moves[Math.floor(next() * Math.min(moves.length, 8))];
  return { kind: "place", tiles: pick.tiles };
}

describe("fuzz: whole random games replay to exactly the live game", () => {
  for (const seats of [2, 3, 4]) {
    it(`N = ${seats}`, () => {
      for (let g = 0; g < 3; g++) {
        const random = seededWordTilesRandom(1000 * seats + g);
        const next = seededRandom(77 + seats * 10 + g);
        let s = newGroupGame(game, seats, random);
        const tokens: string[] = [];
        while (!s.over && tokens.length < 500) {
          const move = randomMove(s, next);
          const out = playGroupMove(game, s, move, dict, random);
          if (!out.ok) throw new Error(`fuzz refused ${out.error}`);
          s = out.state;
          tokens.push(formatGroupMove(move));
          // Conservation: every tile is on the board, on a rack or in the bag.
          const onBoard = s.board.filter(Boolean).map((t) => (t!.blank ? "?" : t!.letter)).join("");
          expect(onBoard.length + s.racks.join("").length + s.bag.length).toBe(100);
        }
        expect(s.over).toBe(true);
        const replay = replayGroupGame(game, seats, parseGroupMoveList(tokens.join(" "))!, null, random);
        expect(replay).toEqual(s);
        expect(s.winners.length).toBeGreaterThan(0);
        for (const w of s.winners) expect(s.out[w]).toBe(false);
      }
    });
  }
});

describe("N = 2 without leaves is the two-player game", () => {
  it("matches rules.ts move for move until its shorter stall rule", () => {
    for (let g = 0; g < 3; g++) {
      const random = seededWordTilesRandom(500 + g);
      const next = seededRandom(900 + g);
      let a = newWordTilesGame(game, random);
      let b = newGroupGame(game, 2, random);
      while (!a.over && !b.over) {
        let move: WordTilesMove;
        do move = randomMove(b, next) as WordTilesMove;
        while ((move as GroupMove).kind === "leave");
        const x = playWordTilesMove(game, a, move, dict, random);
        const y = playGroupMove(game, b, move, dict, random);
        if (!x.ok || !y.ok) throw new Error("refused");
        a = x.state;
        b = y.state;
        expect(b.board).toEqual(a.board);
        expect(b.racks).toEqual(a.racks);
        expect(b.bag).toBe(a.bag);
        if (!b.over) expect(b.scores).toEqual(a.scores);
      }
      if (b.over && b.end === "out") {
        expect(a.over).toBe(true);
        expect(b.scores).toEqual(a.scores);
        expect(b.winners).toEqual(a.winner === null ? [0, 1] : [a.winner]);
      }
    }
  });
});
