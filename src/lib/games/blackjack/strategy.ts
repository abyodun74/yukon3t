// The suggested decision for a Blackjack hand (Games hub Phase 10), pure and client-safe: the well-known "basic
// strategy" table for these rules (no splitting, Double on any first two cards, the dealer standing or drawing on a soft
// 17 by level). Beginner shows it on the board as a hint; the tests use it as the player in the winnability simulation.
// It depends only on your cards and the dealer's face-up card (never on the cards still in the shoe).
// Tests: strategy.test.ts.

import { cardValue, handTotal } from "@/lib/games/blackjack/cards";
import { BLACKJACK_LEVELS, canDouble, type BjDecision, type BjState } from "@/lib/games/blackjack/rules";
import type { GameDifficulty } from "@/lib/games/progress";

/** The dealer's face-up card as 2..11 (ace = 11). */
function upValue(card: number): number {
  const v = cardValue(card);
  return v === 1 ? 11 : v;
}

/** The table's answer for `player` against the dealer's face-up card. */
export function basicStrategy(player: readonly number[], dealerUp: number, difficulty: GameDifficulty, doubleAllowed: boolean): BjDecision {
  const level = BLACKJACK_LEVELS[difficulty];
  const up = upValue(dealerUp);
  const { total, soft } = handTotal(player);
  const dbl = (otherwise: BjDecision): BjDecision => (doubleAllowed ? "d" : otherwise);
  if (soft) {
    if (total >= 19) return "s";
    if (total === 18) {
      if (up >= 3 && up <= 6) return dbl("s");
      if (level.dealerHitsSoft17 && up === 2) return dbl("s");
      return up <= 8 ? "s" : "h";
    }
    if (total === 17) return up >= 3 && up <= 6 ? dbl("h") : "h";
    if (total === 15 || total === 16) return up >= 4 && up <= 6 ? dbl("h") : "h";
    if (total === 13 || total === 14) return up >= 5 && up <= 6 ? dbl("h") : "h";
    return "h";
  }
  if (total >= 17) return "s";
  if (total >= 13) return up <= 6 ? "s" : "h";
  if (total === 12) return up >= 4 && up <= 6 ? "s" : "h";
  if (total === 11) return up <= 10 || level.dealerHitsSoft17 || level.decks === 1 ? dbl("h") : "h";
  if (total === 10) return up <= 9 ? dbl("h") : "h";
  if (total === 9) return up >= 3 && up <= 6 ? dbl("h") : "h";
  return "h";
}

/** The suggestion for the hand waiting in `state`, or null when nothing is waiting. */
export function suggestedDecision(state: BjState): BjDecision | null {
  if (!state.current) return null;
  return basicStrategy(state.current.player, state.current.dealer[0], state.difficulty, canDouble(state));
}
