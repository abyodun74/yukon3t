// Merge's swipe gesture on the board, pure: which direction a finished touch meant, if any. A swipe needs to travel
// at least MERGE_SWIPE_MIN_PX, and its dominant axis must clearly win (MERGE_SWIPE_AXIS_RATIO), so a diagonal smear
// or a tap does nothing. Screen directions in every language (the board is dir="ltr"). Tests: swipe.test.ts.

import type { MergeDirection } from "@/lib/games/merge/rules";

export const MERGE_SWIPE_MIN_PX = 24;
export const MERGE_SWIPE_AXIS_RATIO = 1.3;

export function swipeDirection(dx: number, dy: number): MergeDirection | null {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (Math.max(ax, ay) < MERGE_SWIPE_MIN_PX) return null;
  if (ax >= ay * MERGE_SWIPE_AXIS_RATIO) return dx > 0 ? "right" : "left";
  if (ay >= ax * MERGE_SWIPE_AXIS_RATIO) return dy > 0 ? "down" : "up";
  return null;
}

/** Keyboard keys: arrows, and W A S D (either case). Null = not a move key. */
export function keyDirection(key: string): MergeDirection | null {
  switch (key) {
    case "ArrowLeft":
    case "a":
    case "A":
      return "left";
    case "ArrowRight":
    case "d":
    case "D":
      return "right";
    case "ArrowUp":
    case "w":
    case "W":
      return "up";
    case "ArrowDown":
    case "s":
    case "S":
      return "down";
    default:
      return null;
  }
}
