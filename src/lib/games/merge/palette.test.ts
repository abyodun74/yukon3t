import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/post-backgrounds";
import { MERGE_COLORS, MERGE_TILE_COLORS, MERGE_TILE_TOP, allTileColors, tileColors } from "@/lib/games/merge/palette";
import { MEMORY_CARD_COLORS, MEMORY_ICON_COLORS, MEMORY_ICON_KEYS } from "@/lib/games/memory/icons";

// WCAG contrast for the Phase 2 boards (like the Sudoku palette test): text 4.5:1, Memory's picture fills 3:1
// (non-text contrast, WCAG 1.4.11) with every outline 4.5:1; and both boards switch motion off for reduced motion.

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const AA = 4.5;
const NON_TEXT = 3;

describe("Merge tile contrast", () => {
  it("gives every number its own colours, hex only", () => {
    const values = MERGE_TILE_COLORS.map(([n]) => n);
    expect(values).toEqual([2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048]);
    expect(new Set(MERGE_TILE_COLORS.map(([, c]) => c.bg)).size).toBe(values.length);
    for (const c of [...allTileColors().flatMap((t) => [t.bg, t.fg]), ...Object.values(MERGE_COLORS)]) {
      expect(c).toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(tileColors(4096)).toBe(MERGE_TILE_TOP);
    expect(tileColors(64)).toEqual({ bg: "#dc2626", fg: "#ffffff" });
  });

  it("reaches 4.5:1 for every tile's number, the direction buttons and the blocker mark", () => {
    for (const { bg, fg } of allTileColors()) expect(contrastRatio(rgb(bg), rgb(fg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(AA);
    expect(contrastRatio(rgb(MERGE_COLORS.button), rgb(MERGE_COLORS.buttonText))).toBeGreaterThanOrEqual(AA);
    expect(contrastRatio(rgb(MERGE_COLORS.blocker), rgb(MERGE_COLORS.blockerMark))).toBeGreaterThanOrEqual(AA);
    // A blocker stands out from an empty cell and from the tray (non-text contrast).
    expect(contrastRatio(rgb(MERGE_COLORS.blocker), rgb(MERGE_COLORS.tray))).toBeGreaterThanOrEqual(NON_TEXT);
  });
});

describe("Memory card contrast", () => {
  it("has a colour for every picture", () => {
    expect(Object.keys(MEMORY_ICON_COLORS).sort()).toEqual([...MEMORY_ICON_KEYS].sort());
  });

  it("outlines every picture at 4.5:1 and fills it at 3:1 or more on the card face (matched face too)", () => {
    for (const face of [MEMORY_CARD_COLORS.face, MEMORY_CARD_COLORS.matchedFace]) {
      expect(contrastRatio(rgb(face), rgb(MEMORY_CARD_COLORS.ink))).toBeGreaterThanOrEqual(AA);
      for (const key of MEMORY_ICON_KEYS) {
        const ratio = contrastRatio(rgb(face), rgb(MEMORY_ICON_COLORS[key]));
        expect(ratio, `${key} on ${face}`).toBeGreaterThanOrEqual(NON_TEXT);
      }
      expect(contrastRatio(rgb(face), rgb(MEMORY_CARD_COLORS.matchedMark))).toBeGreaterThanOrEqual(AA);
    }
    // The light details are outlined in ink too.
    expect(contrastRatio(rgb(MEMORY_CARD_COLORS.light), rgb(MEMORY_CARD_COLORS.ink))).toBeGreaterThanOrEqual(AA);
    // The focus ring: its bright outer ring stands out on the card back (both ends of its gradient), its ink inner
    // ring on the card faces (checked above).
    for (const back of [MEMORY_CARD_COLORS.backTop, MEMORY_CARD_COLORS.backBottom]) {
      expect(contrastRatio(rgb(MEMORY_CARD_COLORS.ring), rgb(back))).toBeGreaterThanOrEqual(NON_TEXT);
    }
  });
});

describe("motion", () => {
  const css = readFileSync("src/app/globals.css", "utf8");

  it("switches flips, slides and pops off for reduced motion", () => {
    const memory = css.slice(css.indexOf("/* Games hub: Memory Pairs"));
    expect(memory).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[^@]*\.memory-card-inner\s*\{\s*transition: none;/);
    const merge = css.slice(css.indexOf("/* Games hub: Merge"));
    expect(merge).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[^@]*\.merge-tile\s*\{\s*transition: none;/);
    expect(merge).toMatch(/\.merge-tile-new,\s*\.merge-tile-combined\s*\{\s*animation: none;/);
  });

  it("flips with backface-visibility hidden on both faces", () => {
    expect(css).toMatch(/\.memory-card-face\s*\{[^}]*backface-visibility: hidden;/);
    expect(css).toMatch(/\.memory-card-face\s*\{[^}]*-webkit-backface-visibility: hidden;/);
  });
});
