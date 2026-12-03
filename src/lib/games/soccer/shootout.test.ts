import { describe, expect, it } from "vitest";
import {
  SHOOTOUT_MAX_KICKS,
  SHOOTOUT_MAX_KICKS_PER_SIDE,
  decide,
  formatDive,
  formatKick,
  inSuddenDeath,
  newShootout,
  nextKicker,
  parseChoiceList,
  parseDive,
  parseKick,
  playKick,
  type ShootoutState,
} from "@/lib/games/soccer/shootout";
import { resolveKick, type Dive, type Kick } from "@/lib/games/soccer/resolver";

// Shootout rules: five each, the early end when the lead can't be caught, sudden death one round at a time, the cap
// (ten kicks each) and its documented tie-break (a draw), the turn order, and canonical tokens.

describe("decide", () => {
  it("ends early once the lead can't be caught in the five", () => {
    expect(decide([3, 0], [3, 2])).toEqual({ winner: null, end: null });
    expect(decide([3, 0], [3, 3])).toEqual({ winner: 0, end: "early" });
    expect(decide([0, 3], [3, 3])).toEqual({ winner: 1, end: "early" });
    expect(decide([2, 0], [5, 4])).toEqual({ winner: 0, end: "early" });
    expect(decide([4, 3], [5, 4])).toEqual({ winner: null, end: null });
    expect(decide([4, 3], [5, 5])).toEqual({ winner: 0, end: "five" });
    expect(decide([3, 3], [5, 5])).toEqual({ winner: null, end: null });
  });

  it("decides sudden death only after a full round, and calls a draw at the cap", () => {
    expect(decide([4, 3], [6, 5])).toEqual({ winner: null, end: null });
    expect(decide([4, 3], [6, 6])).toEqual({ winner: 0, end: "sudden_death" });
    expect(decide([3, 4], [7, 7])).toEqual({ winner: 1, end: "sudden_death" });
    expect(decide([5, 5], [9, 9])).toEqual({ winner: null, end: null });
    expect(decide([5, 5], [SHOOTOUT_MAX_KICKS_PER_SIDE, SHOOTOUT_MAX_KICKS_PER_SIDE])).toEqual({ winner: null, end: "draw" });
  });
});

/** Finds a kick/dive pair that resolves to `want` for the next kick of `state` with `seed`. */
function forced(state: ShootoutState, seed: number, want: "goal" | "miss"): { kick: Kick; dive: Dive } {
  for (let col = 1; col < 6; col++)
    for (let power = 1; power <= 9; power++)
      for (const dive of [{ col: 2, row: 0 }, { col: 0, row: 1 }] as Dive[]) {
        const kick = { col, row: 1, power, curl: 0 };
        const r = resolveKick(seed, state.kicks.length, kick, dive);
        if (want === "goal" ? r.outcome === "goal" : r.outcome !== "goal") return { kick, dive };
      }
  throw new Error("no forced kick");
}

function run(seed: number, script: ("goal" | "miss")[]): ShootoutState {
  let s = newShootout();
  for (const want of script) {
    const { kick, dive } = forced(s, seed, want);
    s = playKick(s, seed, kick, dive)!;
    expect(s).not.toBeNull();
  }
  return s;
}

describe("playKick", () => {
  it("alternates kickers, side 0 first, and counts goals", () => {
    const s = run(7, ["goal", "miss", "goal"]);
    expect(s.kicks.map((k) => k.kicker)).toEqual([0, 1, 0]);
    expect(s.goals).toEqual([2, 0]);
    expect(s.taken).toEqual([2, 1]);
    expect(nextKicker(s)).toBe(1);
  });

  it("ends early and then refuses more kicks", () => {
    // A scores 3, B misses 3: over after B's third kick.
    const s = run(11, ["goal", "miss", "goal", "miss", "goal", "miss"]);
    expect(s).toMatchObject({ over: true, winner: 0, end: "early", goals: [3, 0] });
    expect(playKick(s, 11, { col: 3, row: 1, power: 5, curl: 0 }, { col: 1, row: 0 })).toBeNull();
  });

  it("goes to sudden death after level fives and ends on the first uneven round", () => {
    const five = Array.from({ length: 10 }, () => "goal" as const);
    const s = run(13, [...five, "goal", "goal", "miss"]);
    expect(inSuddenDeath(s)).toBe(true);
    expect(s.over).toBe(false);
    const done = run(13, [...five, "goal", "goal", "miss", "goal"]);
    expect(done).toMatchObject({ over: true, winner: 1, end: "sudden_death", goals: [6, 7] });
  });

  it("calls a draw when sudden death reaches its cap level", () => {
    const s = run(17, Array.from({ length: SHOOTOUT_MAX_KICKS }, () => "goal" as const));
    expect(s).toMatchObject({ over: true, winner: null, end: "draw", goals: [10, 10] });
    expect(s.kicks).toHaveLength(SHOOTOUT_MAX_KICKS);
  });

  it("refuses inputs off the grid", () => {
    expect(playKick(newShootout(), 1, { col: 9, row: 0, power: 5, curl: 0 }, { col: 0, row: 0 })).toBeNull();
    expect(playKick(newShootout(), 1, { col: 3, row: 0, power: 5, curl: 0 }, { col: 3, row: 0 })).toBeNull();
  });
});

describe("tokens", () => {
  it("round-trips kicks and dives in one canonical spelling", () => {
    for (let col = 0; col < 7; col++)
      for (let row = 0; row < 3; row++)
        for (let power = 1; power <= 9; power++)
          for (let curl = -3; curl <= 3; curl++) {
            const k = { col, row, power, curl };
            expect(parseKick(formatKick(k))).toEqual(k);
          }
    expect(formatKick({ col: 5, row: 2, power: 7, curl: 0 })).toBe("K527d");
    expect(formatDive({ col: 2, row: 1 })).toBe("D21");
    expect(parseDive("D21")).toEqual({ col: 2, row: 1 });
    for (const bad of ["K727d", "K530d", "K52 7d", "k527d", "K527h", "D30", "D02", "D2", "", "K527dd"]) {
      expect(parseKick(bad)).toBeNull();
      expect(parseDive(bad)).toBeNull();
    }
    expect(parseChoiceList("K527d D21")).toEqual(["K527d", "D21"]);
    expect(parseChoiceList("")).toEqual([]);
    expect(parseChoiceList("K527d  D21")).toBeNull();
    expect(parseChoiceList("K527d,D21")).toBeNull();
  });
});
