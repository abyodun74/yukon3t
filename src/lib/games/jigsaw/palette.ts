// Jigsaw's colours, pure and client-safe: the board component takes every colour here, and palette.test.ts checks the
// contrast. The picture itself is the deal's own (picture.ts); these are the frame around it. Which piece is which is
// never told by colour alone: a piece is chosen by its place in the tray, and "Show numbers" puts the number of each
// piece and space on them (a dark badge with light text). The chosen piece gets a thick outline AND a raised position,
// an empty space a dashed outline, a space with its piece in it none. One palette for light and dark themes.

export const JIGSAW_COLORS = {
  /** The board's empty background (what shows in a space nobody has filled). */
  board: "#e2e8f0",
  /** The dashed outline of an empty space. */
  slotLine: "#334155",
  /** The focus/selection outline (the chosen piece in the tray, the space the keyboard is on). */
  focus: "#1d4ed8",
  /** The number badge on pieces and spaces. */
  badge: "#0f172a",
  badgeText: "#ffffff",
  /** The thin outline every piece has, so pieces read as pieces on any picture. */
  pieceLine: "#0f172a",
  /** The tray's background. */
  tray: "#f8fafc",
} as const;

/** How long a piece takes to settle into its space, and to slide back to the tray when it doesn't fit (ms). Instant
 *  under reduced motion (globals.css). */
export const JIGSAW_SNAP_MS = 180;
export const JIGSAW_RETURN_MS = 220;
