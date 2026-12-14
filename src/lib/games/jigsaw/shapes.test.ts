import { describe, expect, it } from "vitest";
import { JIGSAW_PIECE_MARGIN, JIGSAW_TAB_REACH, piecePath, pieceViewBox } from "@/lib/games/jigsaw/shapes";
import { jigsawDeal, pieceSides } from "@/lib/games/jigsaw/rules";

// Piece outlines: closed SVG paths made only of M/L/C/Z and numbers, a straight side on the board's edge, a curve on
// each inner side, every point inside the piece's drawing box, and two neighbours' shared edge drawn the same way.

const numbers = (path: string) => (path.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

describe("Jigsaw piece outlines", () => {
  const deal = jigsawDeal("expert", 2024);
  const size = 100;

  it("are closed paths of plain commands", () => {
    for (let slot = 0; slot < 48; slot++) {
      const path = piecePath(deal, slot, size);
      expect(path).toMatch(/^M [\d.]+ [\d.]+( [LC] [-\d. ]+)+ Z$/);
      expect(path).not.toMatch(/NaN|Infinity/);
    }
  });

  it("curve on every inner side and are straight on the board's edge", () => {
    const corner = piecePath(deal, 0, size);
    const sides = pieceSides(deal, 0);
    expect(sides.top).toBe(0);
    expect(sides.left).toBe(0);
    expect((corner.match(/ C /g) ?? []).length).toBe(8); // two inner sides x four curves
    const middle = piecePath(deal, 9, size);
    expect((middle.match(/ C /g) ?? []).length).toBe(16);
  });

  it("stay inside their drawing box, with room for the tabs", () => {
    expect(JIGSAW_PIECE_MARGIN).toBeGreaterThan(JIGSAW_TAB_REACH);
    for (let slot = 0; slot < 48; slot++) {
      const box = pieceViewBox(deal, slot, size);
      const ns = numbers(piecePath(deal, slot, size));
      for (let i = 0; i < ns.length; i += 2) {
        expect(ns[i]).toBeGreaterThanOrEqual(box.x - 0.01);
        expect(ns[i]).toBeLessThanOrEqual(box.x + box.w + 0.01);
        expect(ns[i + 1]).toBeGreaterThanOrEqual(box.y - 0.01);
        expect(ns[i + 1]).toBeLessThanOrEqual(box.y + box.h + 0.01);
      }
    }
  });

  it("draw a shared edge through the same points from both pieces (they interlock)", () => {
    // The right side of slot 0 and the left side of slot 1, as point sets.
    const pts = (path: string) => {
      const ns = numbers(path);
      const out = new Set<string>();
      for (let i = 0; i < ns.length; i += 2) out.add(`${ns[i].toFixed(2)},${ns[i + 1].toFixed(2)}`);
      return out;
    };
    const a = pts(piecePath(deal, 0, size));
    const b = pts(piecePath(deal, 1, size));
    const onEdge = [...a].filter((p) => {
      const [x] = p.split(",").map(Number);
      return Math.abs(x - size) <= size * JIGSAW_TAB_REACH + 0.01 && !p.endsWith(",0.00");
    });
    expect(onEdge.filter((p) => b.has(p)).length).toBeGreaterThanOrEqual(10);
  });
});
