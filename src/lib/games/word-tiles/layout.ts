// The Word Tiles board (Games hub Phase 6), pure and client-safe: 15 x 15 squares, the start square in the middle and
// OUR OWN premium-square layout (not the commercial game's). It is defined by one eighth of the board (OCTANT, squares
// with row <= column <= 7) and mirrored across both middle lines and the diagonal, so it is the same seen from any side.
// Differences from the commercial pattern, on purpose: the corners are double-word squares, the triple-word squares sit
// four in from each corner along the edges, the start square has no multiplier, and the letter premiums form rings
// rather than the familiar diagonals. Every premium square is labelled with text on the board (2L, 3L, 2W, 3W and
// "Start"; palette.ts adds colour only as a second cue). Tests: rules.test.ts (symmetry, counts).

export const PREMIUM = { none: 0, doubleLetter: 1, tripleLetter: 2, doubleWord: 3, tripleWord: 4, start: 5 } as const;
export type Premium = (typeof PREMIUM)[keyof typeof PREMIUM];

export type Layout = {
  /** Squares per side. */
  size: number;
  /** The start square's index (row * size + column): the first move must cover it. */
  start: number;
  /** One Premium per square, row by row. */
  premium: Uint8Array;
};

export const WT_BOARD_SIZE = 15;

/** One eighth of the 15 x 15 board, [row, column] with row <= column <= 7. */
const OCTANT: ReadonlyArray<readonly [number, number, Premium]> = [
  [0, 0, PREMIUM.doubleWord],
  [0, 4, PREMIUM.tripleWord],
  [0, 7, PREMIUM.tripleLetter],
  [1, 1, PREMIUM.doubleLetter],
  [1, 5, PREMIUM.doubleLetter],
  [2, 4, PREMIUM.tripleLetter],
  [2, 7, PREMIUM.doubleWord],
  [3, 3, PREMIUM.doubleWord],
  [3, 6, PREMIUM.doubleLetter],
  [4, 7, PREMIUM.doubleLetter],
  [5, 5, PREMIUM.tripleLetter],
];

/** A layout of `size` squares a side with premiums at `squares` (mirrored eight ways) and the start in the middle. */
export function makeLayout(size: number, squares: ReadonlyArray<readonly [number, number, Premium]>): Layout {
  const premium = new Uint8Array(size * size);
  const last = size - 1;
  for (const [r, c, p] of squares) {
    for (const [a, b] of [
      [r, c],
      [c, r],
    ]) {
      for (const row of [a, last - a]) for (const col of [b, last - b]) premium[row * size + col] = p;
    }
  }
  const mid = Math.floor(size / 2);
  const start = mid * size + mid;
  premium[start] = PREMIUM.start;
  return { size, start, premium };
}

export const WORD_TILES_LAYOUT: Layout = makeLayout(WT_BOARD_SIZE, OCTANT);

export function letterMultiplier(p: number): number {
  return p === PREMIUM.doubleLetter ? 2 : p === PREMIUM.tripleLetter ? 3 : 1;
}

export function wordMultiplier(p: number): number {
  return p === PREMIUM.doubleWord ? 2 : p === PREMIUM.tripleWord ? 3 : 1;
}
