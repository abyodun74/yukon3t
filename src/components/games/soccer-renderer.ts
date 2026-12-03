// The contract between the Penalty Shootout pitch (soccer-pitch.tsx) and its two renderers: the 3D one
// (soccer-three.ts, the only shootout file that imports three, loaded with a dynamic import only after a WebGL probe, so
// three never reaches any other route's bundle) and the flat 2D canvas (soccer-flat.ts), used when WebGL isn't there,
// the 3D code can't load or its context is lost. Both draw the same moment (a kicker, a keeper, the goal, the ball),
// play a kick that is ALREADY resolved (resolver.ts: rendering can never change a result) and map a pointer on the goal
// mouth back to goal centimetres, so the game is fully playable without WebGL.

import type { Dive, Kick, KickResult } from "@/lib/games/soccer/resolver";

export type KitLook = { shirt: string; shorts: string; trim: string; numberInk: string; number: number };

export type SoccerScene = {
  /** The striker (seen from behind: the shirt number is on the back) and the keeper (number on the front). */
  kicker: KitLook;
  keeper: KitLook;
  /** Where the kicker is aiming (goal cm), shown as a marker; null when not aiming. */
  aim: { x: number; y: number } | null;
  /** The zone the keeper is about to dive to, highlighted; null when not choosing. */
  dive: Dive | null;
  /** A finished kick shown at rest: the ball where it ended and the keeper in their dive (also reduced motion). */
  result: KickResult | null;
};

export interface SoccerRenderer {
  readonly kind: "3d" | "2d";
  setScene(scene: SoccerScene): void;
  /** Plays a resolved kick (run-up, flight, dive), then calls onDone. Cosmetic only. */
  play(kick: Kick, result: KickResult, onDone: () => void): void;
  /** Stops a playback at once (its onDone is not called). */
  stop(): void;
  /** A pointer position as a point in the goal mouth (cm, x to the kicker's right, y up), or null off the goal area. */
  toGoal(clientX: number, clientY: number): { x: number; y: number } | null;
  resize(): void;
  dispose(): void;
}

/** Ease-out cubic (tween only: no overshoot). */
export function easeOut(t: number): number {
  const u = 1 - Math.min(1, Math.max(0, t));
  return 1 - u * u * u;
}

/** Ease-in-out (sine-free cubic). */
export function easeInOut(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}
