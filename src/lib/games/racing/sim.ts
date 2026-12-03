// The Ghost Racing car simulation (Games hub Phase 8), pure and client-safe. TIME IS TICKS: a run is a sequence of
// TICKS_PER_SECOND (60) fixed steps counted by an integer, never a clock, and each step takes one quantised input
// (steer -3..3, and one pedal: coast, accelerate or brake: inputs.ts). Every quantity is an integer after every step
// (positions in UNITS_PER_M units per metre, speed in units per tick, heading in HEADING_UNITS per turn: fixed.ts), so the
// same inputs give exactly the same run in every browser and on the server, whatever the frame rate (the board advances
// this simulation by whole ticks from an accumulator: runner.ts). A ghost is nothing but a recorded input stream
// replayed through this same function.
//
// The car (an arcade model, deliberately simple):
// - Accelerating approaches the surface's top speed (TOP_SPEED on the road, GRASS_TOP_SPEED off it); coasting loses a
//   little; braking loses BRAKE per tick; on the grass beyond the kerb the car is also slowed hard towards GRASS_TOP_SPEED.
// - Steering turns the car at a rate that grows with speed up to a grip limit (GRIP on the road, half on the grass): at
//   speed the car simply can't turn tighter than its grip allows, so a bend taken too fast runs wide (no sliding model).
// - The barrier: the car's centre can't go further from the centre line than the barrier minus half its width. Touching it
//   puts the car back inside, costs speed by the angle of the hit, and turns the car back along the track.
// - Laps: checkpoints must be passed in order (tracks.ts: CHECKPOINTS_PER_LAP per lap, the finish line last); a lap
//   counts only when the finish line is crossed forwards after every checkpoint of that lap. The car's track position is
//   only ever searched near where it was (a few segments either way), so it can't jump to another part of the track, and
//   the barriers keep every part of a track apart (tracks.test.ts), so there is no shortcut.
// Tests: sim.test.ts.

import { HEADING_UNITS, TRIG_ONE, headingDelta, icos, isin, mps, wrapHeading } from "@/lib/games/racing/fixed";
import { CHECKPOINTS_PER_LAP, type Track } from "@/lib/games/racing/tracks";

/** Longest run, in ticks (5 minutes): a run still going is over, unfinished (it can't clear or be shared). */
export const RACING_MAX_TICKS = 5 * 60 * 60;

export const TOP_SPEED = mps(46);
export const GRASS_TOP_SPEED = mps(15);
/** Accelerating: speed moves this fraction (/2048) of the way to the top speed every tick (at least 1 unit). */
const ACCEL_NUM = 11;
/** Coasting: loses v * COAST_NUM / 2048 + COAST_FLAT every tick. */
const COAST_NUM = 3;
const COAST_FLAT = 6;
/** Braking: units per tick lost (~22 m/s^2). */
export const BRAKE = 400;
/** On the grass above its top speed: loses (v - grass top) * GRASS_DRAG / 1024 every tick. */
const GRASS_DRAG = 40;
/** Turning: at low speed the turn rate is v * LOW_TURN / 65536 heading units a tick (about a 7 m circle at full lock); at
 *  speed it is capped by grip, GRIP / v (about 22 m/s^2 sideways on the road, half that on the grass). */
const LOW_TURN = 1490;
const GRIP = 4177000;
/** Steering scrubs a little speed: v * |steer| / SCRUB_DIV a tick. */
const SCRUB_DIV = 16384;
/** Half the car's width (units): the barrier stops its centre this far inside. */
const CAR_HALF = 65536;
/** The track position is searched this many segments behind and ahead of the last one. */
const SEARCH_BACK = 2;
const SEARCH_AHEAD = 3;

export const STEER_MAX = 3;
export type Pedal = 0 | 1 | 2; // coast, accelerate, brake
export const PEDAL_COAST = 0 as const;
export const PEDAL_GAS = 1 as const;
export const PEDAL_BRAKE = 2 as const;

export type CarState = {
  x: number;
  y: number;
  /** Heading, integer in [0, HEADING_UNITS). */
  h: number;
  /** Speed, units per tick, >= 0. */
  v: number;
  /** The segment the car is on (nearest centre-line segment found near the last one). */
  seg: number;
  /** Signed distance from the centre line (units, + = right of the direction of travel). */
  lat: number;
  /** Laps completed. */
  laps: number;
  /** Index in track.checkpoints of the checkpoint due next (0 = the finish line). */
  nextCp: number;
  /** Ticks run so far. */
  tick: number;
  /** The tick on which the last lap was completed (the run's finish), or null. */
  finishTick: number | null;
  onGrass: boolean;
  /** Ticks spent touching the barrier (for the board's sound/announcements only; nothing decides on it). */
  barrierTicks: number;
};

/** The car on the grid: on segment 1, just past the finish line, still, pointing along the track. */
export function startState(track: Track): CarState {
  return {
    x: track.px[1],
    y: track.py[1],
    h: track.heading[1],
    v: 0,
    seg: 1,
    lat: 0,
    laps: 0,
    nextCp: 1 % CHECKPOINTS_PER_LAP,
    tick: 0,
    finishTick: null,
    onGrass: false,
    barrierTicks: 0,
  };
}

export function cloneState(s: CarState): CarState {
  return { ...s };
}

/** Where on the track (x, y) is, searching near segment `near`: the segment and signed lateral distance. */
export function locate(track: Track, x: number, y: number, near: number): { seg: number; lat: number } {
  const n = track.n;
  let bestSeg = near;
  let bestDist = Infinity;
  let bestLat = 0;
  for (let k = -SEARCH_BACK; k <= SEARCH_AHEAD; k++) {
    const i = (near + k + n) % n;
    const ax = track.px[i];
    const ay = track.py[i];
    const dx = track.dx[i];
    const dy = track.dy[i];
    const len = track.len[i];
    const rx = x - ax;
    const ry = y - ay;
    const along = Math.trunc((rx * dx + ry * dy) / len);
    const lat = Math.trunc((dx * ry - dy * rx) / len);
    let dist: number;
    if (along < 0) dist = Math.trunc(Math.sqrt(rx * rx + ry * ry));
    else if (along > len) {
      const bx = x - track.px[(i + 1) % n];
      const by = y - track.py[(i + 1) % n];
      dist = Math.trunc(Math.sqrt(bx * bx + by * by));
    } else dist = Math.abs(lat);
    if (dist < bestDist) {
      bestDist = dist;
      bestSeg = i;
      bestLat = lat;
    }
  }
  return { seg: bestSeg, lat: bestLat };
}

/** Turn rate (heading units a tick) at full lock for speed v. */
export function maxTurn(v: number, onGrass: boolean): number {
  if (v <= 0) return 0;
  const low = Math.trunc((v * LOW_TURN) / 65536);
  const grip = Math.trunc((onGrass ? GRIP / 2 : GRIP) / v);
  return low < grip ? low : grip;
}

/** Forward segments from a to b on a loop of n, in (-n/2, n/2]. */
function segDelta(a: number, b: number, n: number): number {
  let d = (b - a) % n;
  if (d < 0) d += n;
  if (d > n / 2) d -= n;
  return d;
}

/** One tick: the car `s` (changed in place) with this tick's steer (-3..3) and pedal. Does nothing once finished. */
export function stepCar(track: Track, s: CarState, steer: number, pedal: Pedal): void {
  if (s.finishTick !== null) return;
  // Speed.
  const top = s.onGrass ? GRASS_TOP_SPEED : TOP_SPEED;
  let v = s.v;
  if (s.onGrass && v > GRASS_TOP_SPEED) v -= Math.trunc(((v - GRASS_TOP_SPEED) * GRASS_DRAG) / 1024);
  if (pedal === PEDAL_GAS) {
    if (v < top) v += Math.max(1, Math.trunc(((top - v) * ACCEL_NUM) / 2048));
  } else if (pedal === PEDAL_BRAKE) v -= BRAKE;
  else v -= Math.trunc((v * COAST_NUM) / 2048) + COAST_FLAT;
  const lock = steer < 0 ? -steer : steer;
  v -= Math.trunc((v * lock) / SCRUB_DIV);
  if (v < 0) v = 0;
  if (v > TOP_SPEED) v = TOP_SPEED;

  // Heading: a fraction of full lock, the same both ways.
  const turn = Math.trunc((maxTurn(v, s.onGrass) * lock) / STEER_MAX);
  let h = wrapHeading(s.h + (steer < 0 ? -turn : turn));

  // Move.
  let x = s.x + Math.trunc((v * icos(h)) / TRIG_ONE);
  let y = s.y + Math.trunc((v * isin(h)) / TRIG_ONE);

  // Where it is now; the barrier.
  const before = s.seg;
  const found = locate(track, x, y, before);
  const seg = found.seg;
  let lat = found.lat;
  const limit = track.barrier - CAR_HALF;
  if (lat > limit || lat < -limit) {
    const side = lat > 0 ? 1 : -1;
    const push = lat - side * limit;
    const len = track.len[seg];
    x -= Math.trunc((push * -track.dy[seg]) / len);
    y -= Math.trunc((push * track.dx[seg]) / len);
    lat = side * limit;
    const along = track.heading[seg];
    const off = headingDelta(along, h);
    const hit = off < 0 ? -off : off;
    v -= Math.trunc((v * (hit < HEADING_UNITS / 4 ? hit : HEADING_UNITS / 4)) / (HEADING_UNITS / 2)) + Math.trunc(v / 64);
    if (v < 0) v = 0;
    // Pointing outwards (towards this side's barrier): turned back to run along the track, a little inwards.
    if ((off > 0 && side > 0) || (off < 0 && side < 0)) h = wrapHeading(along - Math.trunc(off / 4));
    s.barrierTicks += 1;
  }
  const onGrass = lat > track.kerbOuter || lat < -track.kerbOuter;

  // Checkpoints and laps (forwards only, in order).
  const n = track.n;
  const delta = segDelta(before, seg, n);
  if (delta > 0) {
    for (let k = 1; k <= delta; k++) {
      const passed = (before + k) % n;
      const due = track.checkpoints[s.nextCp];
      if (passed !== due) continue;
      if (s.nextCp === 0) {
        s.laps += 1;
        if (s.laps >= track.laps) {
          s.finishTick = s.tick + 1;
          break;
        }
        s.nextCp = 1 % CHECKPOINTS_PER_LAP;
      } else {
        s.nextCp = (s.nextCp + 1) % CHECKPOINTS_PER_LAP;
      }
    }
  }

  s.x = x;
  s.y = y;
  s.h = h;
  s.v = v;
  s.seg = seg;
  s.lat = lat;
  s.onGrass = onGrass;
  s.tick += 1;
}

/** A stable hash of a car's state, for determinism tests. */
export function stateChecksum(s: CarState, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (const v of [s.x, s.y, s.h, s.v, s.seg, s.lat, s.laps, s.nextCp, s.tick, s.finishTick ?? -1]) {
    h ^= v & 0xffff;
    h = Math.imul(h, 0x01000193);
    h ^= Math.trunc(v / 65536) & 0xffff;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
