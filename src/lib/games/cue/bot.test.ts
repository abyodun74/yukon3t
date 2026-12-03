import { describe, expect, it } from "vitest";
import { CUE_BOT_AIM_ERROR, CUE_BOT_SIMS, chooseCueBotShot, type CueBotLevel } from "@/lib/games/cue/bot";
import { newCueGame, playCueShot, type CueState } from "@/lib/games/cue/rules";
import type { CueGameKey } from "@/lib/games/cue/table";
import { formatShot } from "@/lib/games/cue/shot";

// The cue computer (Games hub Phase 5): deterministic (a function of level, state, seed and shot number; the server
// replays it), always a shot the rules accept, bounded effort, and stronger levels take more games in seeded batches.

const BREAK = { pool: { x: 400, y: 635 }, snooker: { x: 600, y: 860 } } as const;

/** Two computers play each other: side 0 at `a`, side 1 at `b`; side 0 breaks with a fixed full-strength break. */
function duel(game: CueGameKey, a: CueBotLevel, b: CueBotLevel, seed: number): CueState {
  let s = playCueShot(newCueGame(game, seed), { angle: 0, power: 100, side: 0, follow: 0, place: BREAK[game] })!.state;
  for (let n = 1; !s.over && n < 400; n++) {
    const shot = chooseCueBotShot(s, s.toMove === 0 ? a : b, seed, n);
    const out = playCueShot(s, shot);
    expect(out, `${game} ${formatShot(shot)}`).not.toBeNull();
    s = out!.state;
  }
  return s;
}

describe("the cue computer", () => {
  it("answers the same shot for the same level, state, seed and shot number, and differs across seeds", () => {
    for (const game of ["pool", "snooker"] as const) {
      const s = playCueShot(newCueGame(game, 5), { angle: 0, power: 100, side: 0, follow: 0, place: BREAK[game] })!.state;
      for (const level of ["beginner", "intermediate", "expert"] as const) {
        expect(chooseCueBotShot(s, level, 77, 3)).toEqual(chooseCueBotShot(s, level, 77, 3));
      }
      const many = new Set([1, 2, 3, 4, 5, 6].map((seed) => formatShot(chooseCueBotShot(s, "beginner", seed, 3))));
      expect(many.size).toBeGreaterThan(1);
    }
  });

  it("has bounded effort and error that shrink with the level", () => {
    expect(CUE_BOT_SIMS.beginner).toBe(0);
    expect(CUE_BOT_SIMS.intermediate).toBeLessThan(CUE_BOT_SIMS.expert);
    expect(CUE_BOT_AIM_ERROR.beginner).toBeGreaterThan(CUE_BOT_AIM_ERROR.intermediate);
    expect(CUE_BOT_AIM_ERROR.intermediate).toBeGreaterThan(CUE_BOT_AIM_ERROR.expert);
  });

  it.each(["pool", "snooker"] as const)("in %s, takes more games the stronger it is (seeded batches, both sides breaking)", (game) => {
    const pairs: [CueBotLevel, CueBotLevel, number][] = [
      ["intermediate", "beginner", 6],
      ["expert", "intermediate", 6],
      ["expert", "beginner", 4],
    ];
    for (const [strong, weak, games] of pairs) {
      let strongTook = 0;
      let weakTook = 0;
      for (let g = 0; g < games; g++) {
        const first = duel(game, strong, weak, g);
        const second = duel(game, weak, strong, g + 1000);
        if (first.winner === 0) strongTook++;
        else if (first.winner === 1) weakTook++;
        if (second.winner === 1) strongTook++;
        else if (second.winner === 0) weakTook++;
      }
      expect(strongTook, `${game} ${strong} v ${weak}`).toBeGreaterThan(weakTook);
    }
  }, 120_000);
});
