import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/post-backgrounds";
import { FOUR_COLORS, FOUR_DISCS, fourDropMs } from "@/lib/games/four/palette";

// Four in a Row: 4.5:1 for every disc against the board and an empty hole, for each disc's mark on its disc and for
// the column buttons; the two discs differ by their mark (ring vs cross), never by colour alone; the drop is a tween
// that is off under reduced motion.

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const AA = 4.5;

describe("Four in a Row colours", () => {
  it("are hex only", () => {
    for (const c of [...Object.values(FOUR_COLORS), ...Object.values(FOUR_DISCS).flatMap((d) => [d.fill, d.mark])]) {
      expect(c).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("reach 4.5:1 for each disc on the frame and in a hole, each mark on its disc, and the buttons", () => {
    for (const disc of Object.values(FOUR_DISCS)) {
      expect(contrastRatio(rgb(disc.fill), rgb(FOUR_COLORS.frame)), disc.fill).toBeGreaterThanOrEqual(AA);
      expect(contrastRatio(rgb(disc.fill), rgb(FOUR_COLORS.hole)), disc.fill).toBeGreaterThanOrEqual(AA);
      expect(contrastRatio(rgb(disc.mark), rgb(disc.fill)), disc.mark).toBeGreaterThanOrEqual(AA);
    }
    expect(contrastRatio(rgb(FOUR_COLORS.button), rgb(FOUR_COLORS.buttonText))).toBeGreaterThanOrEqual(AA);
    expect(contrastRatio(rgb(FOUR_COLORS.line), rgb(FOUR_COLORS.frame))).toBeGreaterThanOrEqual(AA);
  });

  it("tells the two discs apart by shape, not colour alone", () => {
    expect(FOUR_DISCS[1].shape).not.toBe(FOUR_DISCS[2].shape);
    const board = readFileSync(path.join(process.cwd(), "src/components/games/four-board.tsx"), "utf8");
    expect(board).toMatch(/shape === "ring"/);
    expect(board).toMatch(/<circle/);
    expect(board).toMatch(/<path/);
  });

  it("drops in a tween that grows with the fall, and not at all under reduced motion", () => {
    expect(fourDropMs(0)).toBeLessThan(fourDropMs(5));
    expect(fourDropMs(6)).toBeLessThanOrEqual(500);
    const css = readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");
    const start = css.indexOf("/* Games hub: Four in a Row");
    const section = css.slice(start, css.indexOf("/* Games hub: Merge"));
    expect(start).toBeGreaterThan(-1);
    expect(section).toMatch(/@keyframes four-drop/);
    expect(section).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.four-disc-drop \{\s*animation: none;/);
    // No springs, no container query units, no CSS filter (heart-burst.test.ts scans this part of the file too).
    expect(section).not.toMatch(/\d(cqh|cqw|cqi|cqb|cqmin|cqmax)\b/);
    expect(section).not.toMatch(/\bfilter\s*:/);
    expect(section).not.toMatch(/touch-action: none/);
  });
});
