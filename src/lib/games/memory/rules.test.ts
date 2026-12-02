import { describe, expect, it } from "vitest";
import {
  MEMORY_LEVELS,
  MEMORY_MAX_FLIPS,
  MEMORY_MISMATCH_DELAY_MS,
  canFlip,
  cardPosition,
  flipCard,
  isCompletedMemoryGame,
  memoryDeck,
  moveCardFocus,
  newMemoryState,
  replayMemory,
  settleMismatch,
  type MemoryState,
} from "@/lib/games/memory/rules";
import { MEMORY_ICON_KEYS, type MemoryIconKey } from "@/lib/games/memory/icons";
import { DEALS_PER_LEVEL, dealSeed } from "@/lib/games/deals";
import { GAME_DIFFICULTIES, puzzleIdFor } from "@/lib/games/progress";
import { seededRandom } from "@/lib/games/seeded";

// Memory Pairs' rules: every seeded layout has exact pairs, flips follow the rules (never a third card, a mismatch
// waits to be settled), and the server's replay accepts a legal finished game and nothing else.

/** A perfect game: flip each pair's two cards in turn. */
function perfectFlips(deck: readonly MemoryIconKey[]): number[] {
  const seen = new Map<string, number>();
  const flips: number[] = [];
  deck.forEach((icon, i) => {
    const first = seen.get(icon);
    if (first === undefined) seen.set(icon, i);
    else flips.push(first, i);
  });
  return flips;
}

describe("levels and layouts", () => {
  it("has 4 × 3, 6 × 4 and 8 × 6 grids that also fit a phone", () => {
    expect(MEMORY_LEVELS).toEqual({
      beginner: { pairs: 6, wide: 4, narrow: 3 },
      intermediate: { pairs: 12, wide: 6, narrow: 4 },
      expert: { pairs: 24, wide: 8, narrow: 6 },
    });
    for (const d of GAME_DIFFICULTIES) {
      const { pairs, wide, narrow } = MEMORY_LEVELS[d];
      expect((pairs * 2) % wide).toBe(0);
      expect((pairs * 2) % narrow).toBe(0);
    }
    expect(MEMORY_ICON_KEYS.length).toBeGreaterThanOrEqual(MEMORY_LEVELS.expert.pairs);
    expect(new Set(MEMORY_ICON_KEYS).size).toBe(MEMORY_ICON_KEYS.length);
  });

  it("deals every seeded layout of every level as exact pairs, the same way every time", () => {
    for (const d of GAME_DIFFICULTIES) {
      const layouts = new Set<string>();
      for (let n = 1; n <= DEALS_PER_LEVEL; n++) {
        const seed = dealSeed("memory", puzzleIdFor(d, n));
        const deck = memoryDeck(d, seed);
        expect(deck).toHaveLength(MEMORY_LEVELS[d].pairs * 2);
        const counts = new Map<string, number>();
        for (const icon of deck) counts.set(icon, (counts.get(icon) ?? 0) + 1);
        expect(counts.size).toBe(MEMORY_LEVELS[d].pairs);
        for (const [icon, count] of counts) {
          expect(count, icon).toBe(2);
          expect(MEMORY_ICON_KEYS).toContain(icon);
        }
        expect(memoryDeck(d, seed)).toEqual(deck);
        layouts.add(deck.join());
      }
      // Different deals are different layouts.
      expect(layouts.size).toBe(DEALS_PER_LEVEL);
    }
  });
});

describe("flipping", () => {
  const deck: MemoryIconKey[] = ["sun", "moon", "sun", "moon"];

  it("reveals, matches and keeps a match face up", () => {
    let s = newMemoryState(4);
    const a = flipCard(s, deck, 0);
    expect(a.kind).toBe("revealed");
    s = a.state;
    const b = flipCard(s, deck, 2);
    expect(b).toMatchObject({ kind: "matched", done: false });
    s = b.state;
    expect(s).toEqual({ matched: [true, false, true, false], open: [], turns: 1 });
    expect(flipCard(s, deck, 0).kind).toBe("ignored"); // matched stays matched
  });

  it("holds a mismatch until it is settled, ignoring every tap meanwhile (never a third card)", () => {
    let s: MemoryState = flipCard(newMemoryState(4), deck, 0).state;
    const miss = flipCard(s, deck, 1);
    expect(miss.kind).toBe("mismatch");
    s = miss.state;
    expect(s.open).toEqual([0, 1]);
    for (const i of [0, 1, 2, 3]) {
      expect(canFlip(s, i)).toBe(false);
      expect(flipCard(s, deck, i)).toEqual({ kind: "ignored", state: s });
    }
    s = settleMismatch(s);
    expect(s).toEqual({ matched: [false, false, false, false], open: [], turns: 1 });
    expect(settleMismatch(s)).toBe(s);
    expect(MEMORY_MISMATCH_DELAY_MS).toBeGreaterThanOrEqual(500);
  });

  it("ignores the same card twice, cards that don't exist and a deck of the wrong size", () => {
    const s = flipCard(newMemoryState(4), deck, 3).state;
    expect(flipCard(s, deck, 3).kind).toBe("ignored");
    for (const bad of [-1, 4, 1.5, Number.NaN]) expect(flipCard(newMemoryState(4), deck, bad).kind).toBe("ignored");
    expect(flipCard(newMemoryState(6), deck, 0).kind).toBe("ignored");
  });
});

describe("replay", () => {
  it("accepts a perfect game and a game with mistakes, ending with every pair matched", () => {
    for (const d of GAME_DIFFICULTIES) {
      const seed = dealSeed("memory", puzzleIdFor(d, 5));
      const deck = memoryDeck(d, seed);
      const flips = perfectFlips(deck);
      expect(isCompletedMemoryGame(d, seed, flips)).toBe(true);
      const replay = replayMemory(deck, flips);
      expect(replay.ok && replay.state.turns).toBe(MEMORY_LEVELS[d].pairs);
      // A mismatch first (two different cards), then the perfect game.
      const other = deck.findIndex((icon) => icon !== deck[0]);
      expect(isCompletedMemoryGame(d, seed, [0, other, ...flips])).toBe(true);
    }
  });

  it("rejects incomplete games, illegal flips, flips after the end and overlong lists", () => {
    const seed = dealSeed("memory", "b01");
    const deck = memoryDeck("beginner", seed);
    const flips = perfectFlips(deck);
    expect(isCompletedMemoryGame("beginner", seed, flips.slice(0, -1))).toBe(false);
    expect(isCompletedMemoryGame("beginner", seed, flips.slice(0, -2))).toBe(false);
    expect(isCompletedMemoryGame("beginner", seed, [])).toBe(false);
    expect(isCompletedMemoryGame("beginner", seed, [...flips, flips[0]])).toBe(false);
    expect(replayMemory(deck, [0, 0])).toEqual({ ok: false, reason: "illegal_flip", at: 1 });
    expect(replayMemory(deck, [12])).toEqual({ ok: false, reason: "illegal_flip", at: 0 });
    expect(replayMemory(deck, [flips[0], flips[1], flips[0]])).toEqual({ ok: false, reason: "illegal_flip", at: 2 });
    expect(replayMemory(deck, Array(MEMORY_MAX_FLIPS + 1).fill(0))).toMatchObject({ ok: false });
    // A finished game of another deal is not this deal's.
    const otherSeed = dealSeed("memory", "b02");
    expect(isCompletedMemoryGame("beginner", otherSeed, flips)).toBe(false);
  });

  it("replays a long random game exactly as it was played live (fuzz)", () => {
    const pick = seededRandom(77);
    for (const d of GAME_DIFFICULTIES) {
      for (let n = 1; n <= 10; n++) {
        const deck = memoryDeck(d, dealSeed("memory", puzzleIdFor(d, n)));
        let live = newMemoryState(deck.length);
        const flips: number[] = [];
        for (let k = 0; k < 3000 && !live.matched.every(Boolean); k++) {
          live = settleMismatch(live); // the board's delay
          const index = Math.floor(pick() * deck.length);
          const out = flipCard(live, deck, index);
          if (out.kind === "ignored") continue; // never recorded
          flips.push(index);
          live = out.state;
        }
        const replay = replayMemory(deck, flips);
        expect(replay.ok).toBe(true);
        if (replay.ok) {
          expect(replay.state).toEqual(live);
          expect(replay.done).toBe(live.matched.every(Boolean));
        }
      }
    }
  });
});

describe("grid navigation", () => {
  it("maps cards to reading order and moves focus with arrows, Home and End", () => {
    expect(cardPosition(5, 4)).toEqual({ row: 1, col: 1 });
    expect(cardPosition(5, 3)).toEqual({ row: 1, col: 2 });
    expect(moveCardFocus(5, "ArrowRight", 12, 4)).toBe(6);
    expect(moveCardFocus(7, "ArrowRight", 12, 4)).toBe(7);
    expect(moveCardFocus(4, "ArrowLeft", 12, 4)).toBe(4);
    expect(moveCardFocus(5, "ArrowDown", 12, 4)).toBe(9);
    expect(moveCardFocus(9, "ArrowDown", 12, 4)).toBe(9);
    expect(moveCardFocus(1, "ArrowUp", 12, 4)).toBe(1);
    expect(moveCardFocus(6, "Home", 12, 4)).toBe(4);
    expect(moveCardFocus(6, "End", 12, 4)).toBe(7);
    expect(moveCardFocus(6, "Enter", 12, 4)).toBeNull();
  });
});
