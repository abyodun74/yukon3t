// How long a recorded throw takes to PLAY on screen, as a pure time warp (Games hub Phase 10). Cosmetic only: the
// recorded frames (physics.ts) are never changed, only how fast the renderers walk through them.
//
// The ball's trip down the lane (release to touching the head pin) is shown in a believable, readable time: its own
// simulated time sped up a little, but never under TRAVEL_MIN_MS (a full-power throw would flash by) nor over
// TRAVEL_MAX_MS (a feather-light one would drag). After the impact the pins' action is played slightly slower than
// real time so the crash can be followed, and capped so a long settle never holds the game up.
// Shared by both renderers and by the sound plan, so what you hear lands on what you see. Tests: bowling-framing.test.ts.

import { BALL_R, FRAME_EVERY, LANE_LENGTH, PIN_R } from "@/lib/games/bowling/physics";

export const TRAVEL_MIN_MS = 1500;
export const TRAVEL_MAX_MS = 3600;
/** The trip is shown this much faster than simulated (1 = real time), within the bounds above. */
export const TRAVEL_SPEEDUP = 1.2;
/** After the impact the pins' action is shown at this fraction of real time (a slight slow-down). */
export const AFTERMATH_SPEED = 0.8;
export const AFTERMATH_MAX_MS = 3600;

export type PlaybackTiming = {
  /** Simulated ms at which the ball reaches the head pin. */
  impactSimMs: number;
  /** Real ms the trip down the lane takes on screen. */
  travelRealMs: number;
  /** Simulated ms shown per real ms after the impact. */
  aftermathRate: number;
  /** Simulated ms in the whole recording. */
  totalSimMs: number;
  /** Real ms the whole playback takes. */
  totalRealMs: number;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The recorded frame at which the ball reaches the head pin (the last frame if it never does). */
export function impactIndex(frames: readonly { by: number }[]): number {
  const hit = frames.findIndex((f) => f.by >= LANE_LENGTH - BALL_R - PIN_R);
  return hit >= 0 ? hit : Math.max(0, frames.length - 1);
}

export function planTiming(frames: readonly { by: number }[]): PlaybackTiming {
  const last = Math.max(0, frames.length - 1);
  const impactIdx = impactIndex(frames);
  const impactSimMs = impactIdx * FRAME_EVERY;
  const totalSimMs = last * FRAME_EVERY;
  const travelRealMs = clamp(impactSimMs / TRAVEL_SPEEDUP, TRAVEL_MIN_MS, TRAVEL_MAX_MS);
  const afterSim = Math.max(0, totalSimMs - impactSimMs);
  const afterReal = Math.min(afterSim / AFTERMATH_SPEED, AFTERMATH_MAX_MS);
  const aftermathRate = afterReal > 0 ? afterSim / afterReal : AFTERMATH_SPEED;
  return { impactSimMs, travelRealMs, aftermathRate, totalSimMs, totalRealMs: frames.length > 1 ? travelRealMs + afterReal : 0 };
}

/** The simulated time (ms) to show `realMs` after the playback started. */
export function simTimeAt(t: PlaybackTiming, realMs: number): number {
  const r = Math.max(0, realMs);
  if (r <= t.travelRealMs) return t.impactSimMs * (r / t.travelRealMs);
  return Math.min(t.totalSimMs, t.impactSimMs + (r - t.travelRealMs) * t.aftermathRate);
}

/** The real ms after the playback started at which simulated time `simMs` is shown (the inverse of simTimeAt). */
export function realTimeAt(t: PlaybackTiming, simMs: number): number {
  if (simMs <= t.impactSimMs) return t.impactSimMs > 0 ? (simMs / t.impactSimMs) * t.travelRealMs : 0;
  return t.travelRealMs + (simMs - t.impactSimMs) / t.aftermathRate;
}
