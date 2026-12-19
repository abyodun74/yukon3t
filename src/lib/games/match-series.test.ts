import { describe, expect, it } from "vitest";
import { MATCH_IDLE_TTL_MS, playAgainView, seriesViewOf, type MatchEnd, type MatchStatus } from "@/lib/games/matches";
import {
  SERIES_BEST_OF,
  SERIES_MAX_GAMES,
  SERIES_WINS_NEEDED,
  nextSeriesGame,
  seriesNextFirstMover,
  seriesRootOf,
  seriesState,
  type SeriesGameRow,
} from "@/lib/games/match-series";

// Best of three (Games hub Phase D), pure rules: the tally from the series' own games, first to two, draws for nobody,
// the five-game cap, resignations, early ends (abandoned / ended / never accepted / a week without a next game), the
// alternating first move, and a fuzz of random series against a plain oracle.

const A = "cplayeraaaa1";
const B = "cplayerbbbb1";
const T0 = new Date("2026-12-10T12:00:00Z");
const NOW = new Date(T0.getTime() + 60 * 60 * 1000);

/** One way a game can end: A or B takes it (a line, a checkmate...), a draw, A or B resigns, or no result. */
type Result = "A" | "B" | "draw" | "resignA" | "resignB" | "abandoned" | "ended";

function finished(result: Result): Pick<SeriesGameRow, "status" | "winnerId" | "endReason"> {
  switch (result) {
    case "A":
      return { status: "FINISHED", winnerId: A, endReason: "FOUR_IN_A_ROW" };
    case "B":
      return { status: "FINISHED", winnerId: B, endReason: "CHECKMATE" };
    case "draw":
      return { status: "FINISHED", winnerId: null, endReason: "DRAW" };
    case "resignA":
      return { status: "FINISHED", winnerId: B, endReason: "RESIGNED" };
    case "resignB":
      return { status: "FINISHED", winnerId: A, endReason: "RESIGNED" };
    case "abandoned":
      return { status: "FINISHED", winnerId: null, endReason: "ABANDONED" };
    case "ended":
      return { status: "FINISHED", winnerId: null, endReason: "ENDED" };
  }
}

/**
 * The rows of a series played out game by game (A invited B to game 1, so B moves first in it), each later game's first
 * mover from seriesNextFirstMover, and an optional last game still being played.
 */
function series(results: Result[], options: { playing?: boolean; finishedAt?: Date } = {}): SeriesGameRow[] {
  const rows: SeriesGameRow[] = [];
  const total = results.length + (options.playing ? 1 : 0);
  for (let i = 0; i < total; i++) {
    const firstMoverId = i === 0 ? B : seriesNextFirstMover(rows[i - 1]);
    const result = results[i];
    rows.push({
      id: `cgame${i + 1}`,
      inviterId: i === 0 ? A : firstMoverId === A ? B : A,
      inviteeId: i === 0 ? B : firstMoverId,
      firstMoverId,
      ...(result ? finished(result) : { status: "ACTIVE" as MatchStatus, winnerId: null, endReason: null }),
      finishedAt: result ? (i === total - 1 && options.finishedAt ? options.finishedAt : T0) : null,
      seriesGame: i + 1,
      seriesId: i === 0 ? null : "cgame1",
    });
  }
  return rows;
}

describe("constants", () => {
  it("are a best of three, first to two, at most five games", () => {
    expect([SERIES_BEST_OF, SERIES_WINS_NEEDED, SERIES_MAX_GAMES]).toEqual([3, 2, 5]);
  });
});

describe("seriesRootOf", () => {
  it("is the first game's id for every game of a series, and null for a single game", () => {
    expect(seriesRootOf({ id: "g1", seriesGame: 1, seriesId: null })).toBe("g1");
    expect(seriesRootOf({ id: "g3", seriesGame: 3, seriesId: "g1" })).toBe("g1");
    expect(seriesRootOf({ id: "s", seriesGame: null, seriesId: null })).toBeNull();
    expect(seriesRootOf({ id: "s" })).toBeNull();
    // Shapes the database CHECK refuses read as no series.
    expect(seriesRootOf({ id: "x", seriesGame: 1, seriesId: "g1" })).toBeNull();
    expect(seriesRootOf({ id: "x", seriesGame: 2, seriesId: null })).toBeNull();
  });
});

describe("seriesState", () => {
  it("counts the games each player took, and is over at two", () => {
    expect(seriesState(series(["A"]), NOW)).toMatchObject({ games: 1, taken: { [A]: 1, [B]: 0 }, over: false, outcome: null });
    expect(seriesState(series(["A", "B"]), NOW)).toMatchObject({ games: 2, taken: { [A]: 1, [B]: 1 }, over: false });
    expect(seriesState(series(["A", "A"]), NOW)).toMatchObject({ games: 2, taken: { [A]: 2, [B]: 0 }, over: true, outcome: { takenBy: A } });
    expect(seriesState(series(["B", "A", "B"]), NOW)).toMatchObject({ games: 3, taken: { [A]: 1, [B]: 2 }, over: true, outcome: { takenBy: B } });
  });

  it("counts a draw for nobody, and a resignation as a game taken by the other player", () => {
    expect(seriesState(series(["draw", "draw"]), NOW)).toMatchObject({ taken: { [A]: 0, [B]: 0 }, over: false });
    expect(seriesState(series(["resignA"]), NOW)).toMatchObject({ taken: { [A]: 0, [B]: 1 } });
    expect(seriesState(series(["resignA", "draw", "resignA"]), NOW)).toMatchObject({ taken: { [A]: 0, [B]: 2 }, outcome: { takenBy: B } });
    expect(seriesState(series(["resignB", "A"]), NOW)).toMatchObject({ outcome: { takenBy: A } });
  });

  it("ends level after five games with a real result when nobody took two, whatever the count", () => {
    expect(seriesState(series(["draw", "draw", "draw", "draw", "draw"]), NOW)).toMatchObject({ games: 5, over: true, outcome: "level", taken: { [A]: 0, [B]: 0 } });
    expect(seriesState(series(["A", "draw", "draw", "B", "draw"]), NOW)).toMatchObject({ games: 5, over: true, outcome: "level", taken: { [A]: 1, [B]: 1 } });
    expect(seriesState(series(["A", "draw", "draw", "draw", "draw"]), NOW)).toMatchObject({ outcome: "level", taken: { [A]: 1, [B]: 0 } });
    // The fifth game decides it when it is someone's second.
    expect(seriesState(series(["A", "draw", "draw", "B", "B"]), NOW)).toMatchObject({ games: 5, outcome: { takenBy: B } });
    // Still going while the fifth game is played.
    expect(seriesState(series(["A", "draw", "draw", "B"], { playing: true }), NOW)).toMatchObject({ games: 5, over: false, outcome: null });
  });

  it("ends early, with no result but the tally kept, when a game is abandoned or ended", () => {
    expect(seriesState(series(["A", "abandoned"]), NOW)).toMatchObject({ games: 2, over: true, outcome: "ended", taken: { [A]: 1, [B]: 0 } });
    expect(seriesState(series(["ended"]), NOW)).toMatchObject({ games: 1, over: true, outcome: "ended" });
  });

  it("ends early when the first invite was never accepted", () => {
    for (const status of ["DECLINED", "CANCELLED", "EXPIRED"] as const) {
      const [first] = series([], { playing: true });
      expect(seriesState([{ ...first, status }], NOW), status).toMatchObject({ over: true, outcome: "ended" });
    }
    const [invited] = series([], { playing: true });
    expect(seriesState([{ ...invited, status: "INVITED" }], NOW)).toMatchObject({ games: 1, over: false, outcome: null });
  });

  it("ends early once a week passes after the last game with no next game, and not a moment before", () => {
    const at = (ms: number) => seriesState(series(["A"], { finishedAt: T0 }), new Date(T0.getTime() + ms));
    expect(at(MATCH_IDLE_TTL_MS - 1)).toMatchObject({ over: false, outcome: null });
    expect(at(MATCH_IDLE_TTL_MS)).toMatchObject({ over: true, outcome: "ended", taken: { [A]: 1, [B]: 0 } });
    // A decided series stays decided; a game being played isn't idle in this sense (its own lapse ends it).
    expect(seriesState(series(["A", "A"]), new Date(T0.getTime() + 2 * MATCH_IDLE_TTL_MS))).toMatchObject({ outcome: { takenBy: A } });
    expect(seriesState(series(["A"], { playing: true }), new Date(T0.getTime() + 2 * MATCH_IDLE_TTL_MS))).toMatchObject({ over: false });
  });

  it("reads games in number order, ignores rows of other series and anything after the deciding game", () => {
    const rows = series(["A", "B", "A"]);
    const other = { ...rows[1], id: "cother", seriesId: "celsewhere" };
    const extra = { ...rows[2], id: "cextra", seriesGame: 4, ...finished("B") };
    const state = seriesState([extra, rows[2], other, rows[0], rows[1]], NOW);
    expect(state).toMatchObject({ rootId: "cgame1", games: 3, lastId: "cgame3", outcome: { takenBy: A }, taken: { [A]: 2, [B]: 1 } });
    expect(state!.ids).toEqual(["cgame1", "cgame2", "cgame3", "cextra"]);
    expect(seriesState([rows[1], rows[2]], NOW)).toBeNull();
  });
});

describe("the next game", () => {
  it("alternates the first move game after game (B, A, B, A, B), a null first mover reading as the invitee", () => {
    const rows = series(["draw", "draw", "draw", "draw"], { playing: true });
    expect(rows.map((r) => r.firstMoverId)).toEqual([B, A, B, A, B]);
    expect(seriesNextFirstMover({ inviterId: A, inviteeId: B, firstMoverId: null })).toBe(A);
    expect(seriesNextFirstMover({ inviterId: A, inviteeId: B, firstMoverId: A })).toBe(B);
  });

  it("is numbered after the latest game, only from that game, only while the series goes on", () => {
    const rows = series(["A"]);
    const state = seriesState(rows, NOW)!;
    expect(nextSeriesGame(state, rows[0])).toBe(2);
    const two = series(["A", "B"]);
    expect(nextSeriesGame(seriesState(two, NOW)!, two[0])).toBeNull();
    expect(nextSeriesGame(seriesState(two, NOW)!, two[1])).toBe(3);
    const over = series(["A", "A"]);
    expect(nextSeriesGame(seriesState(over, NOW)!, over[1])).toBeNull();
    const playing = series(["A"], { playing: true });
    expect(nextSeriesGame(seriesState(playing, NOW)!, playing[1])).toBeNull();
    const five = series(["draw", "draw", "draw", "draw", "draw"]);
    expect(nextSeriesGame(seriesState(five, NOW)!, five[4])).toBeNull();
    const idle = series(["A"]);
    expect(nextSeriesGame(seriesState(idle, new Date(T0.getTime() + MATCH_IDLE_TTL_MS))!, idle[0])).toBeNull();
  });
});

describe("what each player sees", () => {
  it("mirrors the tally and the outcome for the two players", () => {
    const rows = series(["A", "draw", "B", "A"]);
    const state = seriesState(rows, NOW)!;
    const last = { ...rows[3], seriesGame: 4 };
    expect(seriesViewOf(state, last, A)).toEqual({ game: 4, you: 2, them: 1, over: true, outcome: "you", bestOf: SERIES_BEST_OF });
    expect(seriesViewOf(state, last, B)).toEqual({ game: 4, you: 1, them: 2, over: true, outcome: "them", bestOf: SERIES_BEST_OF });
    const level = seriesState(series(["draw", "draw", "draw", "draw", "draw"]), NOW)!;
    expect(seriesViewOf(level, rows[0], A)).toMatchObject({ game: 1, outcome: "level" });
    expect(seriesViewOf(seriesState(series(["A", "ended"]), NOW)!, rows[1], B)).toMatchObject({ game: 2, you: 0, them: 1, outcome: "ended" });
  });

  it("says Next game while the series goes on and a new best of three once it is over; a single game has no kind", () => {
    const going = series(["A"]);
    const state = seriesState(going, NOW)!;
    const done = { status: "FINISHED" as const, endReason: "FOUR_IN_A_ROW" as MatchEnd };
    expect(playAgainView(done, A, null)).toEqual({ state: "available" });
    expect(playAgainView(done, A, null, state)).toEqual({ state: "available", kind: "game" });
    const withNext = seriesState(series(["A"], { playing: true }), NOW)!;
    expect(playAgainView(done, A, { id: "cgame2", status: "ACTIVE", inviterId: B }, withNext)).toEqual({ state: "started", matchId: "cgame2", kind: "game" });
    const over = seriesState(series(["A", "A"]), NOW)!;
    expect(playAgainView(done, A, null, over)).toEqual({ state: "available", kind: "series" });
    expect(playAgainView(done, A, { id: "cnew", status: "INVITED", inviterId: B }, over)).toEqual({ state: "invitedYou", matchId: "cnew", kind: "series" });
    expect(playAgainView({ status: "FINISHED", endReason: "ABANDONED" }, A, null, over)).toBeNull();
  });
});

describe("fuzz: random series against a plain oracle", () => {
  // A tiny deterministic generator (no Math.random: a failure reproduces).
  function rng(seed: number) {
    let s = seed >>> 0;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 2 ** 32;
    };
  }
  const RESULTS: Result[] = ["A", "B", "draw", "resignA", "resignB", "abandoned", "ended"];

  /** Plays results one by one with nothing but counting: who has two, five games, an early end. */
  function oracle(results: Result[]) {
    let a = 0;
    let b = 0;
    for (let i = 0; i < results.length; i++) {
      const r = results[i];
      if (r === "abandoned" || r === "ended") return { played: i + 1, a, b, outcome: "ended" as const };
      if (r === "A" || r === "resignB") a++;
      if (r === "B" || r === "resignA") b++;
      if (a === 2) return { played: i + 1, a, b, outcome: A };
      if (b === 2) return { played: i + 1, a, b, outcome: B };
      if (i + 1 === 5) return { played: 5, a, b, outcome: "level" as const };
    }
    return { played: results.length, a, b, outcome: null };
  }

  it("agrees with the oracle on 5000 random series, game by game", () => {
    const next = rng(20261218);
    for (let run = 0; run < 5000; run++) {
      const length = 1 + Math.floor(next() * 8);
      const results = Array.from({ length }, () => RESULTS[Math.floor(next() * RESULTS.length)]);
      const want = oracle(results);
      // Only the games the app would have let them start (a next game needs the series still going).
      const played = results.slice(0, want.played);
      const rows = series(played);
      const state = seriesState(rows, NOW)!;
      expect(state.games, JSON.stringify(results)).toBe(want.played);
      expect([state.taken[A], state.taken[B]], JSON.stringify(results)).toEqual([want.a, want.b]);
      const outcome = state.outcome === null || typeof state.outcome === "string" ? state.outcome : state.outcome.takenBy;
      expect(outcome, JSON.stringify(results)).toBe(want.outcome);
      expect(state.over).toBe(want.outcome !== null);
      // Next game exactly when the series goes on; and every row (even ones the app would never make) changes nothing.
      expect(nextSeriesGame(state, rows[rows.length - 1]) !== null).toBe(want.outcome === null);
      if (results.length > played.length) {
        const all = series(results.slice(0, SERIES_MAX_GAMES));
        expect(seriesState(all, NOW)).toMatchObject({ taken: state.taken, outcome: state.outcome });
      }
      // The two players' views mirror each other.
      const va = seriesViewOf(state, rows[0], A);
      const vb = seriesViewOf(state, rows[0], B);
      expect([va.you, va.them]).toEqual([vb.them, vb.you]);
      // The first move alternates through the whole series.
      for (let i = 1; i < rows.length; i++) expect(rows[i].firstMoverId).not.toBe(rows[i - 1].firstMoverId);
    }
  });
});
