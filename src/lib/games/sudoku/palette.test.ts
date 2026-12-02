import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/post-backgrounds";
import {
  BOX_TINTS,
  PAD_COLORS,
  PEER_TINTS,
  SUDOKU_COLORS,
  allCellBackgrounds,
  allCellTextColors,
  cellBackground,
  cellTextColor,
} from "@/lib/games/sudoku/palette";

// WCAG 4.5:1 for every text colour the Sudoku board can draw on every background it can show (like
// post-backgrounds.test.ts), including the number pad's gradient keys at every sampled point.

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const AA = 4.5;

describe("Sudoku board contrast", () => {
  it("uses hex colours only", () => {
    for (const c of [...allCellBackgrounds(), ...allCellTextColors(), ...Object.values(PAD_COLORS), ...Object.values(SUDOKU_COLORS)]) {
      expect(c).toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(BOX_TINTS).toHaveLength(9);
    expect(PEER_TINTS).toHaveLength(9);
  });

  it("reaches 4.5:1 for every digit and note colour on every cell background", () => {
    for (const bg of allCellBackgrounds()) {
      for (const fg of allCellTextColors()) {
        expect(contrastRatio(rgb(bg), rgb(fg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(AA);
      }
    }
    // The conflict mark ("!") and the selected ring are also readable on the tiles.
    for (const bg of allCellBackgrounds()) {
      expect(contrastRatio(rgb(bg), rgb(SUDOKU_COLORS.conflictMark)), `mark on ${bg}`).toBeGreaterThanOrEqual(AA);
    }
  });

  it("chooses backgrounds and text by state, conflict first", () => {
    const base = { selected: false, peer: false, sameDigit: false, conflict: false };
    expect(cellBackground(4, base)).toBe(BOX_TINTS[4]);
    expect(cellBackground(4, { ...base, peer: true })).toBe(PEER_TINTS[4]);
    expect(cellBackground(4, { ...base, peer: true, sameDigit: true })).toBe(SUDOKU_COLORS.sameDigit);
    expect(cellBackground(4, { ...base, sameDigit: true, selected: true })).toBe(SUDOKU_COLORS.selected);
    expect(cellBackground(4, { selected: true, peer: true, sameDigit: true, conflict: true })).toBe(SUDOKU_COLORS.conflict);
    expect(cellTextColor(true, true)).toBe(SUDOKU_COLORS.givenText);
    expect(cellTextColor(false, true)).toBe(SUDOKU_COLORS.conflictText);
    expect(cellTextColor(false, false)).toBe(SUDOKU_COLORS.entryText);
  });

  it("keeps the number pad readable: white digits and counts on every point of the key gradient, tool keys", () => {
    const top = rgb(PAD_COLORS.keyTop);
    const bottom = rgb(PAD_COLORS.keyBottom);
    for (let s = 0; s <= 100; s++) {
      const point = top.map((v, c) => v + (bottom[c] - v) * (s / 100));
      expect(contrastRatio(point, rgb(PAD_COLORS.keyText))).toBeGreaterThanOrEqual(AA);
      expect(contrastRatio(point, rgb(PAD_COLORS.keyCount))).toBeGreaterThanOrEqual(AA);
    }
    expect(contrastRatio(rgb(PAD_COLORS.notesOn), rgb(PAD_COLORS.notesOnText))).toBeGreaterThanOrEqual(AA);
    expect(contrastRatio(rgb(PAD_COLORS.tool), rgb(PAD_COLORS.toolText))).toBeGreaterThanOrEqual(AA);
    // The solved card's dark text on white (the card is 90% white over the board).
    expect(contrastRatio(rgb("#ffffff"), rgb(SUDOKU_COLORS.givenText))).toBeGreaterThanOrEqual(AA);
  });

  it("marks a conflict without colour alone, and switches board motion off for reduced motion", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/\.sudoku-cell\[data-conflict="true"\]\s*\{[^}]*outline: 2px dotted/);
    const reduced = css.slice(css.indexOf(".sudoku-solved {"));
    expect(reduced).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*\.sudoku-board\s*\{\s*transform: none;/);
    expect(reduced).toMatch(/\.sudoku-digit-in,\s*\.sudoku-solved\s*\{\s*animation: none;/);
  });
});
