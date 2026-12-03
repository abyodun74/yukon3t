import { describe, expect, it } from "vitest";
import { ANGLE_UNITS, detAtan2, unitVector, unitsOf, wrapUnits } from "@/lib/games/cue/det-math";
import { BALL_RESTITUTION, SIM_MAX_STEPS, simulateShot, type Ball } from "@/lib/games/cue/physics";
import { formatShot, formatShotList, parseShot, parseShotList, SHOT_TOKEN_MAX_LENGTH, type Shot } from "@/lib/games/cue/shot";
import { POOL_TABLE, SNOOKER_TABLE } from "@/lib/games/cue/table";
import { newCueGame } from "@/lib/games/cue/rules";
import { seededRandom } from "@/lib/games/seeded";

// The cue physics (Games hub Phase 5): deterministic (the server replays every shot), energy never grows, momentum
// along the line of centres is kept on a contact, pockets and cushions behave, spin does what its label says, and shot
// tokens round-trip exactly.

const R = POOL_TABLE.ballRadius;
const ball = (id: number, x: number, y: number): Ball => ({ id, x, y, on: true });
const shot = (angle: number, power: number, extra: Partial<Shot> = {}): Shot => ({ angle, power, side: 0, follow: 0, ...extra });

describe("deterministic trigonometry", () => {
  it("matches Math within a few ulps and is exactly symmetric", () => {
    for (let u = 0; u < ANGLE_UNITS; u += 37) {
      const v = unitVector(u);
      const a = (u * Math.PI) / 18000;
      expect(Math.abs(v.x - Math.cos(a))).toBeLessThan(1e-14);
      expect(Math.abs(v.y - Math.sin(a))).toBeLessThan(1e-14);
      expect(Math.abs(v.x * v.x + v.y * v.y - 1)).toBeLessThan(1e-14);
    }
    expect(unitVector(0)).toEqual({ x: 1, y: 0 });
    expect(unitVector(9000)).toEqual({ x: -0, y: 1 });
    expect(unitVector(4500).x).toBeCloseTo(unitVector(4500).y, 15);
  });

  it("gives fixed bits (a change in the series would show here, and in every stored game)", () => {
    expect(unitVector(1234).x).toBe(0.976896613081381);
    expect(unitVector(1234).y).toBe(0.21371244079399435);
    expect(unitVector(20001).x).toBe(-0.9396329126977827);
  });

  it("inverts with atan2 to the same whole unit, and wraps angles", () => {
    for (let u = 0; u < ANGLE_UNITS; u += 113) {
      const v = unitVector(u);
      expect(unitsOf(v.x * 500, v.y * 500)).toBe(u);
    }
    expect(Math.abs(detAtan2(1, -1) - Math.atan2(1, -1))).toBeLessThan(1e-14);
    expect(wrapUnits(-1)).toBe(ANGLE_UNITS - 1);
    expect(wrapUnits(ANGLE_UNITS + 5)).toBe(5);
  });
});

describe("shot tokens", () => {
  it("round-trip and refuse anything malformed or out of range", () => {
    const s: Shot = { angle: 35999, power: 100, side: -3, follow: -3, place: { x: 4000, y: 4000 } };
    expect(formatShot(s).length).toBe(SHOT_TOKEN_MAX_LENGTH);
    expect(parseShot(formatShot(s))).toEqual(s);
    expect(parseShotList(formatShotList([s, shot(10, 5)]))).toEqual([s, shot(10, 5)]);
    expect(parseShotList("")).toEqual([]);
    for (const bad of ["a36000p5s0f0", "a1p0s0f0", "a1p101s0f0", "a1p5s4f0", "a1p5s0f-4", "a01p5s0f0", "a1p5s-0f0", "a1p5s0f0x1", "a1p5s0f0x5000y1", "x", "a1p5s0f0 ", " a1p5s0f0"]) {
      expect(parseShot(bad), bad).toBeNull();
    }
    expect(parseShotList("a1p5s0f0  a1p5s0f0")).toBeNull();
  });
});

describe("simulation", () => {
  it("is deterministic: the same shots from the same rack give identical results, bit for bit", () => {
    const random = seededRandom(7);
    for (let g = 0; g < 40; g++) {
      const game = g % 2 === 0 ? "pool" : "snooker";
      const spec = game === "pool" ? POOL_TABLE : SNOOKER_TABLE;
      const start = newCueGame(game, g).balls.map((b) => (b.id === 0 ? { ...b, x: 500, y: spec.height / 2 - 40, on: true } : b));
      const s = shot(Math.floor(random() * ANGLE_UNITS), 1 + Math.floor(random() * 100), {
        side: Math.floor(random() * 7) - 3,
        follow: Math.floor(random() * 7) - 3,
      });
      const a = simulateShot(spec, start, s);
      const b = simulateShot(spec, start, s);
      expect(JSON.stringify(b)).toBe(JSON.stringify(a));
      // The recorded run (the board's) ends exactly where the unrecorded one (the server's) does.
      const c = simulateShot(spec, start, s, true);
      expect(c.balls).toEqual(a.balls);
      expect(c.events).toEqual(a.events);
    }
  });

  it("never gains energy, and every shot ends within the step cap", () => {
    const random = seededRandom(11);
    for (let g = 0; g < 30; g++) {
      const start = newCueGame("pool", g).balls.map((b) => (b.id === 0 ? { ...b, x: 400, y: 600, on: true } : b));
      let previous = Infinity;
      const res = simulateShot(POOL_TABLE, start, shot(Math.floor(random() * ANGLE_UNITS), 100), false, (vx, vy, on) => {
        let e = 0;
        for (let i = 0; i < vx.length; i++) if (on[i]) e += vx[i] * vx[i] + vy[i] * vy[i];
        expect(e).toBeLessThanOrEqual(previous * (1 + 1e-9));
        previous = e;
      });
      expect(res.events.steps).toBeLessThan(SIM_MAX_STEPS);
    }
  });

  it("keeps momentum along the line of centres on a head-on contact and loses only the restitution", () => {
    const start = [ball(0, 600, 635), ball(1, 1000, 635)];
    let first: number[] | null = null;
    simulateShot(POOL_TABLE, start, shot(0, 50), false, (vx) => {
      if (!first && vx[1] !== 0) first = [vx[0], vx[1]];
    });
    expect(first).not.toBeNull();
    const [cue, obj] = first!;
    // After the contact (and one step of rolling friction on each): the object ball carries (1+e)/2 of the speed.
    expect(obj / (cue + obj)).toBeCloseTo((1 + BALL_RESTITUTION) / 2, 2);
  });

  it("pots a ball sent straight into a corner pocket, and bounces one straight off a cushion", () => {
    const into = simulateShot(POOL_TABLE, [ball(0, 300, 300), ball(1, 200, 200)], shot(22500, 40));
    expect(into.events.potted.map((p) => p.id)).toContain(1);
    expect(into.events.potted.find((p) => p.id === 1)!.pocket).toBe(0);
    const off = simulateShot(POOL_TABLE, [ball(0, 800, 300)], shot(27000, 30));
    expect(off.events.potted).toEqual([]);
    expect(off.balls[0].y).toBeGreaterThan(R);
    expect(Math.abs(off.balls[0].x - 800)).toBeLessThan(0.5);
    // The same ball sent at the middle of the long side drops into the side pocket.
    expect(simulateShot(POOL_TABLE, [ball(0, 1270, 300)], shot(27000, 30)).events.potted).toEqual([{ id: 0, pocket: 1, step: expect.any(Number) }]);
  });

  it("draws back with back spin, follows through with top spin, and bends a rebound with side spin", () => {
    const line = [ball(0, 600, 635), ball(1, 900, 635)];
    const plain = simulateShot(POOL_TABLE, line, shot(0, 30)).balls[0].x;
    const draw = simulateShot(POOL_TABLE, line, shot(0, 30, { follow: -3 })).balls[0].x;
    const top = simulateShot(POOL_TABLE, line, shot(0, 30, { follow: 3 })).balls[0].x;
    expect(draw).toBeLessThan(plain - 50);
    expect(top).toBeGreaterThan(plain + 50);
    // Sent straight at the near cushion (towards y = 0, drawn upwards): right spin comes back to the shooter's right as
    // drawn from above (+x when travelling towards -y), left spin to the left.
    const left = simulateShot(POOL_TABLE, [ball(0, 800, 300)], shot(27000, 20, { side: -1 })).balls[0].x;
    const right = simulateShot(POOL_TABLE, [ball(0, 800, 300)], shot(27000, 20, { side: 1 })).balls[0].x;
    expect(right).toBeGreaterThan(800 + 20);
    expect(left).toBeLessThan(800 - 20);
  });

  it("rests every ball on the 1/64 mm grid", () => {
    const res = simulateShot(POOL_TABLE, newCueGame("pool", 3).balls.map((b) => (b.id === 0 ? { ...b, x: 400, y: 640, on: true } : b)), shot(0, 100));
    for (const b of res.balls) if (b.on) expect(Number.isInteger(b.x * 64) && Number.isInteger(b.y * 64)).toBe(true);
  });
});
