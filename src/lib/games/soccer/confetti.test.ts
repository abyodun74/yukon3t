import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  SOCCER_CONFETTI_COUNT,
  SOCCER_CONFETTI_MARGIN_PX,
  confettiFitsCelebration,
  soccerConfetti,
} from "@/lib/games/soccer/confetti";
import { SOCCER_CELEBRATION_MS } from "@/lib/games/soccer/palette";

// Regression (render check, 2026-12-03): the goal confetti reused the full-screen level-unlock pieces, which fall
// 100vh; inside the ~230 px pitch they crossed the box in a few hundred ms and were clipped for the rest of their life,
// so no captured frame showed one. The shootout's own pieces fall the stage's measured height and finish within the
// celebration.

const css = readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");
const section = css.slice(css.indexOf("/* Games hub: Penalty Shootout"), css.indexOf("/* Games hub: Word Tiles"));
const pitch = readFileSync(path.join(process.cwd(), "src/components/games/soccer-pitch.tsx"), "utf8");

describe("goal confetti in the pitch", () => {
  it("falls exactly through the stage (its measured height plus a margin each side), whatever the height", () => {
    for (const h of [150, 233, 400, 640]) {
      const pieces = soccerConfetti(42, h, "#123456");
      expect(pieces).toHaveLength(SOCCER_CONFETTI_COUNT);
      for (const p of pieces) expect(p.fallPx).toBe(h + 2 * SOCCER_CONFETTI_MARGIN_PX);
    }
    // An unmeasured stage still gets a sensible fall.
    expect(soccerConfetti(1, 0, "#000000")[0].fallPx).toBeGreaterThan(200);
  });

  it("starts early and finishes before the celebration is taken down, so pieces are on screen during it", () => {
    for (let seed = 0; seed < 200; seed++) {
      const pieces = soccerConfetti(seed, 233, "#123456");
      expect(confettiFitsCelebration(pieces)).toBe(true);
      expect(Math.min(...pieces.map((p) => p.delayMs))).toBeLessThan(150);
      for (const p of pieces) expect(p.durationMs).toBeGreaterThan(SOCCER_CELEBRATION_MS / 2);
    }
  });

  it("puts the scoring club's colour in, and is the same for the same goal", () => {
    const a = soccerConfetti(9, 233, "#abcdef");
    expect(a.filter((p) => p.color === "#abcdef").length).toBeGreaterThanOrEqual(SOCCER_CONFETTI_COUNT / 3 - 1);
    expect(soccerConfetti(9, 233, "#abcdef")).toEqual(a);
  });

  it("never uses the full-screen pieces or a viewport-height fall inside the pitch", () => {
    expect(pitch).not.toMatch(/level-celebration-piece/);
    expect(pitch).toMatch(/className="soccer-confetti"/);
    expect(pitch).toMatch(/"--fall": `\$\{p\.fallPx\}px`/);
    expect(section).toMatch(/translate3d\(var\(--drift\), var\(--fall\), 0\)/);
    expect(section).not.toMatch(/\d+vh\b/);
  });
});
