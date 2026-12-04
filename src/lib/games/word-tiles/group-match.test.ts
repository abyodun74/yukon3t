import { describe, expect, it } from "vitest";
import { newWordTilesMatchSecret, wordTilesMatchRandom } from "@/lib/games/word-tiles/match-random";
import { wordTilesDictionary } from "@/lib/games/word-tiles/dictionary-server";
import { generateMoves } from "@/lib/games/word-tiles/movegen";
import { WORD_TILES_EN, formatMove } from "@/lib/games/word-tiles/rules";
import {
  GROUP_MAX_INVITEES,
  GROUP_MIN_INVITEES,
  groupAbandonDue,
  groupGameView,
  groupOpenKey,
  groupSeatOrder,
  hostMayStart,
  lobbyOutcome,
  playGroupMatch,
  replayGroupMatch,
} from "@/lib/games/word-tiles/group-match";
import { matchPairKey } from "@/lib/games/matches";

// Word Tiles group games, pure half: the lobby rule (start when nobody is left to answer and 3+ are in; never a
// fallback to two players), the host's early start, the seeded turn order, the abandon rule, the secret-seeded
// referee, and the view: each player sees only their own rack, every seat's COUNT, and all racks only once it's over.

const dict = wordTilesDictionary();
const st = (...statuses: ("INVITED" | "ACCEPTED" | "DECLINED" | "EXPIRED" | "OUT")[]) => statuses.map((status) => ({ status }));

describe("the lobby", () => {
  it("invites 2 or 3 people", () => {
    expect([GROUP_MIN_INVITEES, GROUP_MAX_INVITEES]).toEqual([2, 3]);
  });

  it("starts when nobody is left to answer and at least 3 are in, waits otherwise, and ends when 3 can't be reached", () => {
    expect(lobbyOutcome(st("ACCEPTED", "INVITED", "INVITED"), false)).toBe("wait");
    expect(lobbyOutcome(st("ACCEPTED", "ACCEPTED", "ACCEPTED"), false)).toBe("start");
    expect(lobbyOutcome(st("ACCEPTED", "ACCEPTED", "ACCEPTED", "DECLINED"), false)).toBe("start");
    expect(lobbyOutcome(st("ACCEPTED", "ACCEPTED", "ACCEPTED", "INVITED"), false)).toBe("wait");
    expect(lobbyOutcome(st("ACCEPTED", "ACCEPTED", "DECLINED"), false)).toBe("not_enough");
    expect(lobbyOutcome(st("ACCEPTED", "DECLINED", "INVITED", "INVITED"), false)).toBe("wait");
    // The 24 hours ran out: whoever hasn't answered is dropped.
    expect(lobbyOutcome(st("ACCEPTED", "ACCEPTED", "ACCEPTED", "INVITED"), true)).toBe("start");
    expect(lobbyOutcome(st("ACCEPTED", "ACCEPTED", "INVITED", "INVITED"), true)).toBe("not_enough");
  });

  it("lets the host start early only with 3 in", () => {
    expect(hostMayStart(st("ACCEPTED", "ACCEPTED", "INVITED", "INVITED"))).toBe(false);
    expect(hostMayStart(st("ACCEPTED", "ACCEPTED", "ACCEPTED", "INVITED"))).toBe(true);
  });

  it("keeps one open group game per host and space, never clashing with a two-player key", () => {
    const key = groupOpenKey("host1", { kind: "CIRCLE", id: "c1" });
    expect(key).toBe("wordTilesGroup:host1:CIRCLE:c1");
    expect(key).not.toBe(matchPairKey("wordTiles", "host1", "c1"));
    expect(groupOpenKey("host1", { kind: "COLLAB", id: "c1" })).not.toBe(key);
  });

  it("draws the turn order from the match secret, whatever order the ids come in", () => {
    const secret = newWordTilesMatchSecret();
    const ids = ["u3", "u1", "u4", "u2"];
    const order = groupSeatOrder(ids, wordTilesMatchRandom(secret));
    expect([...order].sort()).toEqual(["u1", "u2", "u3", "u4"]);
    expect(groupSeatOrder([...ids].reverse(), wordTilesMatchRandom(secret))).toEqual(order);
    const firsts = new Set(Array.from({ length: 40 }, () => groupSeatOrder(ids, wordTilesMatchRandom(newWordTilesMatchSecret()))[0]));
    expect(firsts.size).toBeGreaterThan(1);
  });

  it("removes the player on turn after 7 days without a move", () => {
    const t0 = new Date("2026-12-01T00:00:00Z");
    const day = 24 * 60 * 60 * 1000;
    expect(groupAbandonDue({ lastMoveAt: t0, respondedAt: null, createdAt: t0 }, new Date(t0.getTime() + 6 * day))).toBe(false);
    expect(groupAbandonDue({ lastMoveAt: null, respondedAt: t0, createdAt: t0 }, new Date(t0.getTime() + 7 * day))).toBe(true);
  });
});

describe("the referee and the views", () => {
  it("deals from the secret, checks words, and shows each seat only its own rack until the end", () => {
    const secret = newWordTilesMatchSecret();
    const services = { dict, random: wordTilesMatchRandom(secret) };
    const start = replayGroupMatch("", 3, services, "g1")!;
    expect(start.racks).toHaveLength(3);
    const { moves } = generateMoves(WORD_TILES_EN, start.board, start.racks[0], dict);
    const token = formatMove({ kind: "place", tiles: moves[0].tiles });
    const one = playGroupMatch("", 3, token, services, "g1");
    if (!one.ok) throw new Error(one.reason);
    expect(playGroupMatch("", 3, "P77Q78Q", services, "g1")).toMatchObject({ ok: false });
    const swap = `X${one.state.racks[1].slice(0, 3)}`;
    const two = playGroupMatch(one.moves, 3, swap, services, "g1");
    if (!two.ok) throw new Error(two.reason);
    for (const seat of [0, 1, 2]) {
      const view = groupGameView(two.state, two.moves, seat);
      expect(view.rack).toBe(two.state.racks[seat]);
      expect(view.tileCounts).toEqual([7, 7, 7]);
      expect(view.publicMoves).toBe(`${token} X3`);
      expect(view.final).toBeNull();
      const text = JSON.stringify(view);
      for (const other of [0, 1, 2].filter((s) => s !== seat)) expect(text).not.toContain(`"${two.state.racks[other]}"`);
      expect(text).not.toContain(two.state.bag);
      expect(text).not.toContain(secret);
    }
    // A leave ends nothing while 2 remain; the view then shows that seat out with no tiles.
    const left = playGroupMatch(two.moves, 3, "L1", services, "g1");
    if (!left.ok) throw new Error(left.reason);
    const v = groupGameView(left.state, left.moves, 1);
    expect(v.out).toEqual([false, true, false]);
    expect(v.rack).toBe("");
    // The same secret replays the same game; another secret deals another bag.
    expect(replayGroupMatch(left.moves, 3, { dict, random: wordTilesMatchRandom(secret) }, "g1-again")).toEqual(left.state);
    expect(replayGroupMatch("", 3, { dict, random: wordTilesMatchRandom(newWordTilesMatchSecret()) }, "g2")!.bag).not.toBe(start.bag);
  });

  it("reveals every rack only once the game is over", () => {
    const services = { dict, random: wordTilesMatchRandom(newWordTilesMatchSecret()) };
    let moves = "";
    for (let i = 0; i < 6; i++) {
      const out = playGroupMatch(moves, 3, "-", services, "g3");
      if (!out.ok) throw new Error(out.reason);
      moves = out.moves;
    }
    const state = replayGroupMatch(moves, 3, services, "g3")!;
    expect(state.over).toBe(true);
    const view = groupGameView(state, moves, 2);
    expect(view.final?.racks).toEqual(state.racks);
    expect(view.toMove).toBeNull();
  });
});
