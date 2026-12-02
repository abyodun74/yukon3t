// Four in a Row's colours, pure and client-safe: the board component takes every colour from here, and
// palette.test.ts checks the contrast. A disc's identity is never colour alone: the first player's disc carries a RING
// mark and the second player's a CROSS mark (drawn in fourDiscMark colours, 4.5:1 on their disc), and each disc stands
// out 4.5:1 from the board and from an empty hole. The board looks the same in light and dark themes (a lit object on
// the page), so one palette covers both.

import type { Player } from "@/lib/games/four/rules";

export const FOUR_COLORS = {
  /** The upright frame the holes are cut into. */
  frame: "#1e3a8a",
  /** An empty hole (you see the dark behind the frame). */
  hole: "#0b1226",
  /** The column buttons above the board. */
  button: "#dbeafe",
  buttonText: "#1e3a8a",
  /** The outline drawn around the discs of the line that ended the game (plus a label; never colour alone). */
  line: "#ffffff",
} as const;

/** Each player's disc: its fill, and the colour of its mark (RING for player 1, CROSS for player 2). */
export const FOUR_DISCS: Readonly<Record<Player, { fill: string; mark: string; shape: "ring" | "cross" }>> = {
  1: { fill: "#fbbf24", mark: "#422006", shape: "ring" },
  2: { fill: "#f1f5f9", mark: "#0f172a", shape: "cross" },
};

/** How long a disc takes to fall one row (ms); the whole drop is FOUR_DROP_BASE_MS + rows x this. Instant under
 *  reduced motion (globals.css). */
export const FOUR_DROP_MS_PER_ROW = 55;
export const FOUR_DROP_BASE_MS = 120;

export function fourDropMs(rowsFallen: number): number {
  return FOUR_DROP_BASE_MS + rowsFallen * FOUR_DROP_MS_PER_ROW;
}
