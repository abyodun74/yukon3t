// Cards and the shoe for Blackjack (Games hub Phase 10), pure and client-safe. A card is a number 0..51: its rank is
// `card % 13` (0 = ace, 1..9 = two..ten, 10 = jack, 11 = queen, 12 = king) and its suit `Math.floor(card / 13)`
// (0 spades, 1 hearts, 2 diamonds, 3 clubs). A shoe of `decks` decks is shuffled from the deal's seed and a shuffle
// number with the shared mulberry32 (seeded.ts) and Fisher-Yates, so the server deals exactly the cards a browser dealt.
// No randomness, no clock. Tests: rules.test.ts.

import { hashString, seededRandom, shuffled } from "@/lib/games/seeded";

export const SUITS = ["spades", "hearts", "diamonds", "clubs"] as const;
export type Suit = (typeof SUITS)[number];

/** Rank keys, in rank order (the wording names each one). */
export const RANKS = ["ace", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "jack", "queen", "king"] as const;
export type Rank = (typeof RANKS)[number];

/** What a card face shows in its corner (the same in every language: a playing card's index). */
export const RANK_INDEX = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"] as const;

/** The plain suit symbols drawn on a face (shape tells suits apart; a letter is drawn too). */
export const SUIT_SYMBOL: Readonly<Record<Suit, string>> = { spades: "♠", hearts: "♥", diamonds: "♦", clubs: "♣" };

export function cardRank(card: number): number {
  return card % 13;
}

export function cardSuit(card: number): Suit {
  return SUITS[Math.floor(card / 13) % 4];
}

/** A card's count towards a total: ace 1 (an ace may count 11, see handTotal), two..ten their number, pictures 10. */
export function cardValue(card: number): number {
  const r = cardRank(card);
  return r >= 9 ? 10 : r + 1;
}

/** A hand's best total (an ace counts 11 when that doesn't go over 21) and whether an ace is counting 11 ("soft"). */
export function handTotal(cards: readonly number[]): { total: number; soft: boolean } {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    total += cardValue(c);
    if (cardRank(c) === 0) aces++;
  }
  if (aces > 0 && total + 10 <= 21) return { total: total + 10, soft: true };
  return { total, soft: false };
}

/** Two cards making 21: an ace and a ten-count card. */
export function isNatural(cards: readonly number[]): boolean {
  return cards.length === 2 && handTotal(cards).total === 21;
}

/** The shoe of `decks` decks for shuffle number `shuffleNo` of the deal with `seed`: card faces 0..51, `decks` of each. */
export function shuffleShoe(seed: number, decks: number, shuffleNo: number): number[] {
  const cards: number[] = [];
  for (let d = 0; d < decks; d++) for (let c = 0; c < 52; c++) cards.push(c);
  return shuffled(cards, seededRandom(hashString(`yukon3t.games.blackjack.shoe:${seed >>> 0}:${shuffleNo}`)));
}
