import { describe, expect, it } from "vitest";
import {
  JIGSAW_AUTOSCROLL_EDGE_PX,
  JIGSAW_AUTOSCROLL_MAX_PX,
  JIGSAW_DRAG_SLOP_PX,
  JIGSAW_LONG_PRESS_MS,
  jigsawAutoscrollStep,
  movedBeyondSlop,
  needsLongPress,
} from "./drag";

describe("Jigsaw drag rules", () => {
  it("makes only a finger wait for a long press (a mouse or pen drags on movement)", () => {
    expect(needsLongPress("touch")).toBe(true);
    expect(needsLongPress("mouse")).toBe(false);
    expect(needsLongPress("pen")).toBe(false);
    expect(JIGSAW_LONG_PRESS_MS).toBeGreaterThanOrEqual(250);
    expect(JIGSAW_LONG_PRESS_MS).toBeLessThanOrEqual(500);
  });

  it("counts a press as held still within the slop, and as moved beyond it", () => {
    expect(movedBeyondSlop(100, 100, 100, 100)).toBe(false);
    expect(movedBeyondSlop(100, 100, 100 + JIGSAW_DRAG_SLOP_PX - 1, 100)).toBe(false);
    expect(movedBeyondSlop(100, 100, 100, 100 + JIGSAW_DRAG_SLOP_PX)).toBe(true);
  });

  it("scrolls only near the top and bottom edges, faster closer to the edge, capped", () => {
    const h = 640;
    expect(jigsawAutoscrollStep(h / 2, h)).toBe(0);
    expect(jigsawAutoscrollStep(JIGSAW_AUTOSCROLL_EDGE_PX + 1, h)).toBe(0);
    expect(jigsawAutoscrollStep(h - JIGSAW_AUTOSCROLL_EDGE_PX - 1, h)).toBe(0);
    expect(jigsawAutoscrollStep(0, h)).toBe(-JIGSAW_AUTOSCROLL_MAX_PX);
    expect(jigsawAutoscrollStep(-50, h)).toBe(-JIGSAW_AUTOSCROLL_MAX_PX);
    expect(jigsawAutoscrollStep(h, h)).toBe(JIGSAW_AUTOSCROLL_MAX_PX);
    expect(jigsawAutoscrollStep(h + 50, h)).toBe(JIGSAW_AUTOSCROLL_MAX_PX);
    const near = jigsawAutoscrollStep(h - 10, h);
    const far = jigsawAutoscrollStep(h - JIGSAW_AUTOSCROLL_EDGE_PX + 10, h);
    expect(near).toBeGreaterThan(far);
    expect(far).toBeGreaterThanOrEqual(0);
  });

  it("never answers NaN, and keeps the bands inside a very short viewport", () => {
    expect(jigsawAutoscrollStep(Number.NaN, 640)).toBe(0);
    expect(jigsawAutoscrollStep(10, 0)).toBe(0);
    expect(jigsawAutoscrollStep(50, 100)).toBe(0);
    for (let y = -10; y <= 110; y += 5) expect(Number.isFinite(jigsawAutoscrollStep(y, 100))).toBe(true);
  });
});
