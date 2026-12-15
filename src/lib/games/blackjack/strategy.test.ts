import { describe, expect, it } from "vitest";
import { dealSeed, DEALS_PER_LEVEL } from "@/lib/games/deals";
import { GAME_DIFFICULTIES, puzzleIdFor, type GameDifficulty } from "@/lib/games/progress";
import { applyDecision, isClearedBlackjackRound, newBlackjackRound } from "@/lib/games/blackjack/rules";
import { basicStrategy, suggestedDecision } from "@/lib/games/blackjack/strategy";

// Winnability (Games hub Phase 10): a basic-strategy player, run over all 99 deals of every level, takes a real share of
// rounds at each level (so every level can be cleared 3 times), Beginner most, Expert least, and none is a sure thing.
// Measured when the levels were set: Beginner about 0.63, Intermediate about 0.5, Expert about 0.32. The table itself
// is spot-checked against the textbook chart.

const A = 0;
const TWO = 1;
const FIVE = 4;
const SIX = 5;
const SEVEN = 6;
const NINE = 8;
const TEN = 9;

function basicRate(level: GameDifficulty): { rate: number; cleared: number } {
  let cleared = 0;
  for (let n = 1; n <= DEALS_PER_LEVEL; n++) {
    const seed = dealSeed("blackjack", puzzleIdFor(level, n));
    let s = newBlackjackRound(level, seed);
    while (s.outcome === "playing") s = applyDecision(s, suggestedDecision(s)!)!;
    if (s.outcome === "cleared") {
      cleared++;
      // The server's check agrees with the live round.
      expect(isClearedBlackjackRound(level, seed, s.decisions)).toBe(true);
    }
  }
  return { rate: cleared / DEALS_PER_LEVEL, cleared };
}

describe("every level is winnable with basic strategy, and harder as it goes", () => {
  it("over all 99 deals of each level", { timeout: 60_000 }, () => {
    const r = Object.fromEntries(GAME_DIFFICULTIES.map((l) => [l, basicRate(l)])) as Record<GameDifficulty, { rate: number; cleared: number }>;
    expect(r.beginner.rate).toBeGreaterThan(0.5);
    expect(r.beginner.rate).toBeLessThan(0.85);
    expect(r.intermediate.rate).toBeGreaterThan(0.35);
    expect(r.intermediate.rate).toBeLessThan(0.7);
    expect(r.expert.rate).toBeGreaterThan(0.2);
    expect(r.expert.rate).toBeLessThan(0.5);
    expect(r.beginner.rate).toBeGreaterThan(r.intermediate.rate);
    expect(r.intermediate.rate).toBeGreaterThan(r.expert.rate);
    for (const l of GAME_DIFFICULTIES) expect(r[l].cleared).toBeGreaterThanOrEqual(3);
  });

  it("standing on everything is much worse than basic strategy at Beginner", { timeout: 60_000 }, () => {
    let stand = 0;
    for (let n = 1; n <= DEALS_PER_LEVEL; n++) {
      let s = newBlackjackRound("beginner", dealSeed("blackjack", puzzleIdFor("beginner", n)));
      while (s.outcome === "playing") s = applyDecision(s, "s")!;
      if (s.outcome === "cleared") stand++;
    }
    expect(stand / DEALS_PER_LEVEL).toBeLessThan(basicRate("beginner").rate);
  });
});

describe("the basic-strategy table", () => {
  it("matches the textbook on well-known hands", () => {
    expect(basicStrategy([TEN, SIX], TEN, "beginner", true)).toBe("h"); // hard 16 v 10
    expect(basicStrategy([TEN, SIX], SIX, "beginner", true)).toBe("s"); // hard 16 v 6
    expect(basicStrategy([FIVE, SIX], TEN, "beginner", true)).toBe("d"); // 11 v 10
    expect(basicStrategy([FIVE, SIX], TEN, "beginner", false)).toBe("h"); // ... without Double
    expect(basicStrategy([TEN, TWO], TWO, "beginner", true)).toBe("h"); // 12 v 2
    expect(basicStrategy([TEN, TWO], FIVE, "beginner", true)).toBe("s"); // 12 v 5
    expect(basicStrategy([A, SEVEN], NINE, "beginner", true)).toBe("h"); // soft 18 v 9
    expect(basicStrategy([A, SEVEN], SEVEN, "beginner", true)).toBe("s"); // soft 18 v 7
    expect(basicStrategy([A, SEVEN], FIVE, "beginner", true)).toBe("d"); // soft 18 v 5
    expect(basicStrategy([A, SEVEN], TWO, "expert", true)).toBe("d"); // soft 18 v 2, dealer hits soft 17
    expect(basicStrategy([A, SEVEN], TWO, "beginner", true)).toBe("s");
    expect(basicStrategy([TEN, SEVEN], A, "expert", true)).toBe("s"); // hard 17
  });
});
