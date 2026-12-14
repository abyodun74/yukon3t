// The Jigsaw pictures (Games hub Phase 9), pure and client-safe: every picture is ORIGINAL and drawn from the deal's
// seed alone, as plain shapes (rectangles, circles, ellipses, polygons over a gradient sky or sea), so the server knows
// a deal without storing any image, the browser draws it as inline SVG, and nothing is downloaded, licensed or copied.
// Four kinds of scene (JIGSAW_THEMES), each with its own seeded colours and layout: rolling hills with a cottage, a city
// at dusk by a river, a patchwork quilt, and a coral reef. So that every piece of even Expert's 6 x 8 cut has something
// of its own to recognise, a final pass puts at least one small detail (a star, a cloud puff, a flower, a window, a
// bubble, a stitch) in every cell of a fine grid over the picture (pictureCoverage, tested). Pieces are also told apart
// by their place, and by an optional number on each piece and space (never colour alone). Tests: picture.test.ts.

import { hashString, seededRandom } from "@/lib/games/seeded";
import { JIGSAW_LEVELS } from "@/lib/games/jigsaw/rules";
import type { GameDifficulty } from "@/lib/games/progress";

/** A piece is this many picture units square; a picture is cols x rows of them. */
export const JIGSAW_PIECE_UNITS = 100;

export const JIGSAW_THEMES = ["hills", "city", "quilt", "reef"] as const;
export type JigsawTheme = (typeof JIGSAW_THEMES)[number];

export type PictureShape =
  | { k: "rect"; x: number; y: number; w: number; h: number; fill: string; rx?: number; o?: number }
  | { k: "circle"; cx: number; cy: number; r: number; fill: string; o?: number; stroke?: string; sw?: number }
  | { k: "ellipse"; cx: number; cy: number; rx: number; ry: number; fill: string; o?: number }
  | { k: "poly"; pts: number[]; fill: string; o?: number; stroke?: string; sw?: number };

export type JigsawPicture = {
  theme: JigsawTheme;
  width: number;
  height: number;
  /** The background: a top-to-bottom gradient of three colours. */
  sky: [string, string, string];
  shapes: PictureShape[];
};

const r1 = (value: number) => Math.round(value * 10) / 10;
const hsl = (h: number, s: number, l: number) => `hsl(${Math.round(((h % 360) + 360) % 360)} ${Math.round(s)}% ${Math.round(l)}%)`;

type Rand = () => number;
const between = (random: Rand, lo: number, hi: number) => lo + random() * (hi - lo);
const pick = <T>(random: Rand, items: readonly T[]): T => items[Math.floor(random() * items.length)];

/** A row of hills: a polygon from the left edge to the right, its top a sum of two seeded waves. */
function hillBand(random: Rand, width: number, height: number, base: number, amp: number, fill: string): PictureShape {
  const pts: number[] = [0, height];
  const f1 = between(random, 1, 2.2);
  const f2 = between(random, 2.5, 4.5);
  const p1 = between(random, 0, Math.PI * 2);
  const p2 = between(random, 0, Math.PI * 2);
  for (let i = 0; i <= 24; i++) {
    const x = (width * i) / 24;
    const t = (i / 24) * Math.PI * 2;
    const y = base - amp * (0.65 * Math.sin(t * f1 + p1) + 0.35 * Math.sin(t * f2 + p2));
    pts.push(r1(x), r1(y));
  }
  pts.push(width, height);
  return { k: "poly", pts, fill };
}

function tree(x: number, ground: number, h: number, leaf: string, trunk: string): PictureShape[] {
  return [
    { k: "rect", x: r1(x - h * 0.06), y: r1(ground - h * 0.3), w: r1(h * 0.12), h: r1(h * 0.3), fill: trunk },
    { k: "poly", pts: [r1(x - h * 0.3), r1(ground - h * 0.25), r1(x), r1(ground - h), r1(x + h * 0.3), r1(ground - h * 0.25)], fill: leaf },
  ];
}

function hills(random: Rand, width: number, height: number): Omit<JigsawPicture, "theme"> {
  const hue = between(random, 0, 360);
  const sky: [string, string, string] = [hsl(hue + 200, 70, 62), hsl(hue + 190, 65, 78), hsl(hue + 30, 80, 86)];
  const shapes: PictureShape[] = [];
  const sunX = between(random, width * 0.15, width * 0.85);
  const sunY = between(random, height * 0.1, height * 0.25);
  shapes.push({ k: "circle", cx: r1(sunX), cy: r1(sunY), r: r1(width * 0.12), fill: hsl(hue + 45, 95, 80), o: 0.5 });
  shapes.push({ k: "circle", cx: r1(sunX), cy: r1(sunY), r: r1(width * 0.07), fill: hsl(hue + 45, 95, 62) });
  for (let i = 0; i < 4; i++) {
    const cx = between(random, 0, width);
    const cy = between(random, height * 0.08, height * 0.32);
    for (let j = 0; j < 3; j++) {
      shapes.push({ k: "ellipse", cx: r1(cx + (j - 1) * width * 0.05), cy: r1(cy - (j === 1 ? width * 0.02 : 0)), rx: r1(width * 0.07), ry: r1(width * 0.035), fill: "#ffffff", o: 0.9 });
    }
  }
  const bands = [
    { base: 0.45, amp: 0.08, l: 55, s: 30 },
    { base: 0.58, amp: 0.07, l: 45, s: 45 },
    { base: 0.72, amp: 0.06, l: 38, s: 55 },
    { base: 0.86, amp: 0.04, l: 30, s: 60 },
  ];
  const grass = hue + between(random, 80, 140);
  for (const band of bands) shapes.push(hillBand(random, width, height, height * band.base, height * band.amp, hsl(grass + band.l, band.s, band.l)));
  // A cottage on the middle hills.
  const hx = between(random, width * 0.2, width * 0.7);
  const hy = height * 0.66;
  const hw = width * 0.16;
  shapes.push({ k: "rect", x: r1(hx), y: r1(hy), w: r1(hw), h: r1(hw * 0.7), fill: hsl(hue + 20, 55, 85) });
  shapes.push({ k: "poly", pts: [r1(hx - hw * 0.1), r1(hy), r1(hx + hw / 2), r1(hy - hw * 0.5), r1(hx + hw * 1.1), r1(hy)], fill: hsl(hue + 5, 65, 42) });
  shapes.push({ k: "rect", x: r1(hx + hw * 0.4), y: r1(hy + hw * 0.3), w: r1(hw * 0.2), h: r1(hw * 0.4), fill: hsl(hue + 25, 50, 30) });
  shapes.push({ k: "rect", x: r1(hx + hw * 0.1), y: r1(hy + hw * 0.15), w: r1(hw * 0.2), h: r1(hw * 0.18), fill: hsl(hue + 55, 90, 70) });
  shapes.push({ k: "rect", x: r1(hx + hw * 0.7), y: r1(hy + hw * 0.15), w: r1(hw * 0.2), h: r1(hw * 0.18), fill: hsl(hue + 55, 90, 70) });
  const trees = 6 + Math.floor(random() * 6);
  for (let i = 0; i < trees; i++) {
    const x = between(random, 0, width);
    const ground = between(random, height * 0.6, height * 0.95);
    shapes.push(...tree(x, ground, between(random, height * 0.08, height * 0.16), hsl(grass + between(random, -20, 20), 55, between(random, 22, 34)), hsl(hue + 25, 40, 25)));
  }
  return { width, height, sky, shapes };
}

function city(random: Rand, width: number, height: number): Omit<JigsawPicture, "theme"> {
  const hue = between(random, 200, 300);
  const sky: [string, string, string] = [hsl(hue + 20, 60, 16), hsl(hue, 55, 34), hsl(hue - 160, 75, 62)];
  const shapes: PictureShape[] = [];
  shapes.push({ k: "circle", cx: r1(between(random, width * 0.15, width * 0.85)), cy: r1(height * between(random, 0.08, 0.2)), r: r1(width * 0.06), fill: "#fef9c3" });
  const water = height * 0.78;
  let x = -between(random, 0, width * 0.05);
  while (x < width) {
    const w = between(random, width * 0.08, width * 0.16);
    const top = between(random, height * 0.25, height * 0.6);
    const tone = hsl(hue + between(random, -30, 30), 25, between(random, 14, 26));
    shapes.push({ k: "rect", x: r1(x), y: r1(top), w: r1(w), h: r1(water - top), fill: tone });
    if (random() < 0.35) shapes.push({ k: "poly", pts: [r1(x), r1(top), r1(x + w / 2), r1(top - w * 0.5), r1(x + w), r1(top)], fill: tone });
    const lit = hsl(between(random, 35, 55), 95, between(random, 62, 78));
    const cols = Math.max(2, Math.floor(w / (width * 0.035)));
    for (let wy = top + width * 0.02; wy < water - width * 0.03; wy += width * 0.045) {
      for (let c = 0; c < cols; c++) {
        if (random() < 0.45) continue;
        shapes.push({ k: "rect", x: r1(x + (w / cols) * c + w * 0.08), y: r1(wy), w: r1((w / cols) * 0.5), h: r1(width * 0.022), fill: lit });
      }
    }
    x += w + between(random, 0, width * 0.02);
  }
  shapes.push({ k: "rect", x: 0, y: r1(water), w: width, h: r1(height - water), fill: hsl(hue + 10, 45, 22) });
  for (let i = 0; i < 18; i++) {
    shapes.push({ k: "rect", x: r1(between(random, 0, width)), y: r1(between(random, water + 4, height - 4)), w: r1(between(random, width * 0.04, width * 0.12)), h: 2, fill: hsl(between(random, 35, 55), 90, 70), o: 0.7 });
  }
  return { width, height, sky, shapes };
}

const QUILT_MOTIFS = ["circle", "diamond", "stripes", "triangle", "ring", "cross"] as const;

function quilt(random: Rand, width: number, height: number): Omit<JigsawPicture, "theme"> {
  const hue = between(random, 0, 360);
  const sky: [string, string, string] = [hsl(hue, 40, 92), hsl(hue, 40, 90), hsl(hue, 40, 88)];
  const shapes: PictureShape[] = [];
  // Patches on their own grid (never the piece grid), so a piece rarely shows exactly one whole patch.
  const across = 5 + Math.floor(random() * 3);
  const pw = width / across;
  const down = Math.ceil(height / pw);
  const palette = Array.from({ length: 6 }, (_, i) => hsl(hue + i * 60 + between(random, -15, 15), between(random, 50, 80), between(random, 40, 70)));
  for (let r = 0; r < down; r++) {
    for (let c = 0; c < across; c++) {
      const x = c * pw;
      const y = r * pw;
      const bg = pick(random, palette);
      const fg = pick(random, palette.filter((p) => p !== bg));
      shapes.push({ k: "rect", x: r1(x + 1), y: r1(y + 1), w: r1(pw - 2), h: r1(pw - 2), fill: bg, rx: 4 });
      const cx = x + pw / 2;
      const cy = y + pw / 2;
      const motif = pick(random, QUILT_MOTIFS);
      if (motif === "circle") shapes.push({ k: "circle", cx: r1(cx), cy: r1(cy), r: r1(pw * 0.28), fill: fg });
      else if (motif === "ring") shapes.push({ k: "circle", cx: r1(cx), cy: r1(cy), r: r1(pw * 0.26), fill: "none", stroke: fg, sw: r1(pw * 0.08) });
      else if (motif === "diamond") shapes.push({ k: "poly", pts: [r1(cx), r1(y + pw * 0.15), r1(x + pw * 0.85), r1(cy), r1(cx), r1(y + pw * 0.85), r1(x + pw * 0.15), r1(cy)], fill: fg });
      else if (motif === "triangle") shapes.push({ k: "poly", pts: [r1(x + pw * 0.15), r1(y + pw * 0.8), r1(cx), r1(y + pw * 0.2), r1(x + pw * 0.85), r1(y + pw * 0.8)], fill: fg });
      else if (motif === "cross") {
        shapes.push({ k: "rect", x: r1(cx - pw * 0.08), y: r1(y + pw * 0.18), w: r1(pw * 0.16), h: r1(pw * 0.64), fill: fg });
        shapes.push({ k: "rect", x: r1(x + pw * 0.18), y: r1(cy - pw * 0.08), w: r1(pw * 0.64), h: r1(pw * 0.16), fill: fg });
      } else {
        for (let s = 0; s < 3; s++) shapes.push({ k: "rect", x: r1(x + pw * 0.15), y: r1(y + pw * (0.2 + s * 0.22)), w: r1(pw * 0.7), h: r1(pw * 0.1), fill: fg });
      }
    }
  }
  return { width, height, sky, shapes };
}

function reef(random: Rand, width: number, height: number): Omit<JigsawPicture, "theme"> {
  const hue = between(random, 170, 220);
  const sky: [string, string, string] = [hsl(hue, 70, 62), hsl(hue + 10, 70, 42), hsl(hue + 20, 70, 24)];
  const shapes: PictureShape[] = [];
  for (let i = 0; i < 4; i++) {
    const x = between(random, 0, width);
    shapes.push({ k: "poly", pts: [r1(x), 0, r1(x + width * 0.08), 0, r1(x + width * 0.25), r1(height * 0.7), r1(x + width * 0.1), r1(height * 0.7)], fill: "#ffffff", o: 0.12 });
  }
  const sand = height * 0.84;
  shapes.push(hillBand(random, width, height, sand, height * 0.03, hsl(42, 55, 70)));
  const corals = 5 + Math.floor(random() * 4);
  for (let i = 0; i < corals; i++) {
    const x = between(random, 0, width);
    const tone = hsl(between(random, 330, 400), 75, between(random, 55, 70));
    const h = between(random, height * 0.1, height * 0.22);
    shapes.push({ k: "rect", x: r1(x - 4), y: r1(sand - h), w: 8, h: r1(h), fill: tone, rx: 4 });
    for (let b = 0; b < 3; b++) {
      shapes.push({ k: "circle", cx: r1(x + between(random, -h * 0.3, h * 0.3)), cy: r1(sand - h * between(random, 0.5, 1)), r: r1(h * between(random, 0.1, 0.18)), fill: tone });
    }
  }
  const weeds = 6 + Math.floor(random() * 5);
  for (let i = 0; i < weeds; i++) {
    const x = between(random, 0, width);
    const h = between(random, height * 0.12, height * 0.3);
    shapes.push({ k: "poly", pts: [r1(x - 5), r1(sand + 6), r1(x + between(random, -15, 15)), r1(sand - h), r1(x + 5), r1(sand + 6)], fill: hsl(between(random, 90, 150), 55, 35) });
  }
  const fish = 5 + Math.floor(random() * 5);
  for (let i = 0; i < fish; i++) {
    const cx = between(random, width * 0.05, width * 0.95);
    const cy = between(random, height * 0.12, height * 0.75);
    const size = between(random, width * 0.04, width * 0.08);
    const facing = random() < 0.5 ? 1 : -1;
    const body = hsl(between(random, 0, 360), 85, between(random, 50, 65));
    shapes.push({ k: "poly", pts: [r1(cx - facing * size * 0.9), r1(cy), r1(cx - facing * size * 1.6), r1(cy - size * 0.5), r1(cx - facing * size * 1.6), r1(cy + size * 0.5)], fill: body });
    shapes.push({ k: "ellipse", cx: r1(cx), cy: r1(cy), rx: r1(size), ry: r1(size * 0.55), fill: body });
    shapes.push({ k: "circle", cx: r1(cx + facing * size * 0.5), cy: r1(cy - size * 0.12), r: r1(size * 0.12), fill: "#0f172a" });
  }
  return { width, height, sky, shapes };
}

const SCENES: Readonly<Record<JigsawTheme, (random: Rand, width: number, height: number) => Omit<JigsawPicture, "theme">>> = {
  hills,
  city,
  quilt,
  reef,
};

/** A small detail fitting the theme at (x, y), for the coverage pass. */
function detail(theme: JigsawTheme, random: Rand, x: number, y: number, height: number, size: number): PictureShape {
  const tone = hsl(between(random, 0, 360), 80, between(random, 55, 75));
  if (theme === "city") {
    return y < height * 0.6
      ? { k: "circle", cx: r1(x), cy: r1(y), r: r1(size * 0.05), fill: "#fefce8" }
      : { k: "rect", x: r1(x), y: r1(y), w: r1(size * 0.1), h: r1(size * 0.08), fill: tone };
  }
  if (theme === "reef") return { k: "circle", cx: r1(x), cy: r1(y), r: r1(size * between(random, 0.04, 0.08)), fill: "#e0f2fe", o: 0.8, stroke: "#ffffff", sw: 1 };
  if (theme === "quilt") return { k: "circle", cx: r1(x), cy: r1(y), r: r1(size * 0.04), fill: "#ffffff", o: 0.9 };
  // Hills: a bird in the sky, a flower on the grass.
  if (y < height * 0.42) {
    return { k: "poly", pts: [r1(x - size * 0.08), r1(y), r1(x), r1(y + size * 0.04), r1(x + size * 0.08), r1(y)], fill: "none", stroke: "#1e293b", sw: 2 };
  }
  return { k: "circle", cx: r1(x), cy: r1(y), r: r1(size * 0.05), fill: tone, stroke: "#fefce8", sw: 1.5 };
}

/** The fine grid the coverage pass fills: every cell of it gets at least one detail. */
export const COVERAGE_GRID = 12;

/** The picture of deal `seed` at `level` (the same everywhere). */
export function jigsawPicture(level: GameDifficulty, seed: number): JigsawPicture {
  const { cols, rows } = JIGSAW_LEVELS[level];
  const width = cols * JIGSAW_PIECE_UNITS;
  const height = rows * JIGSAW_PIECE_UNITS;
  const random = seededRandom(hashString(`yukon3t.games.jigsaw.picture:${seed >>> 0}:${level}`));
  const theme = JIGSAW_THEMES[Math.floor(random() * JIGSAW_THEMES.length)];
  const scene = SCENES[theme](random, width, height);
  // Coverage: a detail at a seeded spot inside every cell of a COVERAGE_GRID-wide grid (rows to match the aspect).
  const cell = width / COVERAGE_GRID;
  const down = Math.ceil(height / cell);
  for (let r = 0; r < down; r++) {
    for (let c = 0; c < COVERAGE_GRID; c++) {
      const x = c * cell + between(random, cell * 0.25, cell * 0.75);
      const y = Math.min(height - 4, r * cell + between(random, cell * 0.25, cell * 0.75));
      scene.shapes.push(detail(theme, random, x, y, height, JIGSAW_PIECE_UNITS));
    }
  }
  return { theme, ...scene };
}

/** A shape's bounding box (tests: coverage, and that nothing is drawn far off the picture). */
export function shapeBounds(shape: PictureShape): { x0: number; y0: number; x1: number; y1: number } {
  if (shape.k === "rect") return { x0: shape.x, y0: shape.y, x1: shape.x + shape.w, y1: shape.y + shape.h };
  if (shape.k === "circle") return { x0: shape.cx - shape.r, y0: shape.cy - shape.r, x1: shape.cx + shape.r, y1: shape.cy + shape.r };
  if (shape.k === "ellipse") return { x0: shape.cx - shape.rx, y0: shape.cy - shape.ry, x1: shape.cx + shape.rx, y1: shape.cy + shape.ry };
  const xs = shape.pts.filter((_, i) => i % 2 === 0);
  const ys = shape.pts.filter((_, i) => i % 2 === 1);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}
