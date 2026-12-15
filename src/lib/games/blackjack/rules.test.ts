import { describe, expect, it } from "vitest";
import { dealSeed } from "@/lib/games/deals";
import { GAME_DIFFICULTIES, puzzleIdFor } from "@/lib/games/progress";
import { seededRandom } from "@/lib/games/seeded";
import { cardRank, cardSuit, cardValue, handTotal, isNatural, shuffleShoe, RANK_INDEX } from "@/lib/games/blackjack/cards";
import {
  BJ_MAX_DECISIONS,
  BLACKJACK_LEVELS,
  applyDecision,
  canDouble,
  isClearedBlackjackRound,
  newBlackjackRound,
  parseDecisions,
  replayBlackjackRound,
  type BjDecision,
  type BjState,
} from "@/lib/games/blackjack/rules";
import { suggestedDecision } from "@/lib/games/blackjack/strategy";

// Blackjack's rules (Games hub Phase 10): card values and soft totals, the seeded shuffle (mulberry32 from the deal's
// seed, the same every time), the levels, Double only on the first two cards, a doubled hand counting twice either way,
// the round as a race of hands, and the server's replay equal to the live game. Fuzz: random decision lists never
// crash, are refused exactly when one decision is illegal where it comes, and a clear is only ever a finished round.

// Card faces: rank = card % 13 (0 = ace .. 12 = king), suit = card / 13.
const A = 0;
const FIVE = 4;
const SIX = 5;
const SEVEN = 6;
const NINE = 8;
const TEN = 9;
const KING = 12;

describe("cards", () => {
  it("counts aces as 1 or 11 (soft), pictures as 10", () => {
    expect(cardValue(A)).toBe(1);
    expect(cardValue(TEN)).toBe(10);
    expect(cardValue(KING)).toBe(10);
    expect(handTotal([A, SIX])).toEqual({ total: 17, soft: true });
    expect(handTotal([A, SIX, TEN])).toEqual({ total: 17, soft: false });
    expect(handTotal([A, A, NINE])).toEqual({ total: 21, soft: true });
    expect(handTotal([TEN, SIX, FIVE])).toEqual({ total: 21, soft: false });
    expect(handTotal([KING, SEVEN, FIVE])).toEqual({ total: 22, soft: false });
    expect(isNatural([A, KING])).toBe(true);
    expect(isNatural([A, FIVE, FIVE])).toBe(false);
    expect(cardSuit(13 + 3)).toBe("hearts");
    expect(RANK_INDEX[cardRank(51)]).toBe("K");
  });

  it("shuffles the same shoe from the same seed, a different one otherwise, and never loses or adds a card", () => {
    for (const decks of [1, 6]) {
      const a = shuffleShoe(12345, decks, 0);
      expect(a).toEqual(shuffleShoe(12345, decks, 0));
      expect(a).not.toEqual(shuffleShoe(12346, decks, 0));
      expect(a).not.toEqual(shuffleShoe(12345, decks, 1));
      expect(a).toHaveLength(52 * decks);
      const counts = new Array(52).fill(0);
      for (const c of a) counts[c]++;
      expect(counts.every((n) => n === decks)).toBe(true);
    }
  });

  it("pins the first Beginner shoe (a change of shuffle would change every deal already handed out)", () => {
    const shoe = shuffleShoe(dealSeed("blackjack", "b01"), 1, 0);
    let h = 0;
    for (const c of shoe) h = (Math.imul(h, 31) + c) >>> 0;
    expect(shoe.slice(0, 8).every((c) => c >= 0 && c < 52)).toBe(true);
    // Pinned from this code; if it changes, the shuffle changed and every deal already handed out with it.
    expect(h).toBe(3239214044);
  });
});

describe("levels", () => {
  it("Beginner: one deck, dealer stands on 17, hints, 3 hands before the dealer's 4; Intermediate: no hints, 3 before 3; Expert: six decks, dealer hits soft 17, 4 before 3", () => {
    expect(BLACKJACK_LEVELS.beginner).toMatchObject({ decks: 1, dealerHitsSoft17: false, hints: true, winsNeeded: 3, dealerWinsToEnd: 4 });
    expect(BLACKJACK_LEVELS.intermediate).toMatchObject({ decks: 1, dealerHitsSoft17: false, hints: false, winsNeeded: 3, dealerWinsToEnd: 3 });
    expect(BLACKJACK_LEVELS.expert).toMatchObject({ decks: 6, dealerHitsSoft17: true, hints: false, winsNeeded: 4, dealerWinsToEnd: 3 });
  });
});

/** Plays a round with a seeded random player that only makes legal choices. */
function randomRound(level: (typeof GAME_DIFFICULTIES)[number], seed: number, rng: () => number): BjState {
  let s = newBlackjackRound(level, seed);
  while (s.outcome === "playing") {
    const options: BjDecision[] = canDouble(s) ? ["h", "s", "d"] : ["h", "s"];
    s = applyDecision(s, options[Math.floor(rng() * options.length)])!;
  }
  return s;
}

describe("a round", () => {
  it("is the same every time from the same seed, and the server's replay equals the live round", () => {
    for (const level of GAME_DIFFICULTIES) {
      for (let n = 1; n <= 20; n++) {
        const seed = dealSeed("blackjack", puzzleIdFor(level, n));
        const live = randomRound(level, seed, seededRandom(n));
        expect(randomRound(level, seed, seededRandom(n))).toEqual(live);
        const replay = replayBlackjackRound(level, seed, parseDecisions(live.decisions)!);
        expect(replay).toEqual(live);
        expect(isClearedBlackjackRound(level, seed, live.decisions)).toBe(live.outcome === "cleared");
      }
    }
  });

  it("allows Double only on the first two cards, and a doubled hand counts twice either way", () => {
    let found = false;
    for (let n = 1; n <= 99 && !found; n++) {
      const s = newBlackjackRound("beginner", dealSeed("blackjack", puzzleIdFor("beginner", n)));
      if (s.outcome !== "playing") continue;
      expect(canDouble(s)).toBe(true);
      const hit = applyDecision(s, "h")!;
      if (hit.current && hit.hands.length === s.hands.length) {
        expect(canDouble(hit)).toBe(false);
        expect(applyDecision(hit, "d")).toBeNull();
      }
      const doubled = applyDecision(s, "d")!;
      const hand = doubled.hands[s.hands.length];
      expect(hand.doubled).toBe(true);
      expect(hand.player).toHaveLength(3);
      const before = { p: s.playerWins, d: s.dealerWins };
      if (hand.result === "player") expect(doubled.playerWins - before.p).toBe(2);
      if (hand.result === "dealer") expect(doubled.dealerWins - before.d).toBe(2);
      if (hand.result !== "tie") found = true;
    }
    expect(found).toBe(true);
  });

  it("ends as soon as one side has its hands, and refuses any decision after that", () => {
    for (const level of GAME_DIFFICULTIES) {
      const s = randomRound(level, dealSeed("blackjack", puzzleIdFor(level, 5)), seededRandom(9));
      const { winsNeeded, dealerWinsToEnd } = BLACKJACK_LEVELS[level];
      if (s.outcome === "cleared") expect(s.playerWins).toBeGreaterThanOrEqual(winsNeeded);
      if (s.outcome === "dealer") expect(s.dealerWins).toBeGreaterThanOrEqual(dealerWinsToEnd);
      expect(applyDecision(s, "s")).toBeNull();
      expect(isClearedBlackjackRound(level, s.seed, s.decisions + "s")).toBe(false);
    }
  });

  it("deals the dealer's hand by the level's soft-17 rule", () => {
    for (const level of GAME_DIFFICULTIES) {
      for (let n = 1; n <= 30; n++) {
        const s = randomRound(level, dealSeed("blackjack", puzzleIdFor(level, n)), seededRandom(n + 100));
        for (const hand of s.hands) {
          if (hand.how !== "compare" && hand.how !== "dealerBust") continue;
          // Every card but the dealer's last was drawn while the rule said draw.
          for (let k = 2; k < hand.dealer.length; k++) {
            const { total, soft } = handTotal(hand.dealer.slice(0, k));
            expect(total < 17 || (BLACKJACK_LEVELS[level].dealerHitsSoft17 && total === 17 && soft)).toBe(true);
          }
          const final = handTotal(hand.dealer);
          if (final.total <= 21) {
            expect(final.total).toBeGreaterThanOrEqual(17);
            if (BLACKJACK_LEVELS[level].dealerHitsSoft17) expect(final.total === 17 && final.soft).toBe(false);
          }
        }
      }
    }
  });
});

describe("decision lists", () => {
  it("accept only h / s / d, at most the cap", () => {
    expect(parseDecisions("")).toEqual([]);
    expect(parseDecisions("hsd")).toEqual(["h", "s", "d"]);
    for (const bad of ["H", "x", "h s", "1", "h".repeat(BJ_MAX_DECISIONS + 1)]) expect(parseDecisions(bad)).toBeNull();
    expect(parseDecisions("h".repeat(BJ_MAX_DECISIONS))).not.toBeNull();
    expect(isClearedBlackjackRound("beginner", 1, "")).toBe(false);
  });

  it("fuzz: random strings never throw, are refused exactly at their first illegal decision, and clear only a finished round", { timeout: 60_000 }, () => {
    const rng = seededRandom(2026);
    for (let i = 0; i < 1500; i++) {
      const level = GAME_DIFFICULTIES[i % 3];
      const seed = Math.floor(rng() * 2 ** 32);
      const len = Math.floor(rng() * 40);
      let text = "";
      for (let k = 0; k < len; k++) text += "hsd"[Math.floor(rng() * 3)];
      // Walk it decision by decision: the replay is null exactly when some step is illegal.
      let s: BjState | null = newBlackjackRound(level, seed);
      for (const d of text) s = s ? applyDecision(s, d as BjDecision) : null;
      const replay = replayBlackjackRound(level, seed, parseDecisions(text)!);
      expect(replay).toEqual(s);
      expect(isClearedBlackjackRound(level, seed, text)).toBe(!!s && s.outcome === "cleared");
    }
  });

  it("the suggestion is always a legal decision", () => {
    for (const level of GAME_DIFFICULTIES) {
      for (let n = 1; n <= 30; n++) {
        let s = newBlackjackRound(level, dealSeed("blackjack", puzzleIdFor(level, n)));
        while (s.outcome === "playing") {
          const d = suggestedDecision(s)!;
          const next = applyDecision(s, d);
          expect(next).not.toBeNull();
          s = next!;
        }
        expect(suggestedDecision(s)).toBeNull();
      }
    }
  });
});
