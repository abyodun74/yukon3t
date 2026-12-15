import { describe, expect, it } from "vitest";
import { seededRandom } from "@/lib/games/seeded";
import {
  FULL_RACK,
  PIN_SPOTS,
  SIM_MAX_STEPS,
  countPins,
  releaseSpeed,
  simulateRoll,
  type RollResult,
} from "@/lib/games/bowling/physics";
import { ROLL_ANGLE_MAX, ROLL_ANGLE_MIN, ROLL_HOOK_MAX, ROLL_X_MAX, ROLL_X_MIN, isRoll, type Roll } from "@/lib/games/bowling/roll";
import { STRIKE_LINE, angleFor } from "@/lib/games/bowling/bot";

// Bowling's lane physics (Games hub Phase 10): deterministic (same throw, same pins, bit for bit, recorded or not),
// pinned by a checksum over a fixed set of throws (a change of the physics changes games already played, so it must be
// deliberate), bounded (never more than SIM_MAX_STEPS steps), only ever knocks down pins that were standing, and plays
// like bowling: a straight ball into the gutter knocks nothing, the strike line can strike, a harder ball goes faster.

function randomRoll(rng: () => number): Roll {
  const int = (lo: number, hi: number) => lo + Math.floor(rng() * (hi - lo + 1));
  return { x: int(ROLL_X_MIN, ROLL_X_MAX), a: int(ROLL_ANGLE_MIN, ROLL_ANGLE_MAX), p: int(1, 100), h: int(-ROLL_HOOK_MAX, ROLL_HOOK_MAX) };
}

function digest(r: RollResult): number {
  let h = (r.down * 2654435761) >>> 0;
  h = (Math.imul(h ^ r.standing, 31) + r.steps) >>> 0;
  h = (Math.imul(h, 31) + (r.gutter ? 1 : 0)) >>> 0;
  for (const f of r.falls) {
    h = (Math.imul(h, 31) + f.pin * 100003 + f.step) >>> 0;
    h = (Math.imul(h, 31) + Math.round(f.dx * 1e6) + Math.round(f.dy * 1e6) * 7) >>> 0;
  }
  return h;
}

describe("the lane", () => {
  it("has ten pins on a triangle, headpin at the centre", () => {
    expect(PIN_SPOTS).toHaveLength(10);
    expect(PIN_SPOTS[0].x).toBe(0);
    expect(countPins(FULL_RACK)).toBe(10);
    expect(countPins(0)).toBe(0);
    expect(releaseSpeed(100)).toBeGreaterThan(releaseSpeed(1));
  });

  it("is pinned: a fixed set of throws gives exactly the same pins, steps and falls as when it was tuned", () => {
    const rng = seededRandom(20261214);
    let h = 0;
    for (let i = 0; i < 40; i++) {
      const r = simulateRoll(i % 3 === 0 ? FULL_RACK : FULL_RACK & ~(1 << (i % 10)), randomRoll(rng));
      h = (Math.imul(h, 16777619) ^ digest(r)) >>> 0;
    }
    expect(h).toBe(PINNED);
  });

  it("is deterministic, and recording frames for the animation changes nothing", { timeout: 60_000 }, () => {
    const rng = seededRandom(7);
    for (let i = 0; i < 60; i++) {
      const roll = randomRoll(rng);
      const standing = i % 2 ? FULL_RACK : FULL_RACK & Math.floor(rng() * 1024);
      const a = simulateRoll(standing, roll);
      const b = simulateRoll(standing, roll);
      const rec = simulateRoll(standing, roll, true);
      expect(b).toEqual(a);
      const { frames, ...rest } = rec;
      expect(rest).toEqual(a);
      expect(frames!.length).toBeGreaterThan(0);
    }
  });

  it("fuzz: every throw ends within the step cap and only knocks down pins that were standing", { timeout: 60_000 }, () => {
    const rng = seededRandom(99);
    for (let i = 0; i < 300; i++) {
      const roll = randomRoll(rng);
      expect(isRoll(roll)).toBe(true);
      const standing = Math.floor(rng() * 1024);
      const r = simulateRoll(standing, roll);
      expect(r.steps).toBeLessThanOrEqual(SIM_MAX_STEPS);
      expect(r.down & ~standing).toBe(0);
      expect(r.standing).toBe(standing & ~r.down);
      expect(r.falls.map((f) => f.pin).sort()).toEqual(
        Array.from({ length: 10 }, (_, k) => k)
          .filter((k) => r.down & (1 << k))
          .sort(),
      );
      if (r.gutter) expect(r.down).toBe(0);
    }
  });

  it("plays like bowling: a gutter ball knocks nothing, the strike line can strike", () => {
    const gutter = simulateRoll(FULL_RACK, { x: 400, a: 600, p: 60, h: 0 });
    expect(gutter.gutter).toBe(true);
    expect(gutter.down).toBe(0);
    const a = angleFor(STRIKE_LINE.x, STRIKE_LINE.p, STRIKE_LINE.h, STRIKE_LINE.target);
    const strike = simulateRoll(FULL_RACK, { x: STRIKE_LINE.x, a, p: STRIKE_LINE.p, h: STRIKE_LINE.h });
    expect(countPins(strike.down)).toBeGreaterThanOrEqual(8);
    // Across small variations of the strike line, a good share are strikes.
    let strikes = 0;
    for (let da = -6; da <= 6; da++) if (simulateRoll(FULL_RACK, { x: STRIKE_LINE.x, a: a + da, p: STRIKE_LINE.p, h: STRIKE_LINE.h }).down === FULL_RACK) strikes++;
    expect(strikes).toBeGreaterThanOrEqual(3);
  });

  it("costs bounded CPU: 200 throws simulate in well under two seconds (10 s allowed under a loaded test run)", { timeout: 60_000 }, () => {
    const rng = seededRandom(3);
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) simulateRoll(FULL_RACK, randomRoll(rng));
    expect(performance.now() - t0).toBeLessThan(10_000);
  });
});

// Pinned from this code when the lane was tuned (Phase 10). If it changes, the physics changed: every saved and
// already-checked game would replay differently, so bump BOWLING_BOT_VERSION and re-pin deliberately.
const PINNED = 1631441016;
