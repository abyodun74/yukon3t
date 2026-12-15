import { describe, expect, it } from "vitest";
import { dealSeed } from "@/lib/games/deals";
import { GAME_DIFFICULTIES, puzzleIdFor, type GameDifficulty } from "@/lib/games/progress";
import { seededRandom } from "@/lib/games/seeded";
import { FULL_RACK } from "@/lib/games/bowling/physics";
import { formatRolls, type Roll } from "@/lib/games/bowling/roll";
import { playThrow, throwsBy, totals, type BowlingGame } from "@/lib/games/bowling/game";
import { BOWLING_BOT_NOISE, STRIKE_LINE, angleFor, botRoll, spareTarget } from "@/lib/games/bowling/bot";
import {
  BOWLING_SOLO_MAX_ROLLS,
  computerAim,
  isClearedBowlingGame,
  newBowlingSolo,
  playerRolls,
  replayBowlingSolo,
  soloOutcome,
} from "@/lib/games/bowling/solo";

// Solo Bowling against the computer (Games hub Phase 10): the server's replay of the person's throws equals the live
// game (the computer's throws are worked out again, the same every time), a clear is a finished game with a higher total
// than the computer's (a tie clears nothing), malformed or extra throws are refused, the replay's CPU is bounded, and
// the levels are measured: the computer gets steadier from Beginner to Expert, and a careful player (the computer's own
// strike / spare line, released with the same wobble as everyone's) takes most Beginner games and a real share of
// Expert ones. Measured when tuned (60 games each): the computer averaged about 126 / 154 / 196; the careful player
// cleared about 0.97 / 0.90 / 0.55.

/** A careful player's aimed throw: the strike line on a full rack, the computer's spare aim otherwise. */
function careful(standing: number): Roll {
  if (standing === FULL_RACK) return { x: STRIKE_LINE.x, p: STRIKE_LINE.p, h: STRIKE_LINE.h, a: angleFor(STRIKE_LINE.x, STRIKE_LINE.p, STRIKE_LINE.h, STRIKE_LINE.target) };
  const t = spareTarget(standing);
  const x = Math.round(-t / 3);
  return { x, p: 75, h: 0, a: angleFor(x, 75, 0, t) };
}

function playLive(level: GameDifficulty, seed: number, aim: (g: BowlingGame) => Roll): BowlingGame {
  let g = newBowlingSolo(seed);
  while (g.turn !== null) g = playThrow(g, g.turn === 1 ? computerAim(g, level)! : aim(g))!.game;
  return g;
}

describe("solo Bowling", () => {
  it("replays exactly as it was played live, and the server's check agrees with the outcome", { timeout: 60_000 }, () => {
    const rng = seededRandom(5);
    for (const level of GAME_DIFFICULTIES) {
      for (let n = 1; n <= 6; n++) {
        const seed = dealSeed("bowling", puzzleIdFor(level, n));
        const live = playLive(level, seed, (g) => (n % 2 ? careful(g.standing) : { x: Math.floor(rng() * 200) - 100, a: Math.floor(rng() * 200) - 100, p: 40 + Math.floor(rng() * 60), h: 0 }));
        const rolls = playerRolls(live);
        expect(rolls.length).toBeLessThanOrEqual(BOWLING_SOLO_MAX_ROLLS);
        expect(replayBowlingSolo(level, seed, rolls)).toEqual(live);
        expect(isClearedBowlingGame(level, seed, formatRolls(rolls))).toBe(soloOutcome(live) === "cleared");
        const [you, computer] = totals(live);
        expect(soloOutcome(live)).toBe(you > computer ? "cleared" : you < computer ? "computer" : "tie");
      }
    }
  });

  it("refuses an empty, unfinished, malformed or over-long list, and throws after the end", { timeout: 60_000 }, () => {
    const level: GameDifficulty = "beginner";
    const seed = dealSeed("bowling", "b01");
    const live = playLive(level, seed, (g) => careful(g.standing));
    const rolls = playerRolls(live);
    const text = formatRolls(rolls);
    expect(isClearedBowlingGame(level, seed, "")).toBe(false);
    expect(isClearedBowlingGame(level, seed, formatRolls(rolls.slice(0, -1)))).toBe(false);
    expect(replayBowlingSolo(level, seed, rolls.slice(0, 3))!.turn).not.toBeNull();
    expect(replayBowlingSolo(level, seed, [...rolls, rolls[0]])).toBeNull();
    expect(isClearedBowlingGame(level, seed, `${text} ${formatRolls([rolls[0]])}`)).toBe(false);
    expect(isClearedBowlingGame(level, seed, text.replace("p", "q"))).toBe(false);
    expect(replayBowlingSolo(level, seed, new Array(BOWLING_SOLO_MAX_ROLLS + 1).fill(rolls[0]))).toBeNull();
    // Another deal's throws are a different game.
    const other = dealSeed("bowling", "b02");
    expect(replayBowlingSolo(level, other, rolls)).not.toEqual(live);
  });

  it("only the computer throws on its turn, the same throw every time", () => {
    const g = newBowlingSolo(77);
    expect(computerAim(g, "expert")).toBeNull();
    expect(botRoll("expert", 77, 0, FULL_RACK)).toEqual(botRoll("expert", 77, 0, FULL_RACK));
    expect(throwsBy(g, 1)).toBe(0);
    expect(BOWLING_BOT_NOISE.beginner.angle).toBeGreaterThan(BOWLING_BOT_NOISE.intermediate.angle);
    expect(BOWLING_BOT_NOISE.intermediate.angle).toBeGreaterThan(BOWLING_BOT_NOISE.expert.angle);
  });

  it("bounds the server's CPU: a full replay takes well under a second (5 s allowed under a loaded test run)", { timeout: 60_000 }, () => {
    const seed = dealSeed("bowling", "e01");
    const rolls = playerRolls(playLive("expert", seed, (g) => careful(g.standing)));
    const t0 = performance.now();
    replayBowlingSolo("expert", seed, rolls);
    expect(performance.now() - t0).toBeLessThan(5000);
  });

  it("measures the levels: the computer gets steadier, and a careful player clears most Beginner and a real share of Expert games", { timeout: 120_000 }, () => {
    const N = 24;
    const avg: Record<GameDifficulty, number> = { beginner: 0, intermediate: 0, expert: 0 };
    const rate: Record<GameDifficulty, number> = { beginner: 0, intermediate: 0, expert: 0 };
    for (const level of GAME_DIFFICULTIES) {
      let sum = 0;
      let cleared = 0;
      for (let n = 1; n <= N; n++) {
        const g = playLive(level, dealSeed("bowling", puzzleIdFor(level, n)), (x) => careful(x.standing));
        sum += totals(g)[1];
        if (soloOutcome(g) === "cleared") cleared++;
      }
      avg[level] = sum / N;
      rate[level] = cleared / N;
    }
    expect(avg.beginner).toBeLessThan(avg.intermediate);
    expect(avg.intermediate).toBeLessThan(avg.expert);
    expect(rate.beginner).toBeGreaterThanOrEqual(0.75);
    expect(rate.intermediate).toBeGreaterThanOrEqual(0.6);
    expect(rate.expert).toBeGreaterThanOrEqual(0.25);
    expect(rate.expert).toBeLessThan(rate.beginner);
  });
});
