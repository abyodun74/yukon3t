// Colours and ball markings of the cue tables (Pool and Snooker, Games hub Phase 5), pure and client-safe. Original
// procedural art: no logos, brands or anyone's table design. A ball is never told apart by colour alone: every pool ball
// shows its number on a white disc and the stripes (9-15) carry a white band; the snooker colours show their place in
// the clearing order (1 yellow .. 6 black) on a white disc, the reds show no number, and the cue ball is plain white.
// palette.test.ts: every label 4.5:1 on its disc, every ball (body or rim) 3:1 on the cloth, every line on the cloth
// 3:1, text drawn on the table 4.5:1.

import type { CueGameKey } from "@/lib/games/cue/table";

export type BallLook = {
  /** Main colour of the ball. */
  body: string;
  /** Pool stripes: the ball is white with a band of `body`. */
  stripe: boolean;
  /** The number shown on a white disc (null: no disc). */
  label: string | null;
  /** A thin outline drawn round the ball (dark balls on dark cloth stay visible). */
  rim: string;
};

export const CUE_COLORS = {
  pool: { cloth: "#1d6a80", clothDark: "#155262", rail: "#5b3a24", railLight: "#7a5134", pocket: "#0b0b0b", line: "#e7f1f4" },
  snooker: { cloth: "#1f6a3a", clothDark: "#17522c", rail: "#4a2f1d", railLight: "#6b4429", pocket: "#0b0b0b", line: "#e9f3ec" },
  labelDisc: "#ffffff",
  labelInk: "#111111",
  aim: "#ffffff",
  aimInvalid: "#ffd166",
  cueBall: "#f7f5ee",
} as const;

const POOL_BODIES: Record<number, string> = {
  1: "#f2c230",
  2: "#1f4fb4",
  3: "#c8262c",
  4: "#5b2a86",
  5: "#e8701a",
  6: "#1b7a3e",
  7: "#7a1f2b",
  8: "#141414",
};

const SNOOKER_BODIES: Record<number, string> = {
  7: "#f4d03f", // yellow
  8: "#2e9e4f", // green
  9: "#7b4a26", // brown
  10: "#2456c9", // blue
  11: "#f28bb4", // pink
  12: "#121212", // black
};
const SNOOKER_RED = "#c0262d";

export function ballLook(game: CueGameKey, id: number): BallLook {
  if (id === 0) return { body: CUE_COLORS.cueBall, stripe: false, label: null, rim: "#9a978d" };
  if (game === "pool") {
    const solid = id <= 8;
    const body = POOL_BODIES[solid ? id : id - 8];
    return { body, stripe: !solid, label: String(id), rim: "#f2f2f2" };
  }
  if (id >= 1 && id <= 6) return { body: SNOOKER_RED, stripe: false, label: null, rim: "#f2f2f2" };
  return { body: SNOOKER_BODIES[id], stripe: false, label: String(id - 6), rim: "#f2f2f2" };
}

/** WCAG relative luminance of a #rrggbb colour. */
export function luminance(hex: string): number {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = v.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** How long one simulated second takes on screen (a shot is played back a little faster than real time). */
export const CUE_PLAYBACK_SPEED = 1.6;
