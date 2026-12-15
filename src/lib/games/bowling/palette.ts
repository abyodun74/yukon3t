// Bowling's colours (Games hub Phase 10), pure and client-safe: the lane renderers (3D and flat) and the scoresheet
// take every colour here, and palette.test.ts checks the contrast. Players are told apart by NAME and number on the
// scoresheet and in every announcement, never by ball colour alone. Everything is original: no brand, alley or
// equipment maker's look.

export const BOWLING_COLORS = {
  /** The lane's maple boards, the darker approach, gutters, kickbacks and the pit. */
  lane: "#d9b07a",
  laneBoard: "#c99a60",
  approach: "#b98a52",
  gutter: "#4b5563",
  kickback: "#1f2937",
  pit: "#0b0f17",
  /** The aiming arrows and dots on the lane. */
  arrow: "#7c2d12",
  /** The aim guide drawn from the ball. */
  guide: "#1d4ed8",
  /** Pins: white with a red neck band. */
  pin: "#f8fafc",
  pinBand: "#b91c1c",
  /** The room around the lane. */
  sky: "#111827",
  /** Scoresheet text and frame cells. */
  sheetInk: "#111827",
  sheetCell: "#ffffff",
  sheetMark: "#1e3a8a",
} as const;

/** One ball colour per player (player 1..4); the scoresheet names them as well. */
export const BALL_COLORS = ["#1d4ed8", "#b91c1c", "#065f46", "#6d28d9"] as const;
