import { describe, expect, it } from "vitest";
import {
  AIM_COLS,
  AIM_ROWS,
  BALL_RADIUS_CM,
  CURL_MAX,
  GOAL_HALF_WIDTH_CM,
  GOAL_HEIGHT_CM,
  KEEPER_COLS,
  KEEPER_ROWS,
  POWER_MAX,
  POWER_MIN,
  isDive,
  isKick,
  keeperReachCm,
  kickSpreadCm,
  resolveKick,
  spotOf,
  zoneOfCell,
  type Dive,
  type Kick,
} from "@/lib/games/soccer/resolver";
import { hashString } from "@/lib/games/seeded";

// The kick resolver: deterministic over many seeded kicks (the same inputs always give the same result, field by
// field), integer-only results, the outcome classes in the right places, more misses with more power, the keeper
// saving only near the zone dived to, and every input outside the integer grid refused.

function allKicks(): Kick[] {
  const out: Kick[] = [];
  for (let col = 0; col < AIM_COLS; col++)
    for (let row = 0; row < AIM_ROWS; row++)
      for (let power = POWER_MIN; power <= POWER_MAX; power += 4)
        for (const curl of [-CURL_MAX, 0, CURL_MAX]) out.push({ col, row, power, curl });
  return out;
}
const DIVES: Dive[] = [];
for (let col = 0; col < KEEPER_COLS; col++) for (let row = 0; row < KEEPER_ROWS; row++) DIVES.push({ col, row });

describe("resolveKick", () => {
  it("is deterministic over thousands of seeded kicks, with integer results", () => {
    const kicks = allKicks();
    let digest = 0x811c9dc5;
    for (let i = 0; i < 4000; i++) {
      const seed = hashString(`det:${i}`);
      const kick = kicks[i % kicks.length];
      const dive = DIVES[i % DIVES.length];
      const a = resolveKick(seed, i % 20, kick, dive);
      const b = resolveKick(seed, i % 20, { ...kick }, { ...dive });
      expect(b).toEqual(a);
      expect(Number.isInteger(a.x) && Number.isInteger(a.y)).toBe(true);
      digest = hashString(`${digest}:${a.outcome}:${a.x}:${a.y}`);
    }
    // Pinned: any change to the resolver's maths or randomness changes this (and must change it on purpose).
    expect(digest).toBe(PINNED_DIGEST);
  });

  it("gives different kicks of the same deal their own randomness", () => {
    const kick: Kick = { col: 1, row: 2, power: 7, curl: 0 };
    const xs = new Set<number>();
    for (let n = 0; n < 20; n++) xs.add(resolveKick(12345, n, kick, { col: 1, row: 0 }).x);
    expect(xs.size).toBeGreaterThan(10);
  });

  it("classifies over, wide, post, bar, saved and goal by where the ball ends", () => {
    for (let i = 0; i < 6000; i++) {
      const kick = allKicks()[i % allKicks().length];
      const r = resolveKick(hashString(`cls:${i}`), i % 20, kick, DIVES[i % 6]);
      const ax = Math.abs(r.x);
      expect(r.y).toBeGreaterThanOrEqual(BALL_RADIUS_CM);
      if (r.outcome === "over") expect(r.y).toBeGreaterThanOrEqual(GOAL_HEIGHT_CM + BALL_RADIUS_CM);
      else if (r.outcome === "wide") expect(ax).toBeGreaterThanOrEqual(GOAL_HALF_WIDTH_CM + BALL_RADIUS_CM);
      else if (r.outcome === "post") expect(ax).toBeGreaterThan(GOAL_HALF_WIDTH_CM - BALL_RADIUS_CM);
      else if (r.outcome === "bar") expect(r.y).toBeGreaterThan(GOAL_HEIGHT_CM - BALL_RADIUS_CM);
      else {
        expect(ax).toBeLessThanOrEqual(GOAL_HALF_WIDTH_CM - BALL_RADIUS_CM);
        expect(r.y).toBeLessThanOrEqual(GOAL_HEIGHT_CM - BALL_RADIUS_CM);
      }
    }
  });

  it("misses the target more often the harder the kick", () => {
    const missRate = (power: number) => {
      let misses = 0;
      for (let i = 0; i < 3000; i++) {
        const r = resolveKick(hashString(`pw:${i}`), i % 20, { col: 1, row: 2, power, curl: 0 }, { col: 1, row: 0 });
        if (r.outcome !== "goal" && r.outcome !== "saved") misses++;
      }
      return misses / 3000;
    };
    const rates = [1, 3, 5, 7, 9].map(missRate);
    for (let i = 1; i < rates.length; i++) expect(rates[i]).toBeGreaterThanOrEqual(rates[i - 1]);
    expect(rates[0]).toBe(0);
    expect(rates[4]).toBeGreaterThan(0.25);
    expect(kickSpreadCm(9, 0)).toBeGreaterThan(kickSpreadCm(1, 0));
    expect(kickSpreadCm(5, 2)).toBeGreaterThan(kickSpreadCm(5, 0));
    expect(keeperReachCm(9, 0)).toBeLessThan(keeperReachCm(1, 0));
  });

  it("saves only near the zone the keeper dived to: the right guess saves a firm corner, the wrong one never", () => {
    let saved = 0;
    for (let i = 0; i < 500; i++) {
      const kick: Kick = { col: 1, row: 2, power: 4, curl: 0 };
      const right = resolveKick(hashString(`sv:${i}`), 0, kick, { col: 0, row: 1 });
      const wrong = resolveKick(hashString(`sv:${i}`), 0, kick, { col: 2, row: 0 });
      expect(wrong.outcome).not.toBe("saved");
      if (right.outcome === "saved") saved++;
      // The keeper never changes where the ball goes.
      expect([right.x, right.y]).toEqual([wrong.x, wrong.y]);
    }
    expect(saved).toBeGreaterThan(400);
  });

  it("refuses anything off the integer grid", () => {
    expect(isKick({ col: 3, row: 1, power: 5, curl: 0 })).toBe(true);
    for (const bad of [
      { col: 7, row: 1, power: 5, curl: 0 },
      { col: 3, row: 3, power: 5, curl: 0 },
      { col: 3, row: 1, power: 0, curl: 0 },
      { col: 3, row: 1, power: 10, curl: 0 },
      { col: 3, row: 1, power: 5, curl: 4 },
      { col: 2.5, row: 1, power: 5, curl: 0 },
      { col: "3", row: 1, power: 5, curl: 0 },
      null,
    ]) {
      expect(isKick(bad)).toBe(false);
      expect(() => resolveKick(1, 0, bad as Kick, { col: 0, row: 0 })).toThrow();
    }
    expect(isDive({ col: 2, row: 1 })).toBe(true);
    expect(isDive({ col: 3, row: 0 })).toBe(false);
    expect(isDive({ col: 0, row: 2 })).toBe(false);
    expect(() => resolveKick(1, -1, { col: 3, row: 1, power: 5, curl: 0 }, { col: 0, row: 0 })).toThrow();
  });

  it("names spots and the zone a cell falls in", () => {
    expect(spotOf(-300, 200)).toEqual({ v: "top", h: "left" });
    expect(spotOf(0, 40)).toEqual({ v: "bottom", h: "centre" });
    expect(spotOf(250, 120)).toEqual({ v: "middle", h: "right" });
    expect(zoneOfCell(0, 0)).toEqual({ col: 0, row: 0 });
    expect(zoneOfCell(3, 2)).toEqual({ col: 1, row: 1 });
    expect(zoneOfCell(6, 1)).toEqual({ col: 2, row: 1 });
  });
});

// Set once from a run of this exact resolver (see the first test).
const PINNED_DIGEST = 3240854201;
