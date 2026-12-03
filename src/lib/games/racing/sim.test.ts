import { describe, expect, it } from "vitest";
import { HEADING_UNITS, TRIG_ONE, headingDelta, icos, isin, trigTableChecksum, wrapHeading } from "@/lib/games/racing/fixed";
import {
  GRASS_TOP_SPEED,
  PEDAL_BRAKE,
  PEDAL_COAST,
  PEDAL_GAS,
  TOP_SPEED,
  locate,
  startState,
  stateChecksum,
  stepCar,
  type CarState,
  type Pedal,
} from "@/lib/games/racing/sim";
import { CHECKPOINTS_PER_LAP, TRACK_KEYS, getTrack } from "@/lib/games/racing/tracks";
import { seededRandom } from "@/lib/games/seeded";

// The Ghost Racing simulation (sim.ts, fixed.ts): integer-only, deterministic, pinned. Checksums here are the contract
// between the board and the server: if one changes, every saved run and shared ghost replays differently, so a change
// must be deliberate (and shared ghosts would need a migration or to be dropped).

function randomRun(trackKey: (typeof TRACK_KEYS)[number], seed: number, ticks: number): CarState {
  const t = getTrack(trackKey);
  const r = seededRandom(seed);
  const s = startState(t);
  for (let i = 0; i < ticks; i++) {
    const steer = Math.floor(r() * 7) - 3;
    const pedal = (r() < 0.7 ? 1 : r() < 0.5 ? 0 : 2) as Pedal;
    stepCar(t, s, steer, pedal);
  }
  return s;
}

describe("fixed-point trigonometry", () => {
  it("is a pinned integer table close to the real functions", () => {
    expect(trigTableChecksum()).toBe(4066122629);
    expect([isin(0), isin(16384), icos(0), isin(8192)]).toEqual([0, TRIG_ONE, TRIG_ONE, 11585]);
    for (let h = 0; h < HEADING_UNITS; h += 97) {
      const a = ((h >> 4) * 2 * Math.PI) / 4096;
      expect(Math.abs(isin(h) - Math.sin(a) * TRIG_ONE)).toBeLessThanOrEqual(1);
      expect(Math.abs(icos(h) - Math.cos(a) * TRIG_ONE)).toBeLessThanOrEqual(1);
    }
  });

  it("wraps headings and measures the shortest turn", () => {
    expect(wrapHeading(-1)).toBe(HEADING_UNITS - 1);
    expect(wrapHeading(HEADING_UNITS + 5)).toBe(5);
    expect(headingDelta(100, HEADING_UNITS - 100)).toBe(-200);
    expect(headingDelta(HEADING_UNITS - 100, 100)).toBe(200);
  });
});

describe("the simulation is deterministic", () => {
  it("gives the same state for the same inputs, and a pinned checksum", () => {
    const a = randomRun("quarry", 99, 3000);
    const b = randomRun("quarry", 99, 3000);
    expect(stateChecksum(a)).toBe(stateChecksum(b));
    expect(stateChecksum(a)).toBe(1878918939);
    for (const key of TRACK_KEYS) {
      for (let seed = 1; seed <= 4; seed++) {
        expect(stateChecksum(randomRun(key, seed, 1500))).toBe(stateChecksum(randomRun(key, seed, 1500)));
      }
    }
  });

  it("keeps every quantity a whole number", () => {
    const s = randomRun("lantern", 7, 2000);
    for (const v of [s.x, s.y, s.h, s.v, s.lat]) expect(Number.isInteger(v)).toBe(true);
  });

  it("steers the same amount both ways", () => {
    const t = getTrack("harbour");
    const left = startState(t);
    const right = startState(t);
    // On the road, short of the grass and the barrier (which aren't symmetric on a real track).
    for (let i = 0; i < 40; i++) {
      stepCar(t, left, -2, PEDAL_GAS);
      stepCar(t, right, 2, PEDAL_GAS);
    }
    expect(left.onGrass || right.onGrass || left.barrierTicks + right.barrierTicks > 0).toBe(false);
    expect(headingDelta(t.heading[1], left.h)).toBe(-headingDelta(t.heading[1], right.h));
    expect(left.v).toBe(right.v);
  });
});

describe("the car", () => {
  it("accelerates up to its top speed, coasts down slowly and brakes hard", () => {
    const t = getTrack("harbour");
    const s = startState(t);
    for (let i = 0; i < 60; i++) stepCar(t, s, 0, PEDAL_GAS);
    const afterSecond = s.v;
    expect(afterSecond).toBeGreaterThan(0);
    expect(afterSecond).toBeLessThan(TOP_SPEED);
    const coast = { ...s };
    stepCar(t, coast, 0, PEDAL_COAST);
    const brake = { ...s };
    stepCar(t, brake, 0, PEDAL_BRAKE);
    expect(coast.v).toBeLessThan(afterSecond);
    expect(brake.v).toBeLessThan(coast.v);
    for (let i = 0; i < 2000 && s.v < TOP_SPEED; i++) stepCar(t, s, 0, PEDAL_GAS);
    expect(s.v).toBeLessThanOrEqual(TOP_SPEED);
  });

  it("stays inside the barrier and loses speed against it", () => {
    for (const key of TRACK_KEYS) {
      const t = getTrack(key);
      const s = startState(t);
      for (let i = 0; i < 1200; i++) {
        stepCar(t, s, 3, PEDAL_GAS);
        expect(Math.abs(s.lat)).toBeLessThanOrEqual(t.barrier);
      }
      expect(s.barrierTicks).toBeGreaterThan(0);
    }
  });

  it("is slowed on the grass beyond the kerb", () => {
    const t = getTrack("harbour");
    const s: CarState = { ...startState(t), lat: t.kerbOuter + 65536, onGrass: true, v: TOP_SPEED };
    stepCar(t, s, 0, PEDAL_GAS);
    // Moved back on to the centre line's position for the test, the speed drop happened while it counted as grass.
    expect(s.v).toBeLessThan(TOP_SPEED);
    const g: CarState = { ...startState(t), onGrass: true, v: 0 };
    for (let i = 0; i < 600; i++) {
      g.onGrass = true;
      stepCar(t, g, 0, PEDAL_GAS);
      if (!g.onGrass) g.onGrass = true;
    }
    expect(g.v).toBeLessThanOrEqual(GRASS_TOP_SPEED);
  });
});

describe("laps and checkpoints", () => {
  /** Puts the car on segment `seg` along the line at speed, due checkpoint `nextCp`. */
  function placed(key: (typeof TRACK_KEYS)[number], seg: number, nextCp: number, laps = 0): CarState {
    const t = getTrack(key);
    return { ...startState(t), x: t.px[seg], y: t.py[seg], h: t.heading[seg], seg, nextCp, laps, v: 20000 };
  }

  it("counts a lap only after every checkpoint, in order, then the finish line", () => {
    const t = getTrack("harbour");
    // Just before the finish with every checkpoint passed: the lap counts.
    const done = placed("harbour", t.n - 2, 0);
    for (let i = 0; i < 40 && done.laps === 0; i++) stepCar(t, done, 0, PEDAL_GAS);
    expect(done.laps).toBe(1);
    expect(done.nextCp).toBe(1);
    // The same place, but checkpoint 3 never passed: crossing the line counts nothing.
    const skipped = placed("harbour", t.n - 2, 3);
    for (let i = 0; i < 40; i++) stepCar(t, skipped, 0, PEDAL_GAS);
    expect(skipped.laps).toBe(0);
    expect(skipped.nextCp).toBe(3);
  });

  it("passes checkpoints one by one as the car drives the loop", () => {
    const t = getTrack("quarry");
    const s = placed("quarry", 1, 1);
    const seen: number[] = [];
    let last = s.nextCp;
    for (let i = 0; i < 20000 && s.laps === 0; i++) {
      // Follow the line exactly (teleport along it): only the checkpoint order is under test here.
      const next = (s.seg + 1) % t.n;
      s.x = t.px[next];
      s.y = t.py[next];
      s.h = t.heading[next];
      stepCar(t, s, 0, PEDAL_COAST);
      if (s.nextCp !== last) {
        seen.push(s.nextCp);
        last = s.nextCp;
      }
    }
    expect(seen).toEqual([...Array.from({ length: CHECKPOINTS_PER_LAP - 2 }, (_, i) => i + 2), 0, 1]);
    expect(s.laps).toBe(1);
  });

  it("never counts the finish line crossed backwards", () => {
    const t = getTrack("harbour");
    const s = placed("harbour", 2, 0);
    s.h = wrapHeading(t.heading[2] + HEADING_UNITS / 2);
    for (let i = 0; i < 200; i++) stepCar(t, s, 0, PEDAL_GAS);
    expect(s.laps).toBe(0);
  });

  it("only ever finds the car near where it was: no jumping to another part of the track", () => {
    const t = getTrack("quarry");
    const far = Math.floor(t.n / 2);
    // Standing on segment `far`, but last known on segment 10: the search stays near 10.
    const found = locate(t, t.px[far], t.py[far], 10);
    expect(Math.abs(found.seg - 10)).toBeLessThanOrEqual(3);
    const s: CarState = { ...startState(t), x: t.px[far], y: t.py[far], seg: 10, v: 1000 };
    stepCar(t, s, 0, PEDAL_COAST);
    expect(Math.abs(s.seg - 10)).toBeLessThanOrEqual(3);
    expect(Math.abs(s.lat)).toBeLessThanOrEqual(t.barrier);
    expect(s.nextCp).toBe(1);
  });
});
