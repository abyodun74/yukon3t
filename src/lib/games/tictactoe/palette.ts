// Tic-Tac-Toe's colours, pure and client-safe: the board component takes every colour here, and palette.test.ts checks
// the contrast. The two marks are told apart by SHAPE (X a cross, O a ring), never colour alone; each mark stands out
// 4.5:1 from its square, and so does the outline of the line that ended a game (with a label as well). One palette for
// light and dark themes (a lit board on the page).

import type { Mark } from "@/lib/games/tictactoe/rules";

export const TTT_COLORS = {
  /** The board behind the squares (the grid lines show through the gaps). */
  board: "#1e293b",
  /** An empty square. */
  cell: "#f8fafc",
  /** The square the keyboard is on (an outline as well as this). */
  focus: "#1d4ed8",
  /** The outline drawn round the squares of the winning line. */
  line: "#b45309",
} as const;

/** Each mark's colour and shape (1 = X, moves first; 2 = O). */
export const TTT_MARKS: Readonly<Record<Exclude<Mark, 0>, { color: string; shape: "cross" | "ring" }>> = {
  1: { color: "#1e3a8a", shape: "cross" },
  2: { color: "#9f1239", shape: "ring" },
};

/** How long a mark takes to draw in (ms). Instant under reduced motion (globals.css). */
export const TTT_MARK_MS = 160;
