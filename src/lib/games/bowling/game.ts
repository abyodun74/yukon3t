// A game of ten-pin bowling for 1-4 players (Games hub Phase 10), pure and client-safe: whose turn it is, which pins
// stand, and what each throw did, built on the physics (physics.ts) and the scoring (rules.ts).
// - Turn order: frame by frame; in each frame every player bowls their whole frame in order (player 1 first).
// - Every throw is released with a small SEEDED wobble (releaseWobble): nobody, the computer included, throws exactly
//   where they aimed, and the harder the throw the bigger the wobble (power against accuracy). The wobble is a
//   function of the game's seed, the player and that player's throw number, so it is the same in the browser and on
//   the server's replay.
// - The rack: ten pins for the first ball of a frame (and in the tenth after a strike or a spare); otherwise the pins
//   left standing.
// Tests: game.test.ts.

import { hashString, seededRandom } from "@/lib/games/seeded";
import { FULL_RACK, countPins, simulateRoll, type RollResult } from "@/lib/games/bowling/physics";
import { MAX_BALLS, isComplete, nextBall, scoreSheet } from "@/lib/games/bowling/rules";
import { ROLL_ANGLE_MAX, ROLL_ANGLE_MIN, ROLL_POWER_MAX, ROLL_POWER_MIN, ROLL_X_MAX, ROLL_X_MIN, type Roll } from "@/lib/games/bowling/roll";

export const MAX_PLAYERS = 4;

export type BowlingThrow = {
  player: number;
  /** What was aimed, and what was really released (aimed + wobble). */
  aimed: Roll;
  released: Roll;
  /** Pins standing before the throw, and the throw's result. */
  before: number;
  down: number;
  gutter: boolean;
};

export type BowlingGame = {
  players: number;
  seed: number;
  /** Pin counts per player. */
  counts: number[][];
  /** Every throw, in order. */
  throws: BowlingThrow[];
  /** Whose turn (null once every player is complete). */
  turn: number | null;
  /** Pins standing for the next ball. */
  standing: number;
};

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** The wobble's size for a power: wider for harder throws. */
export function wobbleRange(power: number): { angle: number; power: number; x: number } {
  return { angle: 8 + Math.floor(power / 6), power: 1 + Math.floor(power / 25), x: 8 };
}

/**
 * Where a throw's wobble numbers come from: `wobble(player, index)` gives the numbers for that player's `index`-th throw.
 * Solo and one-device games use the game's seed (releaseWobble); a match between two people passes the server's
 * secret-keyed source (match-random.ts, bowling/match.ts), so a browser can't know a release before it happens.
 */
export type WobbleSource = (player: number, index: number) => () => number;

/** The throw really released: the aimed one moved by the seeded wobble for this player's `index`-th throw. */
export function releaseWobble(aimed: Roll, seed: number, player: number, index: number): Roll {
  return releaseWith(aimed, seededRandom(hashString(`yukon3t.games.bowling.release:${seed >>> 0}:${player}:${index}`)));
}

/** The aimed throw moved by a wobble drawn from `random` (three numbers: position, angle, power). */
export function releaseWith(aimed: Roll, random: () => number): Roll {
  const range = wobbleRange(aimed.p);
  const pick = (r: number) => Math.floor(random() * (2 * r + 1)) - r;
  return {
    x: clamp(aimed.x + pick(range.x), ROLL_X_MIN, ROLL_X_MAX),
    a: clamp(aimed.a + pick(range.angle), ROLL_ANGLE_MIN, ROLL_ANGLE_MAX),
    p: clamp(aimed.p + pick(range.power), ROLL_POWER_MIN, ROLL_POWER_MAX),
    h: aimed.h,
  };
}

/** Whose turn it is: the first player (in order) with the fewest frames done, among those not complete. */
function turnOf(counts: readonly number[][]): number | null {
  let best: number | null = null;
  let bestFrames = Infinity;
  for (let p = 0; p < counts.length; p++) {
    const next = nextBall(counts[p]);
    if (!next) continue;
    if (next.frame < bestFrames) {
      best = p;
      bestFrames = next.frame;
    }
  }
  return best;
}

export function newBowlingGame(players: number, seed: number): BowlingGame {
  const n = clamp(Math.trunc(players), 1, MAX_PLAYERS);
  const counts = Array.from({ length: n }, () => [] as number[]);
  return { players: n, seed: seed >>> 0, counts, throws: [], turn: 0, standing: FULL_RACK };
}

/** The number of throws `player` has made so far (their wobble index). */
export function throwsBy(game: BowlingGame, player: number): number {
  return game.counts[player]?.length ?? 0;
}

/**
 * The current player's throw: released with the wobble, simulated against the standing pins, scored. Returns the new
 * game and the physics result (with frames when `record`), or null when the game is over. `wobble` left out = the
 * game's seed (releaseWobble), as every solo and one-device game.
 */
export function playThrow(
  game: BowlingGame,
  aimed: Roll,
  record = false,
  wobble?: WobbleSource,
): { game: BowlingGame; result: RollResult; thrown: BowlingThrow } | null {
  const player = game.turn;
  if (player === null) return null;
  const index = throwsBy(game, player);
  const released = wobble ? releaseWith(aimed, wobble(player, index)) : releaseWobble(aimed, game.seed, player, index);
  const result = simulateRoll(game.standing, released, record);
  const count = countPins(result.down);
  const counts = game.counts.map((c, p) => (p === player ? [...c, count] : c));
  if (counts[player].length > MAX_BALLS) return null;
  const thrown: BowlingThrow = { player, aimed, released, before: game.standing, down: result.down, gutter: result.gutter };
  const turn = turnOf(counts);
  let standing = FULL_RACK;
  if (turn === player) {
    const next = nextBall(counts[player]);
    standing = next && !next.freshRack ? result.standing : FULL_RACK;
  }
  return { game: { ...game, counts, throws: [...game.throws, thrown], turn, standing }, result, thrown };
}

export function isOver(game: BowlingGame): boolean {
  return game.turn === null && game.counts.every((c) => isComplete(c));
}

/** Each player's total so far (the known frames), in player order. */
export function totals(game: BowlingGame): number[] {
  return game.counts.map((c) => scoreSheet(c).total);
}

/** The players with the highest total once the game is over (more than one on a tie). */
export function leaders(game: BowlingGame): number[] {
  if (!isOver(game)) return [];
  const t = totals(game);
  const top = Math.max(...t);
  return t.flatMap((v, i) => (v === top ? [i] : []));
}
