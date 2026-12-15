import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/post-backgrounds";
import { BALL_COLORS, BOWLING_COLORS } from "@/lib/games/bowling/palette";

// Bowling's colours (Phase 10): 4.5:1 for the scoresheet's text and marks, 3:1 for every ball against the lane and the
// aim guide and arrows against the lane; players are named on the sheet and in every announcement, never told apart by
// ball colour alone. The CSS section turns touch panning off on the lane stage only, without filters or cq units.

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

describe("Bowling colours", () => {
  it("are hex only, one distinct ball per player", () => {
    for (const c of [...Object.values(BOWLING_COLORS), ...BALL_COLORS]) expect(c).toMatch(/^#[0-9a-f]{6}$/);
    expect(new Set(BALL_COLORS).size).toBe(4);
  });

  it("reach 4.5:1 on the scoresheet and 3:1 for balls and lane markings", () => {
    expect(contrastRatio(rgb(BOWLING_COLORS.sheetInk), rgb(BOWLING_COLORS.sheetCell))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(rgb(BOWLING_COLORS.sheetMark), rgb(BOWLING_COLORS.sheetCell))).toBeGreaterThanOrEqual(4.5);
    for (const ball of BALL_COLORS) {
      expect(contrastRatio(rgb(ball), rgb(BOWLING_COLORS.lane)), ball).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(rgb(ball), rgb(BOWLING_COLORS.sheetCell)), ball).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrastRatio(rgb(BOWLING_COLORS.guide), rgb(BOWLING_COLORS.lane))).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(rgb(BOWLING_COLORS.arrow), rgb(BOWLING_COLORS.lane))).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(rgb(BOWLING_COLORS.pin), rgb(BOWLING_COLORS.pit))).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(rgb(BOWLING_COLORS.pinBand), rgb(BOWLING_COLORS.pin))).toBeGreaterThanOrEqual(3);
  });

  it("keeps its CSS to the lane stage, without filters or container units", () => {
    const css = readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");
    const section = css.slice(css.indexOf("/* Games hub: Bowling"), css.indexOf("/* Games hub: Tic-Tac-Toe"));
    expect(section.length).toBeGreaterThan(100);
    expect(section).not.toMatch(/\d(cqh|cqw|cqi|cqb|cqmin|cqmax)\b/);
    expect(section).not.toMatch(/\bfilter\s*:/);
    expect(section).not.toMatch(/@keyframes|animation:/);
  });
});
