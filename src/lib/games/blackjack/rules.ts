// Blackjack's rules (Games hub Phase 10), pure and client-safe. A card game against the dealer: get closer to 21 than
// the dealer without going over. There is NOTHING to stake here: no money, no counters, nothing that stands for value;
// a hand is simply taken by you, taken by the dealer, or tied, and a ROUND is a race of hands against the dealer.
//
// Rules set (owner brief, kept minimal and documented):
// - Actions: Hit (take a card), Stand (stop), Double (only on your first two cards: take exactly one more card and stop;
//   the hand then counts TWICE in the round, whichever way it goes). Splitting pairs is NOT offered (a pair is played as
//   its total); there is no surrender and no side option of any kind.
// - Dealing: you, the dealer's face-up card, you, the dealer's face-down card. A two-card 21 (ace + ten-count card) is a
//   natural: if either side has one the hand ends at once (both = a tie). The dealer only ever acts after you stand.
// - The dealer draws to 17. Beginner and Intermediate: the dealer stands on every 17 (also a "soft" 17, with an ace
//   counting 11). Expert: the dealer also draws on a soft 17 (a tighter rule for you).
// - 21 exactly ends your turn by itself; over 21 is a bust and the hand goes to the dealer at once.
// - A ROUND: you need `winsNeeded` hands before the dealer takes `dealerWinsToEnd` (a doubled hand counts 2 for whoever
//   takes it; ties count for nobody). Taking the round is a CLEAR. A round that reaches BJ_MAX_HANDS hands without either
//   (practically impossible) is unfinished and clears nothing.
// - The shoe: `decks` decks shuffled from the deal's seed (cards.ts). Before a hand, if fewer than `cutCards` cards are
//   left, a fresh shoe is shuffled (shuffle number + 1); a shoe that runs out mid-hand does the same.
// Everything is a function of the level, the deal's seed and the player's decisions, so a round is its decision list:
// one letter per decision (h / s / d), and the server replays it (isClearedBlackjackRound). No clocks anywhere.
// Tests: rules.test.ts, strategy.test.ts (levels winnable by simulation).

import type { GameDifficulty } from "@/lib/games/progress";
import { handTotal, isNatural, shuffleShoe } from "@/lib/games/blackjack/cards";

export type BlackjackLevel = {
  decks: number;
  /** Whether the dealer draws on a soft 17 (Expert) or stands on every 17. */
  dealerHitsSoft17: boolean;
  /** Whether the board shows the suggested decision (Beginner). */
  hints: boolean;
  /** Hands you need to take the round. */
  winsNeeded: number;
  /** Hands the dealer needs to take the round. */
  dealerWinsToEnd: number;
  /** A fresh shoe before a hand when fewer cards than this are left. */
  cutCards: number;
};

/**
 * The three levels. Measured with the basic-strategy player (strategy.test.ts, all 99 deals of each level): Beginner
 * clears most rounds, Intermediate a little under half, Expert about a quarter to a third, so every level is winnable
 * and none is a sure thing.
 */
export const BLACKJACK_LEVELS: Readonly<Record<GameDifficulty, BlackjackLevel>> = {
  beginner: { decks: 1, dealerHitsSoft17: false, hints: true, winsNeeded: 3, dealerWinsToEnd: 4, cutCards: 15 },
  intermediate: { decks: 1, dealerHitsSoft17: false, hints: false, winsNeeded: 3, dealerWinsToEnd: 3, cutCards: 15 },
  expert: { decks: 6, dealerHitsSoft17: true, hints: false, winsNeeded: 4, dealerWinsToEnd: 3, cutCards: 78 },
};

/** Most hands in one round (then it is unfinished). */
export const BJ_MAX_HANDS = 60;
/** Most decisions a round can be sent with (Zod and the parser). */
export const BJ_MAX_DECISIONS = 400;

export type BjDecision = "h" | "s" | "d";
export const BJ_DECISIONS_PATTERN = /^[hsd]*$/;

export type BjHandResult = "player" | "dealer" | "tie";

/** A finished hand, as the board shows it. */
export type BjHand = {
  player: number[];
  dealer: number[];
  doubled: boolean;
  result: BjHandResult;
  /** How it ended: a natural, a bust, or the totals compared. */
  how: "natural" | "playerBust" | "dealerBust" | "compare";
};

export type BjOutcome = "playing" | "cleared" | "dealer" | "unfinished";

export type BjState = {
  difficulty: GameDifficulty;
  seed: number;
  shoe: readonly number[];
  pos: number;
  shuffleNo: number;
  /** Finished hands, in order. */
  hands: BjHand[];
  /** The hand waiting for a decision (null once the round is over). */
  current: { player: number[]; dealer: number[] } | null;
  playerWins: number;
  dealerWins: number;
  outcome: BjOutcome;
  /** Decisions made so far (the proof). */
  decisions: string;
};

type Work = { -readonly [K in keyof BjState]: BjState[K] };

function draw(s: Work): number {
  if (s.pos >= s.shoe.length) {
    s.shuffleNo++;
    s.shoe = shuffleShoe(s.seed, BLACKJACK_LEVELS[s.difficulty].decks, s.shuffleNo);
    s.pos = 0;
  }
  return s.shoe[s.pos++];
}

function finishHand(s: Work, hand: BjHand): void {
  const level = BLACKJACK_LEVELS[s.difficulty];
  s.hands = [...s.hands, hand];
  s.current = null;
  const weight = hand.doubled ? 2 : 1;
  if (hand.result === "player") s.playerWins += weight;
  else if (hand.result === "dealer") s.dealerWins += weight;
  if (s.playerWins >= level.winsNeeded) s.outcome = "cleared";
  else if (s.dealerWins >= level.dealerWinsToEnd) s.outcome = "dealer";
  else if (s.hands.length >= BJ_MAX_HANDS) s.outcome = "unfinished";
}

/** The dealer plays out their hand and the totals are compared (the player stood or doubled, not bust). */
function dealerPlays(s: Work, player: number[], dealer: number[], doubled: boolean): void {
  const level = BLACKJACK_LEVELS[s.difficulty];
  const d = [...dealer];
  for (;;) {
    const { total, soft } = handTotal(d);
    if (total < 17 || (level.dealerHitsSoft17 && total === 17 && soft)) d.push(draw(s));
    else break;
  }
  const p = handTotal(player).total;
  const t = handTotal(d).total;
  if (t > 21) finishHand(s, { player, dealer: d, doubled, result: "player", how: "dealerBust" });
  else finishHand(s, { player, dealer: d, doubled, result: p > t ? "player" : p < t ? "dealer" : "tie", how: "compare" });
}

/** Deals hands until one needs a decision or the round is over (naturals end a hand by themselves). */
function dealUntilDecision(s: Work): void {
  const level = BLACKJACK_LEVELS[s.difficulty];
  while (s.outcome === "playing" && !s.current) {
    if (s.shoe.length - s.pos < level.cutCards) {
      s.shuffleNo++;
      s.shoe = shuffleShoe(s.seed, level.decks, s.shuffleNo);
      s.pos = 0;
    }
    const p1 = draw(s);
    const d1 = draw(s);
    const p2 = draw(s);
    const d2 = draw(s);
    const player = [p1, p2];
    const dealer = [d1, d2];
    const pn = isNatural(player);
    const dn = isNatural(dealer);
    if (pn || dn) {
      finishHand(s, { player, dealer, doubled: false, result: pn && dn ? "tie" : pn ? "player" : "dealer", how: "natural" });
      continue;
    }
    s.current = { player, dealer };
  }
}

/** A round's start: the first hands dealt up to the first decision. */
export function newBlackjackRound(difficulty: GameDifficulty, seed: number): BjState {
  const s: Work = {
    difficulty,
    seed: seed >>> 0,
    shoe: shuffleShoe(seed >>> 0, BLACKJACK_LEVELS[difficulty].decks, 0),
    pos: 0,
    shuffleNo: 0,
    hands: [],
    current: null,
    playerWins: 0,
    dealerWins: 0,
    outcome: "playing",
    decisions: "",
  };
  dealUntilDecision(s);
  return s;
}

/** Whether Double is allowed now (your first two cards only). */
export function canDouble(state: BjState): boolean {
  return state.outcome === "playing" && !!state.current && state.current.player.length === 2;
}

/** One decision applied (then dealing goes on to the next decision). Null when it isn't legal now. */
export function applyDecision(state: BjState, decision: BjDecision): BjState | null {
  if (state.outcome !== "playing" || !state.current) return null;
  if (decision === "d" && !canDouble(state)) return null;
  if (decision !== "h" && decision !== "s" && decision !== "d") return null;
  const s: Work = { ...state, hands: state.hands, decisions: state.decisions + decision };
  const player = [...state.current.player];
  const dealer = [...state.current.dealer];
  if (decision === "s") {
    s.current = null;
    dealerPlays(s, player, dealer, false);
  } else {
    player.push(draw(s));
    const total = handTotal(player).total;
    if (total > 21) {
      s.current = null;
      finishHand(s, { player, dealer, doubled: decision === "d", result: "dealer", how: "playerBust" });
    } else if (decision === "d" || total === 21) {
      s.current = null;
      dealerPlays(s, player, dealer, decision === "d");
    } else {
      s.current = { player, dealer };
    }
  }
  dealUntilDecision(s);
  return s;
}

/** A decision list as a string, or null if it isn't one (only h / s / d, at most BJ_MAX_DECISIONS). */
export function parseDecisions(text: string): BjDecision[] | null {
  if (typeof text !== "string" || text.length > BJ_MAX_DECISIONS || !BJ_DECISIONS_PATTERN.test(text)) return null;
  return [...text] as BjDecision[];
}

/** A round replayed from its decisions; null if any decision isn't legal where it comes (including after the end). */
export function replayBlackjackRound(difficulty: GameDifficulty, seed: number, decisions: readonly BjDecision[]): BjState | null {
  let state: BjState | null = newBlackjackRound(difficulty, seed);
  for (const d of decisions) {
    state = applyDecision(state, d);
    if (!state) return null;
  }
  return state;
}

/** The server's check: a legal decision list, every decision used, that ends with the round taken by the player. */
export function isClearedBlackjackRound(difficulty: GameDifficulty, seed: number, decisions: string): boolean {
  const list = parseDecisions(decisions);
  if (!list) return false;
  const state = replayBlackjackRound(difficulty, seed, list);
  return !!state && state.outcome === "cleared";
}
