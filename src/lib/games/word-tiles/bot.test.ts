import { describe, expect, it } from "vitest";
import { WT_BOT_BUDGET, chooseBotMove, leaveValue, type WordTilesBotLevel } from "@/lib/games/word-tiles/bot";
import { wordTilesDictionary } from "@/lib/games/word-tiles/dictionary-server";
import { ENGLISH_TILES } from "@/lib/games/word-tiles/language";
import { playWordTilesMove, seededWordTilesRandom, type WordTilesState } from "@/lib/games/word-tiles/rules";
import { WORD_TILES_EN, newSoloGame } from "@/lib/games/word-tiles/solo";

// The Word Tiles computer: deterministic (same position, seed and turn = same move, on any machine: no clock, a fixed
// effort budget), always legal, and stronger level by level in seeded batches.

const dict = wordTilesDictionary();

/** A whole game between two levels from one seed; the side to move uses its own level (seeds differ per side). */
function playOut(first: WordTilesBotLevel, second: WordTilesBotLevel, seed: number): WordTilesState {
  let state = newSoloGame(seed);
  const random = seededWordTilesRandom(seed);
  while (!state.over) {
    const level = state.toMove === 0 ? first : second;
    const move = chooseBotMove(WORD_TILES_EN, state, dict, level, seed * 2 + state.toMove);
    const out = playWordTilesMove(WORD_TILES_EN, state, move, dict, random);
    if (!out.ok) throw new Error(`illegal computer move: ${out.error}`);
    state = out.state;
  }
  return state;
}

describe("the Word Tiles computer", () => {
  it("answers the same for the same position, seed and turn", () => {
    let state = newSoloGame(11);
    const random = seededWordTilesRandom(11);
    for (let i = 0; i < 6; i++) {
      for (const level of ["beginner", "intermediate", "expert"] as const) {
        expect(chooseBotMove(WORD_TILES_EN, state, dict, level, 5)).toEqual(chooseBotMove(WORD_TILES_EN, state, dict, level, 5));
      }
      const out = playWordTilesMove(WORD_TILES_EN, state, chooseBotMove(WORD_TILES_EN, state, dict, "expert", 5), dict, random);
      if (!out.ok) throw new Error(out.error);
      state = out.state;
    }
  });

  it("budgets its effort by level and never reads a clock", async () => {
    expect(WT_BOT_BUDGET.beginner).toBeLessThan(WT_BOT_BUDGET.intermediate);
    expect(WT_BOT_BUDGET.intermediate).toBeLessThan(WT_BOT_BUDGET.expert);
    const { readFileSync } = await import("node:fs");
    for (const file of ["bot.ts", "movegen.ts", "rules.ts", "solo.ts"]) {
      expect(readFileSync(`src/lib/games/word-tiles/${file}`, "utf8"), file).not.toMatch(/Date\.now|performance\.now|Math\.random/);
    }
  });

  it("values a blank and balance on its rack, and dislikes duplicates and tiles left at the end", () => {
    expect(leaveValue(ENGLISH_TILES, "?", 50)).toBeGreaterThan(leaveValue(ENGLISH_TILES, "E", 50));
    expect(leaveValue(ENGLISH_TILES, "ERS", 50)).toBeGreaterThan(leaveValue(ENGLISH_TILES, "UUV", 50));
    expect(leaveValue(ENGLISH_TILES, "QZ", 0)).toBeLessThan(leaveValue(ENGLISH_TILES, "", 0));
  });

  it("gets stronger level by level over seeded games", () => {
    const tally = (a: WordTilesBotLevel, b: WordTilesBotLevel, games: number) => {
      let aWins = 0;
      let bWins = 0;
      for (let g = 0; g < games; g++) {
        // Each pairing plays both sides of each seed, so moving first is no advantage overall.
        const one = playOut(a, b, 500 + g);
        const two = playOut(b, a, 500 + g);
        if (one.winner === 0) aWins++;
        else if (one.winner === 1) bWins++;
        if (two.winner === 1) aWins++;
        else if (two.winner === 0) bWins++;
      }
      return { aWins, bWins };
    };
    const ib = tally("intermediate", "beginner", 4);
    expect(ib.aWins).toBeGreaterThan(ib.bWins);
    const ei = tally("expert", "intermediate", 4);
    expect(ei.aWins).toBeGreaterThan(ei.bWins);
    const eb = tally("expert", "beginner", 2);
    expect(eb.aWins).toBeGreaterThan(eb.bWins);
  }, 120_000);
});
