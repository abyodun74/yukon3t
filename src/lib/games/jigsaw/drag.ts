// Jigsaw drag rules (Games hub Phase 9), pure and client-safe. The tray must never trap the page's scroll on a phone, so
// a finger only drags a piece after a LONG PRESS (held still for JIGSAW_LONG_PRESS_MS); moving first is a scroll, and a
// quick tap still selects the piece (the tap / keyboard path). A mouse or pen drags as soon as it moves JIGSAW_DRAG_SLOP_PX.
// While a drag is on, the page scrolls by itself when the pointer nears the top or bottom edge of the screen
// (jigsawAutoscrollStep), so a space that was off-screen, or the tray below the board, can still be reached on a small
// phone. jigsaw-game.tsx drives these; drag.test.ts covers them.

/** How long a finger must rest on a tray piece before it lifts into a drag. */
export const JIGSAW_LONG_PRESS_MS = 300;

/** How far a pointer may move and still count as "held still" (and, for a mouse or pen, how far it moves to start a drag). */
export const JIGSAW_DRAG_SLOP_PX = 8;

/** The band at the top and bottom of the screen in which a drag scrolls the page. */
export const JIGSAW_AUTOSCROLL_EDGE_PX = 72;

/** The most the page scrolls per animation frame while a drag sits right at an edge. */
export const JIGSAW_AUTOSCROLL_MAX_PX = 16;

export type JigsawPressKind = "touch" | "mouse" | "pen";

/** Whether this kind of pointer needs a long press before it may drag (only a finger, which otherwise scrolls). */
export function needsLongPress(kind: string): boolean {
  return kind === "touch";
}

/** Whether a press moved far enough from where it started to no longer be "held still". */
export function movedBeyondSlop(fromX: number, fromY: number, x: number, y: number): boolean {
  return Math.hypot(x - fromX, y - fromY) >= JIGSAW_DRAG_SLOP_PX;
}

/**
 * How far (in px, negative = up) to scroll the page this frame for a drag at height `y` in a viewport `height` px tall:
 * 0 outside the edge bands, growing linearly to JIGSAW_AUTOSCROLL_MAX_PX at (or past) the very edge. Rounded to whole
 * pixels; never NaN.
 */
export function jigsawAutoscrollStep(y: number, height: number): number {
  if (!Number.isFinite(y) || !Number.isFinite(height) || height <= 0) return 0;
  const edge = Math.min(JIGSAW_AUTOSCROLL_EDGE_PX, height / 4);
  if (edge <= 0) return 0;
  if (y < edge) return -Math.round(JIGSAW_AUTOSCROLL_MAX_PX * Math.min(1, (edge - y) / edge));
  if (y > height - edge) return Math.round(JIGSAW_AUTOSCROLL_MAX_PX * Math.min(1, (y - (height - edge)) / edge));
  return 0;
}
