// The computer bowler (Games hub Phase 10), pure, deterministic and client-safe. Its throw is a function of the level,
// the deal's seed, its throw number and the pins standing, so the board and the server's replay get the same throw.
// - Full rack: its strike line (start right of centre, curving left into the 1-3 pocket), the angle found by bisection
//   with ballXAt (the lane without pins, a fixed number of steps: no search by time).
// - Spare: a straight ball at the front standing pin, nudged towards the others.
// - Then its level's AIM NOISE (seeded): Beginner misses its line by a lot, Intermediate by some, Expert by little. On
//   top of that it is released with the same wobble as everyone's throw (game.ts), so even Expert isn't perfect.
// Strength is measured in bot.test.ts (average totals per level, and that a careful player beats each level).
// Changing a choice changes games already played: bump BOWLING_BOT_VERSION (saved games of another version are dropped).

import { hashString, seededRandom } from "@/lib/games/seeded";
import { LANE_LENGTH, PIN_SPOTS, ballXAt, FULL_RACK } from "@/lib/games/bowling/physics";
import { ROLL_ANGLE_MAX, ROLL_ANGLE_MIN, ROLL_X_MAX, ROLL_X_MIN, type Roll } from "@/lib/games/bowling/roll";
import type { GameDifficulty } from "@/lib/games/progress";

export const BOWLING_BOT_VERSION = 1;

/** The computer's aim noise per level: the most it misses its line by (angle units, power, mm). */
export const BOWLING_BOT_NOISE: Readonly<Record<GameDifficulty, { angle: number; power: number; x: number; hookSlip: boolean }>> = {
  beginner: { angle: 120, power: 15, x: 90, hookSlip: true },
  intermediate: { angle: 45, power: 8, x: 40, hookSlip: false },
  expert: { angle: 14, power: 3, x: 12, hookSlip: false },
};

/** The strike line every level aims along (before its noise). */
export const STRIKE_LINE = { x: 150, p: 72, h: -2, target: 80 } as const;
const SPARE_POWER = 75;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** The integer angle (bisection over the whole range) that brings a throw from `x` to `target` at the head pin. */
export function angleFor(x: number, p: number, h: number, target: number): number {
  let lo = ROLL_ANGLE_MIN;
  let hi = ROLL_ANGLE_MAX;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (ballXAt({ x, a: mid, p, h }, LANE_LENGTH) < target) lo = mid;
    else hi = mid;
  }
  const dl = Math.abs(ballXAt({ x, a: lo, p, h }, LANE_LENGTH) - target);
  const dh = Math.abs(ballXAt({ x, a: hi, p, h }, LANE_LENGTH) - target);
  return dl <= dh ? lo : hi;
}

/** Where the computer aims a spare ball: the front standing pin, nudged towards the rest. */
export function spareTarget(standing: number): number {
  let front = -1;
  let sumX = 0;
  let n = 0;
  for (let i = 0; i < 10; i++) {
    if (!(standing & (1 << i))) continue;
    n++;
    sumX += PIN_SPOTS[i].x;
    if (front < 0 || PIN_SPOTS[i].y < PIN_SPOTS[front].y || (PIN_SPOTS[i].y === PIN_SPOTS[front].y && Math.abs(PIN_SPOTS[i].x) < Math.abs(PIN_SPOTS[front].x))) front = i;
  }
  if (front < 0) return 0;
  const fx = PIN_SPOTS[front].x;
  return fx + clamp(sumX / n - fx, -80, 80);
}

/** The computer's aimed throw (before the release wobble). */
export function botRoll(level: GameDifficulty, seed: number, index: number, standing: number): Roll {
  const noise = BOWLING_BOT_NOISE[level];
  const random = seededRandom(hashString(`yukon3t.games.bowling.ai:${seed >>> 0}:${index}`));
  const pick = (r: number) => Math.floor(random() * (2 * r + 1)) - r;
  let base: Roll;
  if (standing === FULL_RACK) {
    base = { x: STRIKE_LINE.x, p: STRIKE_LINE.p, h: STRIKE_LINE.h, a: angleFor(STRIKE_LINE.x, STRIKE_LINE.p, STRIKE_LINE.h, STRIKE_LINE.target) };
  } else {
    const target = spareTarget(standing);
    const x = clamp(Math.round(-target / 3), ROLL_X_MIN, ROLL_X_MAX);
    base = { x, p: SPARE_POWER, h: 0, a: angleFor(x, SPARE_POWER, 0, target) };
  }
  const hookShift = noise.hookSlip ? pick(1) : 0;
  return {
    x: clamp(base.x + pick(noise.x), ROLL_X_MIN, ROLL_X_MAX),
    a: clamp(base.a + pick(noise.angle), ROLL_ANGLE_MIN, ROLL_ANGLE_MAX),
    p: clamp(base.p + pick(noise.power), 1, 100),
    h: clamp(base.h + hookShift, -3, 3),
  };
}
