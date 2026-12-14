import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/post-backgrounds";
import { JIGSAW_COLORS } from "@/lib/games/jigsaw/palette";

// Jigsaw's frame colours: 4.5:1 for the number badges, 3:1 for the outlines against the board and tray; the snap and
// return tweens are off under reduced motion; dragging a piece is the only place this section turns touch panning off.

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

describe("Jigsaw colours", () => {
  it("are hex only", () => {
    for (const c of Object.values(JIGSAW_COLORS)) expect(c).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("reach 4.5:1 for numbers and 3:1 for outlines", () => {
    expect(contrastRatio(rgb(JIGSAW_COLORS.badgeText), rgb(JIGSAW_COLORS.badge))).toBeGreaterThanOrEqual(4.5);
    for (const bg of [JIGSAW_COLORS.board, JIGSAW_COLORS.tray]) {
      expect(contrastRatio(rgb(JIGSAW_COLORS.slotLine), rgb(bg))).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(rgb(JIGSAW_COLORS.focus), rgb(bg))).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(rgb(JIGSAW_COLORS.badge), rgb(bg))).toBeGreaterThanOrEqual(3);
    }
  });

  it("snap with a tween that is off under reduced motion, without filters or container units", () => {
    const css = readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");
    const start = css.indexOf("/* Games hub: Jigsaw");
    const section = css.slice(start, css.indexOf("/* Games hub: Ghost Racing"));
    expect(start).toBeGreaterThan(-1);
    expect(section).toMatch(/@keyframes jigsaw-snap/);
    expect(section).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.jigsaw-snap,[\s\S]*animation: none;/);
    expect(section).not.toMatch(/\d(cqh|cqw|cqi|cqb|cqmin|cqmax)\b/);
    expect(section).not.toMatch(/\bfilter\s*:/);
    // The page scrolls over the tray: a finger drag starts only after a long press (jigsaw/drag.ts), never by turning
    // touch panning off.
    expect(section).not.toMatch(/touch-action: none/);
  });
});
