// The Penalty Shootout's goal confetti (Games hub Phase 7), pure and client-safe. The shared level-unlock confetti
// (level-celebration.ts confettiPlan + .level-celebration-piece) falls 100vh over 2-3 s because it covers the whole
// screen; inside the pitch (a ~230 px box on a phone) that same fall crossed the box in a few hundred milliseconds and
// spent the rest of its life clipped below it, so the render check never caught a piece on screen. Here every piece
// falls exactly the stage's own height (measured, in px; no viewport or container query units) plus a small margin,
// starts within the first part of the celebration and ends before it is taken down (SOCCER_CELEBRATION_MS), so the
// pieces are actually visible over the pitch for most of the goal moment. Tests: confetti.test.ts.

import { confettiPlan, CONFETTI_COLORS, type ConfettiPiece } from "@/lib/level-celebration";
import { SOCCER_CELEBRATION_MS } from "@/lib/games/soccer/palette";

export const SOCCER_CONFETTI_COUNT = 28;
export const SOCCER_CONFETTI_MAX_DELAY_MS = 350;
export const SOCCER_CONFETTI_MIN_MS = 1500;
export const SOCCER_CONFETTI_MAX_MS = 2100;
/** Pieces start this far above the stage and end this far below it, px. */
export const SOCCER_CONFETTI_MARGIN_PX = 16;

export type SoccerConfettiPiece = Omit<ConfettiPiece, "color"> & { color: string; fallPx: number };

/** Confetti for a goal: every third piece in the scoring club's colour, the fall fitted to the stage's height. */
export function soccerConfetti(seed: number, stageHeightPx: number, clubColor: string): SoccerConfettiPiece[] {
  const height = Number.isFinite(stageHeightPx) && stageHeightPx > 0 ? stageHeightPx : 240;
  const span = SOCCER_CONFETTI_MAX_MS - SOCCER_CONFETTI_MIN_MS;
  return confettiPlan(seed, SOCCER_CONFETTI_COUNT).map((p, i) => ({
    ...p,
    delayMs: Math.round((p.delayMs / 450) * SOCCER_CONFETTI_MAX_DELAY_MS),
    durationMs: SOCCER_CONFETTI_MIN_MS + Math.round(((p.durationMs - 1900) / 1100) * span),
    color: i % 3 === 0 ? clubColor : CONFETTI_COLORS[i % CONFETTI_COLORS.length],
    fallPx: Math.round(height + 2 * SOCCER_CONFETTI_MARGIN_PX),
  }));
}

/** Whether every piece has finished before the celebration is taken down. */
export function confettiFitsCelebration(pieces: readonly SoccerConfettiPiece[]): boolean {
  return pieces.every((p) => p.delayMs + p.durationMs <= SOCCER_CELEBRATION_MS);
}
