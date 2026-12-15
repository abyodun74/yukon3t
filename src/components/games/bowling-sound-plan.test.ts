import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CHIME_TAIL_MS, MAX_EVENTS, MAX_PIN_EVENTS, MAX_ROLL_POINTS, planBowlingSound, trimPlan, type SoundPlanInput } from "@/components/games/bowling-sound-plan";
import { impactIndex, planTiming, realTimeAt } from "@/components/games/bowling-timing";
import { FULL_RACK, simulateRoll } from "@/lib/games/bowling/physics";

const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

function planFor(before: number, roll: { x: number; a: number; p: number; h: number }) {
  const r = simulateRoll(before, roll, true);
  const input: SoundPlanInput = { before, frames: r.frames ?? [], falls: r.falls, hook: 0.3, seed: 7 };
  return { r, input, plan: planBowlingSound(input) };
}

// Fake frames: the ball goes straight down the lane, pins fall at given steps.
function fake(before: number, pins: { pin: number; step: number }[], gutter = false): SoundPlanInput {
  const frames = Array.from({ length: 300 }, (_, i) => ({ bx: 0, by: Math.min(19000, i * 70), gutter: gutter && i > 40 }));
  return { before, frames, falls: pins.map((p) => ({ ...p, dx: 0, dy: 1 })), seed: 1 };
}
const clear = (n: number) => Array.from({ length: n }, (_, i) => ({ pin: i, step: 1800 + i * 25 }));
const cues = (p: ReturnType<typeof planBowlingSound>) => p.events.filter((e) => e.kind === "cue").map((e) => (e.kind === "cue" ? e.cue : ""));

describe("planBowlingSound", () => {
  it("a full-rack clear is a strike cue after the last pin, with many clacks and a clatter", () => {
    const plan = planBowlingSound(fake(FULL_RACK, clear(10)));
    expect(cues(plan)).toEqual(["strike"]);
    expect(plan.events.filter((e) => e.kind === "pin")).toHaveLength(10);
    expect(plan.events.some((e) => e.kind === "clatter")).toBe(true);
    const lastPin = Math.max(...plan.events.filter((e) => e.kind === "pin").map((e) => e.at));
    expect(plan.events.find((e) => e.kind === "cue")!.at).toBeGreaterThan(lastPin);
  });

  it("clearing the rest of a rack is a spare cue", () => {
    const plan = planBowlingSound(fake(0b111, clear(3)));
    expect(cues(plan)).toEqual(["spare"]);
  });

  it("a gutter ball has a gutter cue, a hollow roll and no pin events", () => {
    const plan = planBowlingSound(fake(FULL_RACK, [], true));
    expect(cues(plan)).toEqual(["gutter"]);
    expect(plan.events.some((e) => e.kind === "pin" || e.kind === "clatter")).toBe(false);
    expect(plan.roll.some((p) => p.gutter)).toBe(true);
  });

  it("a miss that is not a gutter has no cue", () => {
    expect(cues(planBowlingSound(fake(FULL_RACK, [])))).toEqual([]);
  });

  it("some pins left standing is neither strike nor spare", () => {
    expect(cues(planBowlingSound(fake(FULL_RACK, clear(6))))).toEqual([]);
  });

  it("intensity scales with the pins that went down", () => {
    const peak = (n: number) => Math.max(...planBowlingSound(fake(FULL_RACK, clear(n))).events.flatMap((e) => (e.kind === "pin" ? [e.intensity] : [])));
    expect(peak(1)).toBeLessThan(peak(4));
    expect(peak(4)).toBeLessThan(peak(10));
    const clatterOf = (n: number) => planBowlingSound(fake(FULL_RACK, clear(n))).events.find((e) => e.kind === "clatter");
    expect(clatterOf(2)).toBeUndefined();
    expect(clatterOf(9)!.dur).toBeGreaterThan(clatterOf(4)!.dur);
  });

  it("pin clacks follow the falls: real ms = simulated step / playback rate", () => {
    const plan = planBowlingSound(fake(FULL_RACK, [{ pin: 0, step: 2700 }]));
    const pin = plan.events.find((e) => e.kind === "pin")!;
    const input = fake(FULL_RACK, [{ pin: 0, step: 2700 }]);
    expect(pin.at).toBeCloseTo(realTimeAt(planTiming(input.frames), 2700), 5);
  });

  it("never exceeds the caps, keeps time monotonic and non-negative", () => {
    const plan = planBowlingSound(fake(FULL_RACK, clear(10)));
    expect(plan.events.length).toBeLessThanOrEqual(MAX_EVENTS);
    expect(plan.events.filter((e) => e.kind === "pin").length).toBeLessThanOrEqual(MAX_PIN_EVENTS);
    expect(plan.roll.length).toBeLessThanOrEqual(MAX_ROLL_POINTS);
    for (let i = 1; i < plan.events.length; i++) expect(plan.events[i].at).toBeGreaterThanOrEqual(plan.events[i - 1].at);
    for (let i = 1; i < plan.roll.length; i++) expect(plan.roll[i].at).toBeGreaterThanOrEqual(plan.roll[i - 1].at);
    expect(plan.events.every((e) => e.at >= 0)).toBe(true);
    expect(plan.roll.every((p) => p.speed >= 0 && p.speed <= 1)).toBe(true);
  });

  it("is deterministic and copes with empty input", () => {
    const input = fake(FULL_RACK, clear(7));
    expect(planBowlingSound(input)).toEqual(planBowlingSound(input));
    expect(() => planBowlingSound({ before: FULL_RACK, frames: [], falls: [] })).not.toThrow();
  });

  it("works on a real simulated throw (strike line) without touching the result", () => {
    const { r, plan } = planFor(FULL_RACK, { x: 0, a: 0, p: 80, h: 1 });
    const again = simulateRoll(FULL_RACK, { x: 0, a: 0, p: 80, h: 1 }, true);
    expect(again.down).toBe(r.down);
    expect(plan.events[0].kind).toBe("release");
    expect(plan.durationMs).toBeGreaterThan(1000);
    expect(plan.roll.length).toBeGreaterThan(3);
  });
});

describe("chimes, impact and late starts", () => {
  it("the plan lasts until the chime has rung out (it is never planned shorter than its cue plus the tail)", () => {
    for (const input of [fake(FULL_RACK, clear(10)), fake(0b111, clear(3)), fake(FULL_RACK, [], true)]) {
      const plan = planBowlingSound(input);
      const cue = plan.events.find((e) => e.kind === "cue")!;
      expect(plan.durationMs).toBeGreaterThanOrEqual(cue.at + CHIME_TAIL_MS);
    }
  });

  it("the rumble ends at the visual impact (the time warp's impact frame), not a different threshold", () => {
    const input = fake(FULL_RACK, clear(10));
    const plan = planBowlingSound(input);
    const t = planTiming(input.frames);
    expect(plan.roll[plan.roll.length - 1].at).toBeCloseTo(realTimeAt(t, impactIndex(input.frames) * 10), 5);
    expect(plan.roll[plan.roll.length - 1].at).toBeCloseTo(t.travelRealMs, 5);
  });

  it("a gutter rumble runs on to the pit", () => {
    const input = fake(FULL_RACK, [], true);
    const plan = planBowlingSound(input);
    expect(plan.roll[plan.roll.length - 1].at).toBeGreaterThan(planTiming(input.frames).travelRealMs);
  });

  it("trimPlan drops what is already past and moves the rest earlier; no trim returns the plan", () => {
    const plan = planBowlingSound(fake(FULL_RACK, clear(10)));
    expect(trimPlan(plan, 0)).toBe(plan);
    const late = 2000;
    const trimmed = trimPlan(plan, late);
    expect(trimmed.events.every((e) => e.at >= 0)).toBe(true);
    expect(trimmed.events.length).toBeLessThan(plan.events.length);
    expect(trimmed.events.length).toBe(plan.events.filter((e) => e.at >= late).length);
    expect(trimmed.roll.length === 0 || trimmed.roll.length > 1).toBe(true);
    expect(trimPlan(plan, 99999).events).toEqual([]);
  });
});

describe("the sound files stay client-only and cosmetic", () => {
  const synth = read("src/components/games/bowling-sound.ts");
  const plan = read("src/components/games/bowling-sound-plan.ts");

  it("is a client module, never imported by the rules core or the server", () => {
    expect(synth.startsWith('"use client";')).toBe(true);
    for (const f of ["roll.ts", "physics.ts", "rules.ts", "game.ts", "bot.ts", "solo.ts", "saved.ts"]) {
      expect(read(`src/lib/games/bowling/${f}`), f).not.toMatch(/bowling-sound/);
    }
    expect(read("src/app/actions/games.ts")).not.toMatch(/bowling-sound/);
  });

  it("makes no network call and loads no audio file", () => {
    for (const src of [strip(synth), strip(plan)]) {
      expect(src).not.toMatch(/fetch\(|XMLHttpRequest|new Audio\(|<audio|https?:\/\/|decodeAudioData|new Request\(|sendBeacon/);
    }
  });

  it("keeps the plan pure (no clock, no Math.random, no DOM)", () => {
    expect(strip(plan)).not.toMatch(/Math\.random|Date\.now|new Date|performance\.now|setTimeout|window\.|document\./);
    expect(strip(synth)).not.toMatch(/Math\.random/);
  });

  it("remembers the toggle on this device only, and stops on hidden, skip and unmount", () => {
    expect(synth).toMatch(/localStorage\.setItem\(OFF_KEY/);
    expect(synth).toMatch(/visibilitychange/);
    // A soft stop (next throw, unmount) lets a ringing chime finish; Skip, hidden and a call cut everything.
    expect(synth).toMatch(/export function stopBowlingSound\(soft = false\)/);
    expect(synth).toMatch(/stopBowlingSound\(true\);\s*\s*const plan/);
    expect(read("src/components/games/bowling-playback.ts")).not.toMatch(/stopBowlingSound\(true\)/);
    // The iOS unlock plays a one-sample silent buffer inside the tap.
    expect(synth).toMatch(/createBuffer\(1, 1, 22050\)/);
    // A start that waited for the context is trimmed rather than played late.
    expect(synth).toMatch(/trimPlan\(plan, late\)/);
    const lane = read("src/components/games/bowling-lane.tsx");
    expect(lane).toMatch(/aria-pressed=\{!soundOff\}/);
    expect(lane).toMatch(/releaseBowlingSound\(\)/);
    expect(read("src/components/games/bowling-playback.ts")).toMatch(/stopBowlingSound\(\);\s*\s*setQueue\(\[\]\)/);
    expect(lane).toMatch(/unlockBowlingSound\(\);\s*\n\s*if \(canRoll\)/);
    // The hand-over screens never mount the lane, so they can't play.
    expect(read("src/components/games/bowling-pass.tsx")).not.toMatch(/bowling-sound/);
  });
});
