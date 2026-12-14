import { describe, expect, it } from "vitest";
import { DEALS_PER_LEVEL, dealSeed } from "@/lib/games/deals";
import { puzzleIdFor } from "@/lib/games/progress";
import { COVERAGE_GRID, JIGSAW_PIECE_UNITS, JIGSAW_THEMES, jigsawPicture, shapeBounds } from "@/lib/games/jigsaw/picture";
import { JIGSAW_LEVELS } from "@/lib/games/jigsaw/rules";

// The pictures: drawn from the seed alone (the same every time), every theme in use, finite numbers only, nothing far
// off the picture, and detail in every piece of even Expert's cut, so pieces can be told apart by what they show.

const LEVELS = ["beginner", "intermediate", "expert"] as const;
const COLOR = /^(#[0-9a-f]{6}|hsl\(\d+ \d+% \d+%\)|none)$/;

describe("Jigsaw pictures", () => {
  it("are the same for the same deal, and differ between deals", () => {
    const a = jigsawPicture("expert", dealSeed("jigsaw", "e01"));
    expect(jigsawPicture("expert", dealSeed("jigsaw", "e01"))).toEqual(a);
    expect(jigsawPicture("expert", dealSeed("jigsaw", "e02"))).not.toEqual(a);
  });

  it("use every theme across a level's deals, and are sized cols x rows pieces", () => {
    for (const level of LEVELS) {
      const themes = new Set<string>();
      for (let d = 1; d <= DEALS_PER_LEVEL; d++) {
        const picture = jigsawPicture(level, dealSeed("jigsaw", puzzleIdFor(level, d)));
        themes.add(picture.theme);
        expect(picture.width).toBe(JIGSAW_LEVELS[level].cols * JIGSAW_PIECE_UNITS);
        expect(picture.height).toBe(JIGSAW_LEVELS[level].rows * JIGSAW_PIECE_UNITS);
      }
      expect([...themes].sort()).toEqual([...JIGSAW_THEMES].sort());
    }
  });

  it("are plain shapes with finite numbers and known colours, kept near the picture", () => {
    for (const level of LEVELS) {
      for (let d = 1; d <= 30; d++) {
        const p = jigsawPicture(level, dealSeed("jigsaw", puzzleIdFor(level, d)));
        for (const c of p.sky) expect(c).toMatch(COLOR);
        // One assertion per picture (thousands of shapes): collect what's wrong, then compare with nothing.
        const wrong: string[] = [];
        for (const [i, shape] of p.shapes.entries()) {
          if (!COLOR.test(shape.fill)) wrong.push(`${i}: fill ${shape.fill}`);
          const b = shapeBounds(shape);
          if (![b.x0, b.y0, b.x1, b.y1].every(Number.isFinite)) wrong.push(`${i}: not finite`);
          else if (b.x1 <= -p.width * 0.5 || b.x0 >= p.width * 1.5 || b.y1 <= -p.height * 0.5 || b.y0 >= p.height * 1.5) {
            wrong.push(`${i}: far outside the picture`);
          }
        }
        expect(wrong).toEqual([]);
        expect(p.shapes.length).toBeLessThan(2500);
      }
    }
  });

  it("put some detail in every piece of every level (Expert's 48 included)", () => {
    for (const level of LEVELS) {
      const { cols, rows } = JIGSAW_LEVELS[level];
      for (let d = 1; d <= DEALS_PER_LEVEL; d += 7) {
        const p = jigsawPicture(level, dealSeed("jigsaw", puzzleIdFor(level, d)));
        const counts = new Array<number>(cols * rows).fill(0);
        for (const shape of p.shapes) {
          const b = shapeBounds(shape);
          const cx = (b.x0 + b.x1) / 2;
          const cy = (b.y0 + b.y1) / 2;
          if (cx < 0 || cy < 0 || cx >= p.width || cy >= p.height) continue;
          counts[Math.floor(cy / JIGSAW_PIECE_UNITS) * cols + Math.floor(cx / JIGSAW_PIECE_UNITS)]++;
        }
        for (const n of counts) expect(n).toBeGreaterThanOrEqual(2);
      }
    }
    expect(COVERAGE_GRID).toBeGreaterThanOrEqual(JIGSAW_LEVELS.expert.cols * 2);
  });
});
