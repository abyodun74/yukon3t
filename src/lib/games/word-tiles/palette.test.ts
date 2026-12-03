import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/post-backgrounds";
import { WT_COLORS, WT_PLACE_MS, WT_PREMIUM_COLORS } from "@/lib/games/word-tiles/palette";

// Word Tiles colours and board CSS: premium labels 4.5:1 on their squares, tile letters and values 4.5:1 on a tile
// (a blank's letter too), the new-tile ring has a tone at 3:1 on a tile; the drop is a short tween that is off under
// reduced motion, the board takes touch-action manipulation, and the section sits above the gift universes with no
// container query units and no filter.

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const ratio = (a: string, b: string) => contrastRatio(rgb(a), rgb(b));
const css = readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");
const section = css.slice(css.indexOf("/* Games hub: Word Tiles"), css.indexOf("/* Games hub: Pool and Snooker"));

describe("Word Tiles colours", () => {
  it("are hex only", () => {
    for (const c of [...Object.values(WT_COLORS), ...Object.values(WT_PREMIUM_COLORS).flatMap((p) => [p.bg, p.fg])]) {
      expect(c).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("label every square at 4.5:1 and show tile letters and values at 4.5:1", () => {
    for (const [kind, p] of Object.entries(WT_PREMIUM_COLORS)) expect(ratio(p.fg, p.bg), kind).toBeGreaterThanOrEqual(4.5);
    expect(ratio(WT_COLORS.tileText, WT_COLORS.tile)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(WT_COLORS.blankText, WT_COLORS.tile)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(WT_COLORS.text, "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });

  it("mark a new tile and the last move with a tone at 3:1 on a tile", () => {
    expect(Math.max(ratio(WT_COLORS.ink, WT_COLORS.tile), ratio(WT_COLORS.halo, WT_COLORS.tile))).toBeGreaterThanOrEqual(3);
    expect(ratio(WT_COLORS.lastMark, WT_COLORS.tile)).toBeGreaterThanOrEqual(3);
  });
});

describe("Word Tiles board CSS", () => {
  it("sits above the gift universes, with no container query units and no filter", () => {
    expect(section.length).toBeGreaterThan(500);
    expect(css.indexOf("/* Games hub: Word Tiles")).toBeLessThan(css.indexOf("Gift universes (Phase A"));
    expect(section).not.toMatch(/\d(cqw|cqh|cqi|cqb|cqmin|cqmax)\b/);
    expect(section).not.toMatch(/\bfilter\s*:/);
  });

  it("drops a tile in the palette's time as a tween, and nothing moves under reduced motion", () => {
    expect(section).toContain(`animation: wt-place ${WT_PLACE_MS}ms cubic-bezier(0.22, 1, 0.36, 1) backwards`);
    const reduced = section.slice(section.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/\.wt-board \{\s*transform: none;/);
    expect(reduced).toMatch(/\.wt-tile-new,\s*\.wt-overlay \{\s*animation: none;/);
    expect(section).toMatch(/\.wt-board \{[^}]*touch-action: manipulation;/);
  });
});
