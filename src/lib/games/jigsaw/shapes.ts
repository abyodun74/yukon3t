// The outline of each Jigsaw piece (Games hub Phase 9), pure and client-safe: an SVG path in picture units for the piece
// that belongs to a space, with a rounded tab or notch on every inner edge (jigsawDeal's `across` / `down`, the same for
// the two pieces that share an edge, so they interlock) and a straight side on the outer edge of the board. The board
// and the tray draw each piece as the picture (picture.ts) clipped by this path. Tests: shapes.test.ts.

import { pieceSides, slotPosition, type JigsawDeal } from "@/lib/games/jigsaw/rules";

/** How far a tab sticks out, as a share of a piece's side (the profile below peaks at 0.26). */
export const JIGSAW_TAB_REACH = 0.26;
/** The margin a piece's drawing needs around its square so its tabs aren't cut off. */
export const JIGSAW_PIECE_MARGIN = 0.3;

// One edge's profile, from its start (0, 0) to its end (1, 0); v is the offset away from the piece (out, for a tab).
const PROFILE: ReadonlyArray<{ c?: [number, number, number, number]; to: [number, number] }> = [
  { to: [0.36, 0] },
  { c: [0.4, 0, 0.42, 0.06], to: [0.38, 0.11] },
  { c: [0.32, 0.2, 0.42, JIGSAW_TAB_REACH], to: [0.5, JIGSAW_TAB_REACH] },
  { c: [0.58, JIGSAW_TAB_REACH, 0.68, 0.2], to: [0.62, 0.11] },
  { c: [0.58, 0.06, 0.6, 0], to: [0.64, 0] },
  { to: [1, 0] },
];

const n = (value: number) => (Math.round(value * 100) / 100).toString();

/** The path commands of one edge from `from` to `to`, its tab (`side` +1) or notch (-1) on the `out` side. */
function edge(from: [number, number], to: [number, number], out: [number, number], side: number, length: number): string {
  const at = (u: number, v: number): string => {
    const x = from[0] + (to[0] - from[0]) * u + out[0] * v * side * length;
    const y = from[1] + (to[1] - from[1]) * u + out[1] * v * side * length;
    return `${n(x)} ${n(y)}`;
  };
  if (side === 0) return ` L ${at(1, 0)}`;
  return PROFILE.map((step) =>
    step.c ? ` C ${at(step.c[0], step.c[1])} ${at(step.c[2], step.c[3])} ${at(step.to[0], step.to[1])}` : ` L ${at(step.to[0], step.to[1])}`,
  ).join("");
}

/** The closed outline of the piece for `slot`, on a picture whose pieces are `size` units square. */
export function piecePath(deal: JigsawDeal, slot: number, size: number): string {
  const { row, col } = slotPosition(deal, slot);
  const sides = pieceSides(deal, slot);
  const x0 = col * size;
  const y0 = row * size;
  const x1 = x0 + size;
  const y1 = y0 + size;
  return (
    `M ${n(x0)} ${n(y0)}` +
    edge([x0, y0], [x1, y0], [0, -1], sides.top, size) +
    edge([x1, y0], [x1, y1], [1, 0], sides.right, size) +
    edge([x1, y1], [x0, y1], [0, 1], sides.bottom, size) +
    edge([x0, y1], [x0, y0], [-1, 0], sides.left, size) +
    " Z"
  );
}

/** The part of the picture a piece's drawing shows: its square plus a margin for tabs, in picture units. */
export function pieceViewBox(deal: JigsawDeal, slot: number, size: number): { x: number; y: number; w: number; h: number } {
  const { row, col } = slotPosition(deal, slot);
  const m = size * JIGSAW_PIECE_MARGIN;
  return { x: col * size - m, y: row * size - m, w: size + 2 * m, h: size + 2 * m };
}
