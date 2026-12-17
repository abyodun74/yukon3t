import { describe, expect, it } from "vitest";
import { isWordTilesMatchSecret, newWordTilesMatchSecret, wordTilesMatchRandom } from "@/lib/games/word-tiles/match-random";
import { playWordTilesMatch, replayWordTilesMatch, wordTilesMatchView } from "@/lib/games/word-tiles/match";
import { wordTilesDictionary } from "@/lib/games/word-tiles/dictionary-server";
import { generateMoves } from "@/lib/games/word-tiles/movegen";
import { WORD_TILES_EN, formatMove, newWordTilesGame } from "@/lib/games/word-tiles/rules";
import { MATCH_RULES, decideMove, type MatchRow } from "@/lib/games/matches";

// A shared Word Tiles match: the bag comes from a 32-byte server secret (the same secret = the same bag, another secret
// = another bag), the referee replays without the dictionary but checks each new turn with it, and a player's view
// holds only their own rack, counts and public turns. Without the server's context the rules give no state at all.

const dict = wordTilesDictionary();

describe("the match secret", () => {
  it("is 32 random bytes, and decides the bag deterministically", () => {
    const a = newWordTilesMatchSecret();
    const b = newWordTilesMatchSecret();
    expect(isWordTilesMatchSecret(a)).toBe(true);
    expect(a).not.toBe(b);
    const first = newWordTilesGame(WORD_TILES_EN, wordTilesMatchRandom(a));
    expect(newWordTilesGame(WORD_TILES_EN, wordTilesMatchRandom(a))).toEqual(first);
    expect(newWordTilesGame(WORD_TILES_EN, wordTilesMatchRandom(b)).bag).not.toBe(first.bag);
    // Each label is its own stream.
    const r = wordTilesMatchRandom(a);
    expect(r("bag")()).not.toBe(r("exchange:0")());
    expect(isWordTilesMatchSecret("abc")).toBe(false);
  });
});

describe("the referee and the view", () => {
  it("checks each new turn with the dictionary, and shows each player only their own rack", () => {
    const secret = newWordTilesMatchSecret();
    const services = { dict, random: wordTilesMatchRandom(secret) };
    const start = replayWordTilesMatch("", services, "m1")!;
    const { moves } = generateMoves(WORD_TILES_EN, start.board, start.racks[0], dict);
    const token = formatMove({ kind: "place", tiles: moves[0].tiles });
    const played = playWordTilesMatch("", token, services, "m1");
    expect(played.ok).toBe(true);
    expect(playWordTilesMatch("", "P77Q78Q", services, "m1")).toMatchObject({ ok: false });
    if (!played.ok) return;
    const swap = `X${played.state.racks[1].slice(0, 2)}`;
    const after = playWordTilesMatch(played.moves, swap, services, "m1");
    if (!after.ok) throw new Error(after.reason);
    const mine = wordTilesMatchView(after.state, after.moves, 0);
    expect(mine.rack).toBe(after.state.racks[0]);
    expect(mine.theirTileCount).toBe(7);
    expect(mine.publicMoves).toBe(`${token} X2`);
    expect(JSON.stringify(mine)).not.toContain(after.state.racks[1]);
    expect(JSON.stringify(mine)).not.toContain(after.state.bag);
  });

  it("has no state without the server's context, so a browser can't replay a match", () => {
    expect(MATCH_RULES.wordTiles.state("", {})).toBeNull();
    const row = {
      gameKey: "wordTiles",
      status: "ACTIVE",
      moves: "",
      moveCount: 0,
      inviterId: "a",
      inviteeId: "b",
      firstMoverId: null,
    } as Pick<MatchRow, "gameKey" | "status" | "moves" | "moveCount" | "inviterId" | "inviteeId" | "firstMoverId">;
    expect(decideMove(row, "b", "-", 0)).toEqual({ ok: false, error: "finished" });
    const ctx = { wordTiles: { dict, random: wordTilesMatchRandom(newWordTilesMatchSecret()), cacheKey: "m2" } };
    expect(decideMove(row, "b", "-", 0, ctx)).toMatchObject({ ok: true, moves: "-", moveCount: 1 });
    expect(decideMove(row, "a", "-", 0, ctx)).toEqual({ ok: false, error: "not_your_turn" });
    expect(decideMove(row, "b", "P77Q78Q", 0, ctx)).toMatchObject({ ok: false, error: "illegal_move", refusal: { reason: expect.any(String) } });
  });

  it("starts with the first mover: the invitee when null or set to them, the inviter when set to them", () => {
    const base = { gameKey: "wordTiles", status: "ACTIVE" as const, moves: "", moveCount: 0, inviterId: "a", inviteeId: "b" };
    const ctx = { wordTiles: { dict, random: wordTilesMatchRandom(newWordTilesMatchSecret()), cacheKey: "m3" } };
    for (const firstMoverId of [null, "b"]) {
      const row = { ...base, firstMoverId };
      expect(decideMove(row, "b", "-", 0, ctx)).toMatchObject({ ok: true, moves: "-", moveCount: 1 });
      expect(decideMove(row, "a", "-", 0, ctx)).toEqual({ ok: false, error: "not_your_turn" });
      expect(decideMove({ ...row, moves: "-", moveCount: 1 }, "a", "-", 1, ctx)).toMatchObject({ ok: true, moves: "- -" });
    }
    const inviterFirst = { ...base, firstMoverId: "a" };
    expect(decideMove(inviterFirst, "a", "-", 0, ctx)).toMatchObject({ ok: true, moves: "-", moveCount: 1 });
    expect(decideMove(inviterFirst, "b", "-", 0, ctx)).toEqual({ ok: false, error: "not_your_turn" });
    expect(decideMove({ ...inviterFirst, moves: "-", moveCount: 1 }, "b", "-", 1, ctx)).toMatchObject({ ok: true, moves: "- -" });
    expect(decideMove({ ...inviterFirst, moves: "-", moveCount: 1 }, "a", "-", 1, ctx)).toEqual({ ok: false, error: "not_your_turn" });
  });
});
