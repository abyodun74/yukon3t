// Word Tiles colours (Games hub Phase 6), pure and client-safe: the board component takes every colour from here and
// palette.test.ts checks the contrast. A premium square is told apart by its TEXT first ("2L", "3L", "2W", "3W", a star
// on the start square; its label says it in words) and by colour second; every label is 4.5:1 on its square. Tiles are
// cream with dark letters and values (4.5:1); a blank shows its letter in another colour with a dotted underline and
// the value 0 (and says "blank" in its label), a tile just placed this turn has a two-tone ring (ink + white), and the
// last move's tiles carry a corner mark (and say "last move"): never colour alone. One palette for light and dark themes
// (the board is a lit object on the page, like the other Games hub boards).

import { PREMIUM } from "@/lib/games/word-tiles/layout";

export const WT_COLORS = {
  /** The tray around the squares. */
  frame: "#17403f",
  /** Grid lines between squares. */
  grid: "#0e2c2b",
  /** A plain square. */
  square: "#dfe9e3",
  /** Tiles. */
  tile: "#fbf1d6",
  tileEdge: "#c9b27a",
  tileText: "#2a1d05",
  /** A blank's chosen letter (with a dotted underline). */
  blankText: "#1d4ed8",
  /** Ring round a tile placed this turn: ink + halo, one of which always shows. */
  ink: "#111827",
  halo: "#ffffff",
  /** Corner mark of the last move's tiles. */
  lastMark: "#b91c1c",
  /** Text on the light overlay and panels. */
  text: "#10302f",
} as const;

/** Each premium kind: its square colour and its label colour. */
export const WT_PREMIUM_COLORS: Readonly<Record<number, { bg: string; fg: string }>> = {
  [PREMIUM.none]: { bg: WT_COLORS.square, fg: "#1f3b39" },
  [PREMIUM.doubleLetter]: { bg: "#bfe0f2", fg: "#0b3550" },
  [PREMIUM.tripleLetter]: { bg: "#2f6aa6", fg: "#ffffff" },
  [PREMIUM.doubleWord]: { bg: "#f5c9a7", fg: "#5e2508" },
  [PREMIUM.tripleWord]: { bg: "#b23a24", fg: "#ffffff" },
  [PREMIUM.start]: { bg: "#f1d46a", fg: "#3f2d00" },
};

/** A tile's drop onto the board (ms): a short ease-out tween; instant under reduced motion (globals.css). */
export const WT_PLACE_MS = 160;
