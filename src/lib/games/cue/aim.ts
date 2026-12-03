// What the board draws while a player aims (Pool and Snooker, Games hub Phase 5), pure and client-safe: where the cue
// ball would first touch a ball or a cushion along the aim, the "ghost" cue ball at that contact, and the direction the
// touched ball would set off in. Display only: it never decides anything (the physics and rules do), so it may use
// Math's trigonometry. Tests: aim.test.ts.

import { unitVector } from "@/lib/games/cue/det-math";
import type { Ball } from "@/lib/games/cue/physics";
import type { Point, TableSpec } from "@/lib/games/cue/table";

export type AimGuide = {
  /** Where the cue ball's centre is at the first contact along the aim. */
  ghost: Point;
  /** The ball it would touch first, if any (else a cushion). */
  targetId: number | null;
  /** Unit direction the touched ball would roll off in (along the line of centres). */
  objectDir: Point | null;
};

/** The first contact along `angle` from `from` (balls other than `ignoreIds`, then the cushions' inner lines). */
export function aimGuide(spec: TableSpec, balls: readonly Ball[], from: Point, angle: number, ignoreIds: readonly number[] = [0]): AimGuide {
  const d = unitVector(angle);
  const R = spec.ballRadius;
  let bestT = Infinity;
  let target: Ball | null = null;
  for (const b of balls) {
    if (!b.on || ignoreIds.includes(b.id)) continue;
    const fx = from.x - b.x;
    const fy = from.y - b.y;
    const bq = fx * d.x + fy * d.y;
    const c = fx * fx + fy * fy - 4 * R * R;
    const disc = bq * bq - c;
    if (disc < 0) continue;
    const t = -bq - Math.sqrt(disc);
    if (t >= 0 && t < bestT) {
      bestT = t;
      target = b;
    }
  }
  // Cushions: the box the centre stays inside.
  const walls = [
    d.x > 0 ? (spec.width - R - from.x) / d.x : d.x < 0 ? (R - from.x) / d.x : Infinity,
    d.y > 0 ? (spec.height - R - from.y) / d.y : d.y < 0 ? (R - from.y) / d.y : Infinity,
  ];
  const wallT = Math.max(0, Math.min(...walls));
  if (!target || wallT < bestT) {
    return { ghost: { x: from.x + d.x * wallT, y: from.y + d.y * wallT }, targetId: null, objectDir: null };
  }
  const ghost = { x: from.x + d.x * bestT, y: from.y + d.y * bestT };
  const nx = target.x - ghost.x;
  const ny = target.y - ghost.y;
  const len = Math.sqrt(nx * nx + ny * ny) || 1;
  return { ghost, targetId: target.id, objectDir: { x: nx / len, y: ny / len } };
}
