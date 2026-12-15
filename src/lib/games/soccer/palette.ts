// The Penalty Shootout's scene and overlay colours, pure and client-safe (the 3D scene, the flat fallback and the
// overlay text take every colour from here or from a club's kit, teams.ts). palette.test.ts checks that every text
// colour it can put on every background reaches WCAG 4.5:1; the "GOOOOAL!" text is white with a dark outline over any
// flash colour. Original colours only: no real club's or competition's colours are imitated on purpose.

export const SOCCER_COLORS = {
  sky: "#0b1d33",
  grass: "#2f7d32",
  grassStripe: "#2a7230",
  line: "#f4f6f2",
  post: "#ffffff",
  net: "#e5e7eb",
  standLow: "#1f2a37",
  standHigh: "#2b3746",
  crowd: ["#e11d48", "#f59e0b", "#3b82f6", "#10b981", "#f4f4f5", "#a855f7", "#111827"],
  ball: "#ffffff",
  ballPatch: "#1f2937",
  aim: "#facc15",
  diveZone: "#38bdf8",
  /** Overlay text over the stage and its scrim. */
  overlayText: "#ffffff",
  overlayScrim: "#0b1220",
  /** The big goal text's outline (keeps it readable over any kit flash). */
  goalOutline: "#0b1220",
} as const;

/** Playback timing (cosmetic only; plays under reduced motion too): run-up, flight and the hold after, ms. */
export const SOCCER_RUNUP_MS = 450;
export const SOCCER_FLIGHT_MS = 650;
export const SOCCER_HOLD_MS = 500;
/** How long the goal celebration stays over the pitch, ms. */
export const SOCCER_CELEBRATION_MS = 2600;

function channel(v: number): number {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance of a #rrggbb colour. */
export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
