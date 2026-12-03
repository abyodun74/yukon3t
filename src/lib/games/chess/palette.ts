// Chess's colours, pure and client-safe: the board component takes every colour from here and palette.test.ts checks
// the contrast. Pieces are told apart by SHAPE first (each of the six has its own silhouette, chess-pieces.tsx) and by
// colour second: White's pieces are a light fill with a dark outline, Black's a dark fill with a light inner line, so
// on every square colour (plain or last-move tinted) each piece stands out at least 3:1 (WCAG non-text) by its fill or
// its outline. Every mark drawn on a square (picked-up ring, move dot, capture ring, check ring) is two-tone, and one
// of its two tones reaches 3:1 on every square colour. The square names along the edges are text: 4.5:1 on their
// square. The board looks the same in light and dark themes (a lit object on the page), so one palette covers both.

export const CHESS_SQUARES = {
  light: "#e9edf2",
  dark: "#557499",
  /** The last move's two squares are tinted (and carry a corner mark; the label says it too: never colour alone). */
  lastLight: "#f6e7a6",
  lastDark: "#948a3d",
} as const;

export const CHESS_COLORS = {
  /** The tray around the squares. */
  frame: "#2c3e57",
  /** Edge labels (a-h, 1-8) drawn on the squares: on a light square dark, on a dark square white, on the tinted dark
   *  square of the last move `ink`. */
  labelOnLight: "#2c3e57",
  labelOnDark: "#ffffff",
  /** Two-tone marks: an ink tone and a light tone, one of which always shows. */
  ink: "#111827",
  glow: "#fde047",
  halo: "#ffffff",
  /** The king in check: a red ring with a white ring inside it, plus "!" (and its label). */
  check: "#b91c1c",
  /** Promotion dialog and other text on white. */
  text: "#172554",
} as const;

export const CHESS_PIECE_COLORS = {
  white: { fill: "#ffffff", line: "#111827" },
  black: { fill: "#1b2433", line: "#e5e7eb" },
} as const;

/** A move's slide (ms). Instant under reduced motion (globals.css). */
export const CHESS_MOVE_MS = 180;
