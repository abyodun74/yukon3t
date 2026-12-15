// What Bowling should SOUND like for one throw, as a plain list of timed cues (Games hub Phase 10). Pure and
// deterministic: the same throw always gives the same plan, nothing here reads a clock, the DOM or Math.random, and it
// never changes a result (it only READS the recorded playback: the frames and the falls simulateRoll already made).
// Cosmetic only: bowling-sound.ts turns a plan into Web Audio; the rules, physics and replay never see any of this.
//
// Times are milliseconds of REAL playback time from the moment the throw starts playing (the renderers walk the
// recording through the time warp of bowling-timing.ts; frames are FRAME_EVERY simulated ms apart and a pin's fall is
// stamped with the simulated step it happened at), so a pin clack lands exactly when that pin goes over on screen, in
// the 3D lane and the flat one alike. Tests: bowling-sound-plan.test.ts.

import { impactIndex, planTiming, realTimeAt } from "@/components/games/bowling-timing";
import { FRAME_EVERY, FULL_RACK, PIN_SPOTS, PIT_Y, countPins, type BowlingFrame, type RollResult } from "@/lib/games/bowling/physics";

/** Most pin clacks one throw may schedule (a strike is drawn out with a seeded clatter, not with more voices). */
export const MAX_PIN_EVENTS = 20;
/** Most roll keyframes (the rumble's speed curve). */
export const MAX_ROLL_POINTS = 40;
/** How long a chime (or the gutter's end thud) rings after its cue, ms. */
export const CHIME_TAIL_MS = 900;
/** Most events of any kind in one plan. */
export const MAX_EVENTS = 40;

export type CueKind = "strike" | "spare" | "gutter";

export type SoundEvent =
  | { kind: "release"; at: number; level: number }
  | { kind: "pin"; at: number; intensity: number; pan: number }
  | { kind: "clatter"; at: number; dur: number; intensity: number }
  | { kind: "cue"; at: number; cue: CueKind };

/** One keyframe of the rolling rumble: `speed` 0..1 (the ball's speed along the lane), `gutter` once it dropped in. */
export type RollPoint = { at: number; speed: number; gutter: boolean };

export type SoundPlan = {
  /** Sorted by `at`. */
  events: SoundEvent[];
  /** The rumble: starts after the release, ends when the ball reaches the pins (or the pit, in the gutter). */
  roll: RollPoint[];
  /** 0..1: how much the ball curves (a hook adds a slight wobble to the rumble). */
  hook: number;
  /** Real ms until the last frame. */
  durationMs: number;
  /** A seed for the clatter's tiny variations (the throw's key), so a replay sounds the same. */
  seed: number;
};

export type SoundPlanInput = {
  /** Pins standing before the throw (bits). */
  before: number;
  frames: Pick<BowlingFrame, "bx" | "by" | "gutter">[];
  falls: RollResult["falls"];
  /** 0..1 (the throw's curve). */
  hook?: number;
  seed?: number;
};

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** A typical top speed to scale the rumble against (mm per simulated second). */
const SPEED_TOP = 10000;
/** Roll keyframes are about this far apart, real ms. */
const ROLL_STEP_MS = 90;


/** The pin ids (0..9) in `before` that fell, each once. */
function knockedPins(before: number, falls: RollResult["falls"]): number[] {
  const seen = new Set<number>();
  for (const f of falls) if (before & (1 << f.pin)) seen.add(f.pin);
  return [...seen];
}

/** `n` values picked evenly out of `items` (first and last included), in order. */
function thin<T>(items: T[], n: number): T[] {
  if (items.length <= n) return items;
  const out: T[] = [];
  for (let i = 0; i < n; i++) out.push(items[Math.round((i * (items.length - 1)) / (n - 1))]);
  return out;
}

/** The sound plan for one throw. */
export function planBowlingSound(input: SoundPlanInput): SoundPlan {
  const { before, frames, falls } = input;
  const hook = clamp01(input.hook ?? 0);
  const seed = (input.seed ?? 0) >>> 0;
  const timing = planTiming(frames);
  const realMs = (simMs: number) => realTimeAt(timing, simMs);
  let durationMs = timing.totalRealMs;
  const events: SoundEvent[] = [];

  // The rumble: from the release until the ball reaches the pins (or the end, in a gutter).
  const gutterAt = frames.findIndex((f) => f.gutter);
  // The rumble ends at the visual impact (the same frame the time warp calls impact); in a gutter it runs on to the pit.
  const pit = frames.findIndex((f) => f.by >= PIT_Y);
  const rollEndFrame = gutterAt >= 0 ? (pit >= 0 ? pit : frames.length - 1) : impactIndex(frames);
  const roll: RollPoint[] = [];
  if (frames.length > 1 && rollEndFrame > 0) {
    const stepFrames = Math.max(1, Math.round((ROLL_STEP_MS * (timing.impactSimMs / timing.travelRealMs)) / FRAME_EVERY));
    const idx: number[] = [];
    for (let i = 0; i < rollEndFrame; i += stepFrames) idx.push(i);
    idx.push(rollEndFrame);
    for (const i of thin(idx, MAX_ROLL_POINTS)) {
      const a = frames[Math.max(0, i - 1)];
      const b = frames[Math.min(frames.length - 1, i + 1)];
      const span = (Math.min(frames.length - 1, i + 1) - Math.max(0, i - 1)) * (FRAME_EVERY / 1000);
      const dist = Math.sqrt((b.bx - a.bx) * (b.bx - a.bx) + (b.by - a.by) * (b.by - a.by));
      roll.push({ at: realMs(i * FRAME_EVERY), speed: clamp01(span > 0 ? dist / span / SPEED_TOP : 0), gutter: gutterAt >= 0 && i >= gutterAt });
    }
  }

  events.push({ kind: "release", at: 0, level: clamp01(roll.length > 0 ? roll[0].speed * 1.4 : 0.5) });

  const knocked = knockedPins(before, falls);
  const standingBefore = countPins(before);
  if (knocked.length > 0) {
    // Each pin clacks as it goes over; the very first hit is the ball's, so it is the sharpest.
    const ordered = [...falls]
      .filter((f) => before & (1 << f.pin))
      .sort((a, b) => a.step - b.step || a.pin - b.pin)
      .filter((f, i, all) => all.findIndex((g) => g.pin === f.pin) === i);
    const total = ordered.length;
    const base = 0.35 + 0.65 * clamp01(total / 10);
    const picked = thin(ordered, MAX_PIN_EVENTS);
    picked.forEach((f, i) => {
      const spot = PIN_SPOTS[f.pin];
      events.push({
        kind: "pin",
        at: realMs(f.step),
        intensity: clamp01(i === 0 ? base : base * (0.55 + 0.35 * ((f.pin * 7 + i * 3) % 5) / 4)),
        pan: Math.max(-0.5, Math.min(0.5, spot.x / 1200)),
      });
    });
    if (total >= 4) {
      const first = realMs(ordered[0].step);
      const last = realMs(ordered[ordered.length - 1].step);
      events.push({ kind: "clatter", at: first + 20, dur: Math.min(1400, 350 + total * 70 + (last - first)), intensity: clamp01(total / 10) });
    }
  }

  const cleared = knocked.length > 0 && knocked.length === standingBefore;
  const lastPin = events.reduce((m, e) => (e.kind === "pin" ? Math.max(m, e.at) : m), 0);
  if (cleared) {
    events.push({ kind: "cue", at: lastPin + 140, cue: before === FULL_RACK ? "strike" : "spare" });
  } else if (knocked.length === 0 && gutterAt >= 0) {
    events.push({ kind: "cue", at: durationMs, cue: "gutter" });
  }
  // The plan lasts until the last cue has finished ringing, not just until the last frame.
  for (const e of events) if (e.kind === "cue") durationMs = Math.max(durationMs, e.at + CHIME_TAIL_MS);

  const sorted = events
    .sort((a, b) => a.at - b.at)
    .slice(0, MAX_EVENTS)
    .map((e) => ({ ...e, at: Math.max(0, e.at) }));
  return { events: sorted, roll, hook, durationMs, seed };
}

/**
 * The plan as it should be played `lateMs` after its start: events already in the past are dropped and the rest are
 * moved earlier, so a context that took a while to start never plays an old throw late.
 */
export function trimPlan(plan: SoundPlan, lateMs: number): SoundPlan {
  if (lateMs <= 0) return plan;
  const events: SoundEvent[] = [];
  for (const e of plan.events) {
    if (e.at < lateMs) continue;
    events.push({ ...e, at: e.at - lateMs });
  }
  const roll = plan.roll.filter((p) => p.at >= lateMs).map((p) => ({ ...p, at: p.at - lateMs }));
  return { ...plan, events, roll: roll.length > 1 ? roll : [], durationMs: Math.max(0, plan.durationMs - lateMs) };
}
