import { describe, expect, it } from "vitest";
import { ballWorld, followCamera, pinPoints, project, staticCamera } from "@/components/games/bowling-framing";
import { AFTERMATH_MAX_MS, TRAVEL_MAX_MS, TRAVEL_MIN_MS, planTiming, realTimeAt, simTimeAt } from "@/components/games/bowling-timing";
import { BALL_R, FRAME_EVERY, FULL_RACK, simulateRoll } from "@/lib/games/bowling/physics";
import type { Roll } from "@/lib/games/bowling/roll";

// The ball must be visible from release to the pit, the deck in frame when it hits, and the trip readable. Cosmetic
// only: these check the 3D camera maths (bowling-framing.ts) and the playback time warp (bowling-timing.ts) against real
// recorded throws, including hooks, gutters and the weakest and strongest power.

const THROWS: { name: string; roll: Roll }[] = [
  { name: "centre, medium", roll: { x: 0, a: 0, p: 60, h: 0 } },
  { name: "minimum power", roll: { x: 0, a: 0, p: 1, h: 0 } },
  { name: "maximum power", roll: { x: 0, a: 0, p: 100, h: 0 } },
  { name: "hook right", roll: { x: -300, a: 80, p: 70, h: 3 } },
  { name: "hook left", roll: { x: 300, a: -80, p: 70, h: -3 } },
  { name: "pocket line", roll: { x: 100, a: -60, p: 75, h: 1 } },
  { name: "gutter left", roll: { x: -400, a: -300, p: 60, h: 0 } },
  { name: "gutter right", roll: { x: 400, a: 300, p: 90, h: 0 } },
];

describe.each(THROWS)("$name", ({ roll }) => {
  const r = simulateRoll(FULL_RACK, roll, true);
  const frames = r.frames ?? [];

  it("keeps the ball in frame, in front of the camera and not tiny, on every recorded frame", () => {
    expect(frames.length).toBeGreaterThan(50);
    for (const f of frames) {
      if (f.by > 19200) continue; // past the pit's edge the ball is hidden anyway
      const pose = followCamera(f.bx, f.by);
      const p = project(pose, ballWorld(f.bx, f.by));
      expect(p, `ball at y=${f.by}`).not.toBeNull();
      expect(Math.abs(p!.ndcX), `x at y=${f.by}`).toBeLessThanOrEqual(0.85);
      expect(p!.ndcY, `y at y=${f.by}`).toBeGreaterThanOrEqual(-0.85);
      expect(p!.ndcY, `y at y=${f.by}`).toBeLessThanOrEqual(0.85);
      // Its height on screen: at least 3% of the stage (about 6 px on a 200 px tall stage).
      expect(p!.heightShare(BALL_R / 1000), `size at y=${f.by}`).toBeGreaterThanOrEqual(0.03);
    }
  });

  it("holds with the whole pin deck in frame once the ball reaches the pins", () => {
    const f = frames.find((x) => x.by >= 18000)!;
    const pose = followCamera(f.bx, f.by);
    for (const pt of pinPoints()) {
      const p = project(pose, pt);
      expect(p).not.toBeNull();
      expect(Math.abs(p!.ndcX)).toBeLessThanOrEqual(0.95);
      expect(Math.abs(p!.ndcY)).toBeLessThanOrEqual(0.95);
    }
  });

  it("shows the trip in a readable time and the aftermath capped, with no teleporting between recorded frames", () => {
    const t = planTiming(frames);
    expect(t.travelRealMs).toBeGreaterThanOrEqual(TRAVEL_MIN_MS);
    expect(t.travelRealMs).toBeLessThanOrEqual(TRAVEL_MAX_MS);
    expect(t.totalRealMs).toBeLessThanOrEqual(TRAVEL_MAX_MS + AFTERMATH_MAX_MS);
    // Stepping the display at 60 fps: the ball never covers more than a quarter of a metre between two screen frames
    // before the pins (renderers also interpolate between recorded frames).
    let prev = frames[0];
    for (let ms = 16; ms <= t.travelRealMs; ms += 16) {
      const at = Math.min(frames.length - 1, simTimeAt(t, ms) / FRAME_EVERY);
      const i = Math.floor(at);
      const a = frames[i];
      const b = frames[Math.min(frames.length - 1, i + 1)];
      const cur = { bx: a.bx + (b.bx - a.bx) * (at - i), by: a.by + (b.by - a.by) * (at - i) };
      expect(cur.by - prev.by).toBeLessThan(450);
      prev = cur as typeof prev;
    }
  });
});

describe("the time warp", () => {
  const frames = Array.from({ length: 400 }, (_, i) => ({ by: i * 55 }));

  it("is monotonic and its inverse agrees", () => {
    const t = planTiming(frames);
    let last = -1;
    for (let ms = 0; ms <= t.totalRealMs; ms += 25) {
      const s = simTimeAt(t, ms);
      expect(s).toBeGreaterThanOrEqual(last);
      last = s;
      expect(realTimeAt(t, s)).toBeCloseTo(ms, 4);
    }
    expect(simTimeAt(t, t.totalRealMs)).toBeCloseTo(t.totalSimMs, 4);
  });

  it("copes with empty and tiny recordings", () => {
    expect(planTiming([]).totalRealMs).toBe(0);
    expect(planTiming([{ by: 0 }]).totalRealMs).toBe(0);
    expect(Number.isFinite(simTimeAt(planTiming([]), 100))).toBe(true);
  });

  it("slows a very fast throw up to the minimum and caps a very slow one", () => {
    const fast = planTiming(Array.from({ length: 300 }, (_, i) => ({ by: i * 400 })));
    const slow = planTiming(Array.from({ length: 900 }, (_, i) => ({ by: i * 40 })));
    expect(fast.travelRealMs).toBe(TRAVEL_MIN_MS);
    expect(slow.travelRealMs).toBe(TRAVEL_MAX_MS);
  });
});

describe("framing at other stage shapes", () => {
  // The stage is 16:10 in the page, but a different container (a split screen, a resized window) must not lose the ball.
  it.each([0.5, 0.75, 1.0, 1.6, 2.0])("keeps the ball inside the viewport with a margin at aspect %s", (aspect) => {
    // Very narrow shapes only promise the ball stays inside the viewport; normal phone and desktop shapes keep a margin.
    const limit = aspect < 0.75 ? 1 : 0.95;
    for (const { roll } of THROWS) {
      for (const f of simulateRoll(FULL_RACK, roll, true).frames ?? []) {
        if (f.by > 19200) continue;
        const p = project(followCamera(f.bx, f.by), ballWorld(f.bx, f.by), 38, aspect);
        expect(p).not.toBeNull();
        expect(Math.abs(p!.ndcX), `x at y=${f.by}`).toBeLessThanOrEqual(limit);
        expect(Math.abs(p!.ndcY), `y at y=${f.by}`).toBeLessThanOrEqual(limit);
      }
    }
  });
});

describe("the time warp on degenerate recordings", () => {
  it.each([[[]], [[{ by: 0 }]]])("is finite and zero-length for %j", (frames) => {
    const t = planTiming(frames);
    expect(t.totalRealMs).toBe(0);
    for (const ms of [0, 1, 500]) {
      expect(Number.isFinite(simTimeAt(t, ms))).toBe(true);
      expect(Number.isFinite(realTimeAt(t, ms))).toBe(true);
    }
    expect(simTimeAt(t, 500)).toBe(0);
  });
});

describe("the fixed camera for reduced motion", () => {
  // Reduced motion still plays the throw, with a camera that never moves: the whole lane stays in frame (Samsung's "Remove
  // animations" turns prefers-reduced-motion on in the WebView, and a game must not lose its core action to it).
  it.each([0.5, 0.75, 1.0, 1.6, 2.0])("keeps the ball inside the viewport with a margin, and the pins in frame, at aspect %s", (aspect) => {
    const cam = staticCamera(aspect);
    for (const { roll } of THROWS) {
      for (const f of simulateRoll(FULL_RACK, roll, true).frames ?? []) {
        if (f.by > 19200) continue;
        const p = project(cam, ballWorld(f.bx, f.by), cam.fov, aspect);
        expect(p, `ball at y=${f.by}`).not.toBeNull();
        expect(Math.abs(p!.ndcX), `x at y=${f.by}`).toBeLessThanOrEqual(0.95);
        expect(Math.abs(p!.ndcY), `y at y=${f.by}`).toBeLessThanOrEqual(0.95);
      }
    }
    for (const pt of pinPoints()) {
      const p = project(cam, pt, cam.fov, aspect);
      expect(p).not.toBeNull();
      expect(Math.abs(p!.ndcX)).toBeLessThanOrEqual(0.95);
      expect(Math.abs(p!.ndcY)).toBeLessThanOrEqual(0.95);
    }
  });

  it.each([1.0, 1.6, 2.0])("keeps the ball at least 1.5% of the stage height tall at the far end at aspect %s", (aspect) => {
    const cam = staticCamera(aspect);
    for (const { roll } of THROWS) {
      for (const f of simulateRoll(FULL_RACK, roll, true).frames ?? []) {
        if (f.by > 19200) continue;
        const p = project(cam, ballWorld(f.bx, f.by), cam.fov, aspect);
        expect(p!.heightShare(BALL_R / 1000), `size at y=${f.by}`).toBeGreaterThanOrEqual(0.015);
      }
    }
  });

  it("is the same camera for every frame of a throw (it never follows)", () => {
    expect(staticCamera(1.6)).toEqual(staticCamera(1.6));
    expect(staticCamera(1.6).fov).toBe(38);
  });
});
