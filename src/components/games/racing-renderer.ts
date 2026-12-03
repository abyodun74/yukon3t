// The contract between the Ghost Racing stage (racing-stage.tsx) and its two renderers: the 3D chase view
// (racing-three.ts, the only racing file that imports three, loaded with a dynamic import only after a WebGL probe, so
// three never reaches any other route's bundle) and the view from above on a 2D canvas (racing-flat.ts), used when WebGL
// isn't there, the 3D code can't load or its context is lost. Both draw the SAME simulation state (racing/sim.ts) between
// its last two ticks; drawing never changes the simulation: the stage advances it by whole ticks from an accumulator
// (racing/runner.ts), whatever the frame rate, and a renderer only ever reads positions.

import { HEADING_UNITS, UNITS_PER_M, headingDelta } from "@/lib/games/racing/fixed";
import type { CarState } from "@/lib/games/racing/sim";
import type { Track } from "@/lib/games/racing/tracks";
import type { CarLook } from "@/lib/games/racing/palette";

/** A car to draw: metres on the map (x right, y down) and heading in radians (0 = +x, clockwise on the map). */
export type CarPose = { x: number; y: number; heading: number };

export type RaceFrame = {
  player: CarPose;
  ghost: CarPose | null;
  /** Metres per second, for the camera's pull-back (cosmetic). */
  speed: number;
  onGrass: boolean;
  /** The car touched the barrier this tick (a small camera shake, never under reduced motion). */
  bump: boolean;
};

export type RendererSetup = { track: Track; car: CarLook; ghost: CarLook | null; reducedMotion: boolean };

export interface RacingRenderer {
  readonly kind: "3d" | "2d";
  draw(frame: RaceFrame): void;
  resize(): void;
  dispose(): void;
}

const RAD_PER_UNIT = (2 * Math.PI) / HEADING_UNITS;

/** A car's pose between two ticks (alpha in [0, 1]): for smooth drawing only. */
export function poseBetween(prev: CarState, cur: CarState, alpha: number): CarPose {
  const a = Math.min(1, Math.max(0, alpha));
  const x = (prev.x + (cur.x - prev.x) * a) / UNITS_PER_M;
  const y = (prev.y + (cur.y - prev.y) * a) / UNITS_PER_M;
  const h = prev.h + headingDelta(prev.h, cur.h) * a;
  return { x, y, heading: h * RAD_PER_UNIT };
}

/** The track's centre line in metres (for drawing). */
export function centreLine(track: Track): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < track.n; i++) out.push({ x: track.px[i] / UNITS_PER_M, y: track.py[i] / UNITS_PER_M });
  return out;
}

/** Unit normals (to the right of travel) at each centre-line point, averaged over the two segments meeting there. */
export function pointNormals(track: Track): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < track.n; i++) {
    const a = (i - 1 + track.n) % track.n;
    const nx = -track.dy[a] / track.len[a] - track.dy[i] / track.len[i];
    const ny = track.dx[a] / track.len[a] + track.dx[i] / track.len[i];
    const l = Math.hypot(nx, ny) || 1;
    out.push({ x: nx / l, y: ny / l });
  }
  return out;
}

/** Track widths in metres. */
export function widthsOf(track: Track) {
  return { road: track.roadHalf / UNITS_PER_M, kerb: track.kerbOuter / UNITS_PER_M, barrier: track.barrier / UNITS_PER_M };
}

/** A painted number for a car (roof and sides). */
export function paintNumber(g: CanvasRenderingContext2D, size: number, look: CarLook) {
  g.fillStyle = look.body;
  g.fillRect(0, 0, size, size);
  g.fillStyle = look.stripe;
  g.fillRect(0, size * 0.08, size, size * 0.08);
  g.fillRect(0, size * 0.84, size, size * 0.08);
  g.fillStyle = look.numberInk;
  g.font = `800 ${Math.round(size * 0.55)}px system-ui, sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(String(look.number), size / 2, size / 2 + size * 0.03);
}
