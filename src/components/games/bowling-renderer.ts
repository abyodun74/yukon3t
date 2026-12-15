// The contract between the Bowling lane stage (bowling-lane.tsx) and its two renderers: the 3D one (bowling-three.ts,
// the only Bowling file that imports three, loaded with a dynamic import only after a WebGL probe, so three never
// reaches any other route's bundle) and the flat 2D canvas (bowling-flat.ts), used when WebGL isn't there, the 3D code
// can't load or its context is lost. Both draw the same moment (the lane, the pins standing, the ball at the foul line
// with the aim guide), play back a throw that is ALREADY simulated (physics.ts: rendering can never change a result) and
// map a pointer back to a point on the lane, so the game is fully playable without WebGL.

import type { BowlingFrame, RollResult } from "@/lib/games/bowling/physics";
import type { Roll } from "@/lib/games/bowling/roll";

export type BowlingScene = {
  /** Pins standing (bits, pin 1 = bit 0). */
  standing: number;
  /** The throw being aimed (its start and the first stretch of its line are drawn), or null when not aiming. */
  aim: Roll | null;
  /** The ball's colour (each player has their own). */
  ballColor: string;
};

export interface BowlingRenderer {
  readonly kind: "3d" | "2d";
  setScene(scene: BowlingScene): void;
  /**
   * Plays a simulated throw from its recorded frames, then calls onDone; onStart is called when the first frame is drawn
   * (sound starts then). `reducedMotion` (prefers-reduced-motion) still plays the throw, with a FIXED camera that frames the
   * whole lane and no extra decoration (the ball rolling and the pins falling are the game itself, not decoration). Cosmetic only.
   */
  play(frames: BowlingFrame[], falls: RollResult["falls"], onDone: () => void, onStart?: () => void, reducedMotion?: boolean): void;
  /** Stops a playback at once (its onDone is not called). */
  stop(): void;
  /** A pointer position as a point on the lane (mm: x across, + to the bowler's right; y down the lane), or null. */
  toLane(clientX: number, clientY: number): { x: number; y: number } | null;
  resize(): void;
  dispose(): void;
}

/** True when the person asked for reduced motion (Samsung's "Remove animations" turns this on in the Android WebView). */
export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** How fast a throw plays on screen is decided by bowling-timing.ts (the trip down the lane in 1.5 to 3.6 s, then the pins a little slower than real time). */
/** How long a falling pin takes to lie flat on screen (ms of simulated time). */
export const PIN_FALL_MS = 260;
/** The aim guide's length down the lane: to the arrows (15 feet). */
export const AIM_GUIDE_MM = 4572;

/** Ease-out cubic (tween only: no overshoot). */
export function easeOut(t: number): number {
  const u = 1 - Math.min(1, Math.max(0, t));
  return 1 - u * u * u;
}

/** A throw to play back (bowling-lane.tsx's BowlingPlayback). */
export type PlaybackItem = { key: number; before: number; ballColor: string; frames: BowlingFrame[]; falls: RollResult["falls"]; /** 0..1, how much the throw curves (sound only). */ hook?: number };

/**
 * Which throw each renderer has been given to play. A throw is handed to a renderer once; a NEW renderer (the 3D one's
 * WebGL context lost mid-throw, so the lane went flat; its dispose() drops the playback without calling onDone) gets the
 * in-flight throw again, so it plays to the end on the flat lane and the queue still hears it is done. Tests:
 * bowling-renderer.test.ts.
 */
export function createPlaybackTracker() {
  let given: { renderer: BowlingRenderer; key: number } | null = null;
  return {
    /** Plays `item` on `renderer` unless that renderer already has it; true when it started it. */
    sync(renderer: BowlingRenderer, item: PlaybackItem, onDone: (key: number) => void, onStart?: () => void, reducedMotion = false): boolean {
      if (given && given.renderer === renderer && given.key === item.key) return false;
      given = { renderer, key: item.key };
      renderer.setScene({ standing: item.before, aim: null, ballColor: item.ballColor });
      renderer.play(item.frames, item.falls, () => onDone(item.key), onStart, reducedMotion);
      return true;
    },
    /** Forgets the throw (taken away early, e.g. Skip); true when one was playing, so the caller stops the renderer. */
    clear(): boolean {
      const had = given !== null;
      given = null;
      return had;
    },
  };
}
