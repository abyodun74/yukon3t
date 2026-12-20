import { describe, expect, it } from "vitest";
import { hashString, seededRandom } from "@/lib/games/seeded";
import { FULL_RACK, simulateRoll } from "@/lib/games/bowling/physics";
import { BALL_COLORS } from "@/lib/games/bowling/palette";
import { bowlingMatchView, playBowlingMatch, replayBowlingMatch, type BowlingMatchServices, type BowlingMatchView } from "@/lib/games/bowling/match";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";
import { format } from "@/lib/i18n/locales";
import {
  ballColorOf,
  countsShown,
  frameNow,
  laneThrow,
  pinsTotal,
  quickCells,
  replayQueue,
  sheetNames,
  throwNow,
  throwsToReplay,
  totalsFor,
} from "@/components/games/bowling-match-view";

// Bowling online (part 2): what the match screen makes of the server's view. Only new throws play back (never the
// history on a first look; several at once in order; an older copy ignored), the playback replays exactly the server's
// release, the scoresheet's rows and counts, and the sentences said after each throw (the turn passing, the result last).

/** No wobble (every pick lands on 0), so a test can aim exactly; and a seeded stand-in for the server's secret wobble. */
const still: BowlingMatchServices = { wobble: () => () => 0.5 };
const wobbly: BowlingMatchServices = { wobble: (player, index) => seededRandom(hashString(`test-wobble:${player}:${index}`)) };
/** A strike from a full rack without wobble (bowling/match.test.ts), and a ball straight into the gutter. */
const STRIKE = "x150a46p72h-2";
const GUTTER = "x400a600p50h3";
const G = GUTTER;
let seq = 0;

/** A match game after `tokens`, as the view both players get. */
function viewAfter(tokens: string[], services: BowlingMatchServices = still): BowlingMatchView {
  const key = `view-test-${++seq}`;
  let moves = "";
  for (const token of tokens) {
    const out = playBowlingMatch(moves, token, services, key);
    if (!out.ok) throw new Error(out.reason);
    moves = out.moves;
  }
  return bowlingMatchView(replayBowlingMatch(moves, services, key)!);
}

describe("throwsToReplay", () => {
  const view = viewAfter([G, G, G, G, G]);

  it("shows a game it opens where it stands, replaying none of its history", () => {
    const r = throwsToReplay(null, "m1", view.throws);
    expect(r).toEqual({ shown: { matchId: "m1", count: 5 }, fresh: [], older: false });
    // Another game opened over it is a first look too.
    expect(throwsToReplay({ matchId: "m0", count: 2 }, "m1", view.throws).fresh).toEqual([]);
  });

  it("plays back only the throws not shown yet, several at once in order", () => {
    const r = throwsToReplay({ matchId: "m1", count: 2 }, "m1", view.throws);
    expect(r.fresh).toEqual(view.throws.slice(2));
    expect(r.shown).toEqual({ matchId: "m1", count: 5 });
    expect(r.older).toBe(false);
    // The same copy again (the move's answer and the realtime refresh both land) replays nothing more.
    expect(throwsToReplay(r.shown, "m1", view.throws).fresh).toEqual([]);
  });

  it("ignores an older copy arriving late", () => {
    const r = throwsToReplay({ matchId: "m1", count: 5 }, "m1", view.throws.slice(0, 3));
    expect(r).toEqual({ shown: { matchId: "m1", count: 5 }, fresh: [], older: true });
  });
});

describe("the playback is the server's throw", () => {
  it("replays every released throw with simulateRoll(before, released) to the same pins, player 1 as game player 0", () => {
    const view = viewAfter(["x150a46p72h-2", "x0a0p30h0", "x-60a120p55h2", "x120a-80p90h-3", "x0a0p30h0", "x200a-150p40h1", "x-300a300p70h0", "x10a40p65h-1"], wobbly);
    expect(view.throws.length).toBeGreaterThan(6);
    for (const t of view.throws) {
      const lane = laneThrow(t);
      expect(lane.player).toBe(t.player - 1);
      expect(lane.released).toEqual(t.released);
      expect(simulateRoll(lane.before, lane.released, true).down).toBe(t.down);
    }
    expect(ballColorOf(1)).toBe(BALL_COLORS[0]);
    expect(ballColorOf(2)).toBe(BALL_COLORS[1]);
  });
});

describe("the scoresheet", () => {
  it("names player 1 (the first mover) first, from either side", () => {
    expect(sheetNames(1, "You", "Bola")).toEqual(["You", "Bola"]);
    expect(sheetNames(2, "You", "Bola")).toEqual(["Bola", "You"]);
  });

  it("counts only the throws already played back, per player", () => {
    const view = viewAfter([G, G, G, G, G]);
    const all = countsShown(view.throws, view.throws.length);
    expect(all).toEqual([view.sheets[0].counts, view.sheets[1].counts]);
    expect(all).toEqual([[0, 0, 0], [0, 0]]);
    expect(countsShown(view.throws, 2)).toEqual([[0, 0], []]);
    expect(countsShown(view.throws, 3)).toEqual([[0, 0], [0]]);
    expect(countsShown(view.throws, -1)).toEqual([[], []]);
  });

  it("says which frame is being bowled, and the totals from each side", () => {
    expect(frameNow(viewAfter([]))).toBe(1);
    // A strike ends player 1's first frame: player 2 bowls frame 1.
    const afterStrike = viewAfter([STRIKE]);
    expect(afterStrike.turn).toBe(2);
    expect(frameNow(afterStrike)).toBe(1);
    // Two open frames each way: player 1 bowls frame 2, still frame 2 after its first ball.
    expect(viewAfter([G, G, G, G]).turn).toBe(1);
    expect(frameNow(viewAfter([G, G, G, G]))).toBe(2);
    expect(frameNow(viewAfter([G, G, G, G, G]))).toBe(2);
    const struck = viewAfter([STRIKE, G, G]);
    expect(totalsFor(struck, 1)).toEqual({ you: struck.sheets[0].total, them: 0 });
    expect(totalsFor(struck, 2)).toEqual({ you: 0, them: struck.sheets[0].total });
  });

  it("has no frame once the game is over", () => {
    const perfect = viewAfter(Array(24).fill(STRIKE));
    expect(perfect.over).toBe(true);
    expect(frameNow(perfect)).toBeNull();
  });
});

describe("the sentences after each throw", () => {
  const t = DICTIONARIES.en.games.bowling;
  const names = { you: 1 as const, youName: "You", themName: "Bola", yourTurn: "Your turn", theirTurn: "Bola's turn", result: null };

  it("says whose turn it is only when the turn passes, never between two balls of one frame", () => {
    const view = viewAfter([G, G, G]);
    const queue = replayQueue(t, view, view.throws, names);
    expect(queue.length).toBe(3);
    // Ball 1 of player 1's frame: no turn sentence; ball 2 hands over to Bola; Bola's ball 1 keeps the turn with Bola.
    expect(queue[0].text.startsWith("You:")).toBe(true);
    expect(queue[0].text).not.toMatch(/turn/);
    expect(queue[1].text.endsWith("Bola's turn")).toBe(true);
    expect(queue[2].text.startsWith("Bola:")).toBe(true);
    expect(queue[2].text).not.toMatch(/turn/);
    expect(queue.map((q) => q.ballColor)).toEqual([BALL_COLORS[0], BALL_COLORS[0], BALL_COLORS[1]]);
    expect(queue.map((q) => q.thrown)).toEqual(view.throws.map(laneThrow));
  });

  it("queues only the fresh throws, naming the turn after the last from the view", () => {
    const view = viewAfter([G, G, G, G]);
    const queue = replayQueue(t, view, view.throws.slice(2), { ...names, you: 2 });
    expect(queue.length).toBe(2);
    // From player 2's side: player 2 is "You"; after their frame the turn is player 1's again.
    expect(queue[0].text.startsWith("You:")).toBe(true);
    expect(queue[1].text.endsWith("Bola's turn")).toBe(true);
  });

  it("says a strike from a full rack, and the result after the last throw of a game just over", () => {
    const view = viewAfter(Array(24).fill(STRIKE));
    const result = format(t.together.result.draw, { you: 300 });
    const queue = replayQueue(t, view, view.throws.slice(-1), { ...names, result });
    expect(view.throws.at(-1)!.before).toBe(FULL_RACK);
    expect(queue[0].text).toBe(`${format(t.announce.strike, { name: "Bola" })} ${result}`);
  });
});

describe("Quick game helpers (throw n of 3, each throw's pins, running totals)", () => {
  const SEVEN = "x0a0p60h0";
  function quickAfter(tokens: string[]): BowlingMatchView {
    const key = `quick-view-test-${++seq}`;
    let moves = "";
    for (const token of tokens) {
      const out = playBowlingMatch(moves, token, still, key, "quick");
      if (!out.ok) throw new Error(out.reason);
      moves = out.moves;
    }
    return bowlingMatchView(replayBowlingMatch(moves, still, key, "quick")!, "quick");
  }

  it("counts the throw being made by whoever is up, 1 to 3, and none once over", () => {
    expect(throwNow(quickAfter([]))).toBe(1);
    expect(throwNow(quickAfter([SEVEN]))).toBe(1);
    expect(throwNow(quickAfter([SEVEN, SEVEN]))).toBe(2);
    expect(throwNow(quickAfter([SEVEN, SEVEN, SEVEN, SEVEN, SEVEN]))).toBe(3);
    expect(throwNow(quickAfter([SEVEN, SEVEN, SEVEN, SEVEN, SEVEN, SEVEN]))).toBeNull();
  });

  it("lays a row out as three throws (null for one not shown yet) and adds the pins shown so far", () => {
    expect(quickCells([])).toEqual([null, null, null]);
    expect(quickCells([7])).toEqual([7, null, null]);
    expect(quickCells([10, 0, 3])).toEqual([10, 0, 3]);
    expect(pinsTotal([])).toBe(0);
    expect(pinsTotal([10, 0, 3])).toBe(13);
    // The sheet waits for playback: totals from the shown counts only.
    const view = quickAfter([STRIKE, SEVEN, G, STRIKE]);
    const shown = countsShown(view.throws, 3);
    expect(shown).toEqual([[10, 0], [7]]);
    expect(shown.map(pinsTotal)).toEqual([10, 7]);
    expect(countsShown(view.throws, 4).map(pinsTotal)).toEqual([10, 17]);
    expect(totalsFor(quickAfter([STRIKE, SEVEN, STRIKE, SEVEN, STRIKE, SEVEN]), 2)).toEqual({ you: 21, them: 30 });
  });

  it("says the turn passing after every throw, every throw from a full rack, and the result after the sixth", () => {
    const t = DICTIONARIES.en.games.bowling;
    const view = quickAfter([STRIKE, SEVEN, G, SEVEN, STRIKE, G]);
    const queue = replayQueue(t, view, view.throws, { you: 1, youName: "You", themName: "Sam", yourTurn: "YOURS", theirTurn: "THEIRS", result: "RESULT" });
    expect(queue).toHaveLength(6);
    expect(queue.slice(0, 5).map((q) => q.text.endsWith(q.thrown.player === 0 ? "THEIRS" : "YOURS"))).toEqual([true, true, true, true, true]);
    // Every throw is from a full rack, so ten pins is always a strike, never a spare.
    expect(queue[0].text).toContain(format(t.announce.strike, { name: "You" }));
    expect(queue[4].text).toContain(format(t.announce.strike, { name: "You" }));
    expect(queue[5].text.endsWith("RESULT")).toBe(true);
    expect(queue.every((q) => q.thrown.before === FULL_RACK)).toBe(true);
  });

  it("formats 'Throw n of 3' and the format label in every language, no placeholder left", () => {
    for (const [locale, dict] of Object.entries(DICTIONARIES)) {
      const bt = dict.games.bowling.together;
      const line = format(bt.throwOf, { n: 2, total: 3 });
      expect(line, locale).toContain("2");
      expect(line, locale).toContain("3");
      expect(line, locale).not.toMatch(/[{}]/);
      for (const text of [format(bt.quickBadge, { n: 3 }), format(bt.formatQuickAbout, { n: 3 }), format(bt.throwHeader, { n: 1 })]) {
        expect(text, locale).not.toMatch(/[{}]/);
      }
      for (const text of [bt.formatLabel, bt.formatFull, bt.formatFullAbout, bt.formatQuick, bt.quickRules, bt.quickCaption]) {
        expect(text.trim().length, locale).toBeGreaterThan(3);
      }
      if (locale !== "en") expect(bt.quickRules, locale).not.toBe(DICTIONARIES.en.games.bowling.together.quickRules);
    }
  });
});
