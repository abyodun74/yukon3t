// The contract between the cue table component (cue-table.tsx) and its two renderers: the 3D one (cue-three.ts, which
// is the only file that imports three and is loaded with a dynamic import, so three never reaches any other route's
// bundle) and the 2D top-down canvas (cue-canvas.ts), used when WebGL isn't available or the 3D code can't load. Both
// draw the same scene and map a pointer back to table millimetres, so the game stays fully playable without WebGL.

import type { AimGuide } from "@/lib/games/cue/aim";
import type { Ball, ShotFrames } from "@/lib/games/cue/physics";
import type { CueGameKey, Point } from "@/lib/games/cue/table";

export type CueView = "behind" | "above";

export type CueScene = {
  game: CueGameKey;
  balls: Ball[];
  /** The cue ball is in hand and not placed yet: don't draw it where it was. */
  hideCue: boolean;
  aim: { from: Point; angle: number; guide: AimGuide } | null;
  place: { x: number; y: number; valid: boolean } | null;
};

export interface CueRenderer {
  readonly kind: "3d" | "2d";
  setScene(scene: CueScene): void;
  setView(view: CueView): void;
  /** Plays a shot's frames (ball i of the frames is `ids[i]`), then calls onDone. */
  play(frames: ShotFrames, ids: readonly number[], onDone: () => void): void;
  /** Stops a playback at once (its onDone is not called). */
  stop(): void;
  /** A pointer position on the canvas as a point on the table (millimetres), or null off the table. */
  toTable(clientX: number, clientY: number): Point | null;
  resize(): void;
  dispose(): void;
}

/** Frame i of a playback, ball k: [x, y] or null when it's off the table. */
export function framePos(frames: ShotFrames, i: number, k: number): [number, number] | null {
  const base = (i * frames.balls + k) * 2;
  const x = frames.data[base];
  const y = frames.data[base + 1];
  return Number.isNaN(x) ? null : [x, y];
}
