// One penalty kick, resolved (Penalty Shootout, Games hub Phase 7), pure and client-safe. The server replays a solo
// shootout to check a clear, so a kick must come out exactly the same in every browser and on the server. Following
// the cue games' det-math rule (src/lib/games/cue/det-math.ts: no engine-dependent maths), there is no trigonometry
// here at all: every input is a small INTEGER (an aim cell, a power step, a curl step, a keeper zone), every distance
// is an integer in centimetres, every comparison is on integer squares, and the only randomness is mulberry32
// (src/lib/games/seeded.ts) seeded from the deal and the kick number. No Math.random, no clock.
//
// The goal mouth, seen from the penalty spot (x grows to the kicker's RIGHT, y grows UP from the grass), centimetres:
// posts at x = -366 and +366 (a 7.32 m goal), crossbar at y = 244 (2.44 m), ball radius 11.
// - A kick: an aim cell (AIM_COLS x AIM_ROWS over the mouth), a power 1..9 and a curl -3..3 (bend to the left/right).
// - Execution: the ball ends at the cell's centre, moved by curl x CURL_SHIFT_CM, plus a seeded error in x and y of up to
//   kickSpreadCm (triangular, so small errors are likelier). The spread grows with the square of the power: hard shots
//   are harder to save but likelier to miss (over, wide, or off the woodwork); curl adds a little spread.
// - The keeper: one of six zones (left / centre / right x low / high, from the kicker's view), chosen without any clock.
//   A ball on target is saved when it ends within keeperReachCm of that zone's centre (reach shrinks with power and curl,
//   plus a seeded fingertip of +-REACH_FUDGE_CM); otherwise it's a goal.
// Rendering only animates the result: nothing on screen can change it. Tests: resolver.test.ts.

import { hashString, seededRandom } from "@/lib/games/seeded";

export const GOAL_HALF_WIDTH_CM = 366;
export const GOAL_HEIGHT_CM = 244;
export const BALL_RADIUS_CM = 11;
/** Penalty spot to goal line, centimetres (11 m). Display only. */
export const PENALTY_DISTANCE_CM = 1100;

export const AIM_COLS = 7;
export const AIM_ROWS = 3;
/** Centre of each aim column (left to right) and row (bottom to top), cm. */
export const AIM_X_CM: readonly number[] = [-300, -200, -100, 0, 100, 200, 300];
export const AIM_Y_CM: readonly number[] = [35, 120, 205];

export const POWER_MIN = 1;
export const POWER_MAX = 9;
export const CURL_MAX = 3;
/** Sideways bend per curl step, cm. */
export const CURL_SHIFT_CM = 16;

export const KEEPER_COLS = 3;
export const KEEPER_ROWS = 2;
/** Centre of each keeper zone column (left, centre, right) and row (low, high), cm. */
export const KEEPER_ZONE_X_CM: readonly number[] = [-210, 0, 210];
export const KEEPER_ZONE_Y_CM: readonly number[] = [45, 165];
export const REACH_BASE_CM = 172;
export const REACH_PER_POWER_CM = 8;
export const REACH_PER_CURL_CM = 8;
export const REACH_FUDGE_CM = 10;
export const SPREAD_BASE_CM = 14;
export const SPREAD_PER_POWER_SQ_CM = 2;
export const SPREAD_PER_CURL_CM = 10;

export type Kick = { col: number; row: number; power: number; curl: number };
export type Dive = { col: number; row: number };

export type KickOutcome = "goal" | "saved" | "post" | "bar" | "wide" | "over";

/** Where the ball ended, in words the board can say ("top left", "bottom centre"...). */
export type Spot = { v: "bottom" | "middle" | "top"; h: "left" | "centre" | "right" };

export type KickResult = {
  outcome: KickOutcome;
  /** Where the ball crossed the goal line (or would have), cm. */
  x: number;
  y: number;
  dive: Dive;
  spot: Spot;
};

const isInt = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

export function isKick(k: unknown): k is Kick {
  if (!k || typeof k !== "object") return false;
  const v = k as Record<string, unknown>;
  return isInt(v.col, 0, AIM_COLS - 1) && isInt(v.row, 0, AIM_ROWS - 1) && isInt(v.power, POWER_MIN, POWER_MAX) && isInt(v.curl, -CURL_MAX, CURL_MAX);
}

export function isDive(d: unknown): d is Dive {
  if (!d || typeof d !== "object") return false;
  const v = d as Record<string, unknown>;
  return isInt(v.col, 0, KEEPER_COLS - 1) && isInt(v.row, 0, KEEPER_ROWS - 1);
}

/** The most a kick's execution can be off, cm (each axis). */
export function kickSpreadCm(power: number, curl: number): number {
  return SPREAD_BASE_CM + SPREAD_PER_POWER_SQ_CM * power * power + SPREAD_PER_CURL_CM * Math.abs(curl);
}

/** How far from its zone's centre a dive reaches for this kick, before the fingertip, cm. */
export function keeperReachCm(power: number, curl: number): number {
  return REACH_BASE_CM - REACH_PER_POWER_CM * power - REACH_PER_CURL_CM * Math.abs(curl);
}

/** The stream of numbers for kick number `kickNo` of a deal (independent of every other kick). */
export function kickRandom(seed: number, kickNo: number): () => number {
  return seededRandom(hashString(`yukon3t.games.soccer.kick:${seed >>> 0}:${kickNo}`));
}

/** An integer in [0, n): exact in every engine (a 32-bit fraction times a small integer, floored). */
export function randInt(random: () => number, n: number): number {
  return Math.floor(random() * n);
}

/** A triangular integer in [-s, s]. */
function wobble(random: () => number, s: number): number {
  return randInt(random, s + 1) - randInt(random, s + 1);
}

export function spotOf(x: number, y: number): Spot {
  const h = x < -122 ? "left" : x > 122 ? "right" : "centre";
  const v = y < 81 ? "bottom" : y > 162 ? "top" : "middle";
  return { v, h };
}

/** The keeper zone an aim cell falls in (what a keeper "reads" from where kicks go). */
export function zoneOfCell(col: number, row: number): Dive {
  return { col: col <= 2 ? 0 : col === 3 ? 1 : 2, row: row === 0 ? 0 : 1 };
}

/**
 * Resolves kick number `kickNo` (0-based over the whole shootout, both sides) of the deal with seed `seed`. Throws on
 * an input that isn't a Kick / Dive (callers validate first).
 */
export function resolveKick(seed: number, kickNo: number, kick: Kick, dive: Dive): KickResult {
  if (!isKick(kick) || !isDive(dive) || !Number.isInteger(kickNo) || kickNo < 0) throw new Error("bad kick");
  const random = kickRandom(seed, kickNo);
  const spread = kickSpreadCm(kick.power, kick.curl);
  const x = AIM_X_CM[kick.col] + kick.curl * CURL_SHIFT_CM + wobble(random, spread);
  const y = Math.max(BALL_RADIUS_CM, AIM_Y_CM[kick.row] + wobble(random, spread));
  const fudge = wobble(random, REACH_FUDGE_CM);
  const spot = spotOf(x, y);
  const ax = Math.abs(x);
  const result = (outcome: KickOutcome): KickResult => ({ outcome, x, y, dive: { col: dive.col, row: dive.row }, spot });
  if (y >= GOAL_HEIGHT_CM + BALL_RADIUS_CM) return result("over");
  if (ax >= GOAL_HALF_WIDTH_CM + BALL_RADIUS_CM) return result("wide");
  if (ax > GOAL_HALF_WIDTH_CM - BALL_RADIUS_CM) return result("post");
  if (y > GOAL_HEIGHT_CM - BALL_RADIUS_CM) return result("bar");
  const reach = Math.max(0, keeperReachCm(kick.power, kick.curl) + fudge);
  const dx = x - KEEPER_ZONE_X_CM[dive.col];
  const dy = y - KEEPER_ZONE_Y_CM[dive.row];
  return result(dx * dx + dy * dy <= reach * reach ? "saved" : "goal");
}
