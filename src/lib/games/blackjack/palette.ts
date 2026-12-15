// Blackjack's colours (Games hub Phase 10), pure and client-safe: the card faces and the table take every colour from
// here, and palette.test.ts checks the contrast. Suits are told apart by their SYMBOL and a LETTER on every face, never
// by colour alone (the red / black inks are extra). Original, plain card faces: no picture cards, no deck artwork.

export const BJ_COLORS = {
  /** The table (felt green) and the text on it. */
  table: "#14532d",
  tableInk: "#ffffff",
  /** A card face, its border and the two inks. */
  face: "#ffffff",
  border: "#94a3b8",
  red: "#b91c1c",
  black: "#111827",
  /** The back of a face-down card and its pattern. */
  back: "#1e3a8a",
  backPattern: "#93c5fd",
  /** The suggestion chip (Beginner). */
  hint: "#fef3c7",
  hintInk: "#78350f",
} as const;

/** Red for hearts and diamonds, black for spades and clubs. */
export function suitInk(suit: "spades" | "hearts" | "diamonds" | "clubs"): string {
  return suit === "hearts" || suit === "diamonds" ? BJ_COLORS.red : BJ_COLORS.black;
}

/** How long a card takes to slide in (ms). Instant under reduced motion (globals.css). */
export const BJ_DEAL_MS = 180;
