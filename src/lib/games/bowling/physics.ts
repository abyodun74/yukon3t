// Bowling's physics (Games hub Phase 10), pure, deterministic and client-safe: the result of a throw (which pins go
// down) is computed identically in every browser and on the server, which replays a solo game to check a clear. Like
// the cue games (cue/det-math.ts), only + - * / and Math.sqrt are used (correctly rounded in every JavaScript engine;
// Math.sin/cos/atan2/hypot/exp/pow are not), the throw's direction comes from its INTEGER angle through det-math's
// unitVector, and nothing reads a clock or random numbers.
//
// The model, seen from above (x across the lane, + to the bowler's right; y down the lane from the foul line; mm, s):
// - The lane: LANE_LENGTH from the foul line to the head pin's spot, LANE_HALF either side of the centre, a gutter of
//   GUTTER_W on each side; the pin deck ends at PIT_Y; the side walls beside the deck (kickbacks) are at +-KICKBACK_X.
// - The ball: released at the throw's x with speed SPEED_MIN + power x SPEED_STEP along its angle, slowing by
//   LANE_DECEL. Past HOOK_START_Y (the dry end of the lane) it curves sideways at hook x HOOK_ACC. A ball whose centre
//   crosses the lane's edge drops into the gutter and rolls on in it, touching no pin.
// - Pins: 10 discs of PIN_R on their spots. A standing pin hit by the ball, or by a falling pin, gets the collision's
//   impulse (masses BALL_MASS / PIN_MASS, restitution per pair); pushed faster than TOPPLE_SPEED it goes DOWN: it falls
//   the way it was pushed (at least FALL_SPEED, so a falling pin reaches a neighbour standing right in its way) and slides
//   as a lying pin of DOWN_PIN_R, slowing by DOWN_DECEL, knocking over standing pins it reaches (pin-on-pin chains),
//   bouncing off the kickbacks (E_WALL) and leaving the deck into the pit. A standing pin pushed more gently wobbles and
//   stays standing on its spot.
// - Fixed step DT (1 ms: the fastest body moves 12 mm a step, far less than any contact distance, so nothing tunnels);
//   bodies in a fixed order; a hard cap of SIM_MAX_STEPS steps. A throw's result is the set of pins down.
// `record` adds animation frames (every FRAME_EVERY steps); the result is identical with or without.
// Tests: physics.test.ts (pinned results, determinism, recorded == unrecorded, gutter, strike line, chains).

import { unitVector } from "@/lib/games/cue/det-math";
import type { Roll } from "@/lib/games/bowling/roll";

export const LANE_LENGTH = 18288;
export const LANE_HALF = 527;
export const GUTTER_W = 235;
export const KICKBACK_X = LANE_HALF + GUTTER_W;
export const BALL_R = 108;
export const PIN_R = 60;
export const DOWN_PIN_R = 95;
export const PIN_SPACING = 304.8;
export const ROW_STEP = (PIN_SPACING * Math.sqrt(3)) / 2;
/** Where the pin deck ends (the pit starts): 868 mm behind the head pin's spot. */
export const PIT_Y = LANE_LENGTH + 868;
/** Where the kickbacks start beside the deck. */
export const KICKBACK_FROM_Y = LANE_LENGTH - 300;
export const HOOK_START_Y = 11000;

export const BALL_MASS = 7;
export const PIN_MASS = 1.2;
export const SPEED_MIN = 4600;
export const SPEED_STEP = 54;
export const LANE_DECEL = 220;
export const HOOK_ACC = 270;
export const E_BALL_PIN = 0.6;
export const E_PIN_PIN = 0.5;
export const E_WALL = 0.45;
export const TOPPLE_SPEED = 250;
export const FALL_SPEED = 600;
export const DOWN_DECEL = 4000;
const REST_SPEED = 5;

export const DT = 0.001;
export const SIM_MAX_STEPS = 14000;
export const FRAME_EVERY = 10;

/** All ten pins standing. Bit i = pin i + 1 (pin 1 the head pin; 2-3, 4-6, 7-10 the rows behind, left to right). */
export const FULL_RACK = 0x3ff;

/** The pins' spots, pin 1 to 10. */
export const PIN_SPOTS: readonly { x: number; y: number }[] = (() => {
  const out: { x: number; y: number }[] = [];
  for (let row = 0; row < 4; row++) {
    for (let i = 0; i <= row; i++) out.push({ x: (i - row / 2) * PIN_SPACING, y: LANE_LENGTH + row * ROW_STEP });
  }
  return out;
})();

export function countPins(mask: number): number {
  let n = 0;
  for (let i = 0; i < 10; i++) if (mask & (1 << i)) n++;
  return n;
}

/** The ball's release speed for a power (mm/s). */
export function releaseSpeed(power: number): number {
  return SPEED_MIN + power * SPEED_STEP;
}

/** One recorded moment: the ball and every pin (state 0 standing, 1 down, 2 gone into the pit or out of sight). */
export type BowlingFrame = { bx: number; by: number; gutter: boolean; pins: { x: number; y: number; s: 0 | 1 | 2 }[] };

export type RollResult = {
  /** Pins knocked down by this throw (bits of pins that were standing before it). */
  down: number;
  /** Pins still standing after it. */
  standing: number;
  /** The ball went into the gutter before reaching the pins. */
  gutter: boolean;
  /** For each pin that fell: the step it fell at and the direction it fell (unit vector), for the animation. */
  falls: { pin: number; step: number; dx: number; dy: number }[];
  steps: number;
  frames?: BowlingFrame[];
};

type Body = { x: number; y: number; vx: number; vy: number };
type Pin = Body & { standing: boolean; down: boolean; gone: boolean };

function speedOf(b: Body): number {
  return Math.sqrt(b.vx * b.vx + b.vy * b.vy);
}

/** Slows a body by `decel` (mm/s^2) over one step, never reversing it. */
function slow(b: Body, decel: number): void {
  const v = speedOf(b);
  if (v <= 0) return;
  const nv = v - decel * DT;
  if (nv <= 0) {
    b.vx = 0;
    b.vy = 0;
    return;
  }
  const k = nv / v;
  b.vx *= k;
  b.vy *= k;
}

/**
 * The impulse between two touching discs (a moving into b), along the line between their centres. Returns false when
 * they aren't touching or are already moving apart.
 */
function collide(a: Body, b: Body, ma: number, mb: number, e: number, reach: number): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d2 = dx * dx + dy * dy;
  if (d2 >= reach * reach || d2 === 0) return false;
  const d = Math.sqrt(d2);
  const nx = dx / d;
  const ny = dy / d;
  const rel = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
  if (rel <= 0) return false;
  const j = ((1 + e) * rel) / (1 / ma + 1 / mb);
  a.vx -= (j / ma) * nx;
  a.vy -= (j / ma) * ny;
  b.vx += (j / mb) * nx;
  b.vy += (j / mb) * ny;
  return true;
}

/** A standing pin that was just hit: down if pushed hard enough (falling the way it was pushed), else it stays. */
function settleHit(pin: Pin, index: number, step: number, falls: RollResult["falls"]): void {
  const v = speedOf(pin);
  if (v <= TOPPLE_SPEED) {
    pin.vx = 0;
    pin.vy = 0;
    return;
  }
  pin.standing = false;
  pin.down = true;
  const dx = pin.vx / v;
  const dy = pin.vy / v;
  if (v < FALL_SPEED) {
    pin.vx = dx * FALL_SPEED;
    pin.vy = dy * FALL_SPEED;
  }
  falls.push({ pin: index, step, dx, dy });
}

/** Where a throw's ball is across the lane when it reaches `y` with no pins in the way (the computer's aiming). */
export function ballXAt(roll: Roll, y: number): number {
  const dir = unitVector(9000 - roll.a);
  const speed = releaseSpeed(roll.p);
  const ball: Body = { x: roll.x, y: 0, vx: dir.x * speed, vy: dir.y * speed };
  for (let step = 0; step < SIM_MAX_STEPS && ball.y < y; step++) {
    slow(ball, LANE_DECEL);
    if (ball.y > HOOK_START_Y) ball.vx += roll.h * HOOK_ACC * DT;
    ball.x += ball.vx * DT;
    ball.y += ball.vy * DT;
    if (ball.vy <= 0) break;
  }
  return ball.x;
}

/** Simulates one throw at the pins in `standingMask`. Deterministic; `record` only adds frames. */
export function simulateRoll(standingMask: number, roll: Roll, record = false): RollResult {
  const dir = unitVector(9000 - roll.a);
  const speed = releaseSpeed(roll.p);
  const ball: Body = { x: roll.x, y: 0, vx: dir.x * speed, vy: dir.y * speed };
  let ballActive = true;
  let gutter = false;
  let gutterBeforePins = false;
  const pins: Pin[] = PIN_SPOTS.map((s, i) => {
    const up = (standingMask & (1 << i)) !== 0;
    return { x: s.x, y: s.y, vx: 0, vy: 0, standing: up, down: false, gone: !up };
  });
  const falls: RollResult["falls"] = [];
  const frames: BowlingFrame[] | undefined = record ? [] : undefined;
  const firstRowY = LANE_LENGTH - BALL_R - PIN_R - 1;
  const lastContactY = LANE_LENGTH + 3 * ROW_STEP + BALL_R + PIN_R + 1;
  let step = 0;
  for (; step < SIM_MAX_STEPS; step++) {
    if (frames && step % FRAME_EVERY === 0) {
      frames.push({
        bx: ball.x,
        by: ball.y,
        gutter,
        pins: pins.map((p) => ({ x: p.x, y: p.y, s: p.gone ? 2 : p.standing ? 0 : 1 })),
      });
    }
    // The ball.
    if (ballActive) {
      slow(ball, LANE_DECEL);
      if (!gutter && ball.y > HOOK_START_Y) ball.vx += roll.h * HOOK_ACC * DT;
      ball.x += ball.vx * DT;
      ball.y += ball.vy * DT;
      if (!gutter && (ball.x > LANE_HALF || ball.x < -LANE_HALF)) {
        gutter = true;
        if (ball.y < firstRowY) gutterBeforePins = true;
        ball.x = ball.x > 0 ? LANE_HALF + GUTTER_W / 2 : -(LANE_HALF + GUTTER_W / 2);
        ball.vx = 0;
      }
      if (ball.y > PIT_Y || ball.vy <= 0) ballActive = false;
      if (ballActive && !gutter && ball.y > firstRowY && ball.y < lastContactY) {
        for (let i = 0; i < 10; i++) {
          const p = pins[i];
          if (!p.standing) continue;
          if (collide(ball, p, BALL_MASS, PIN_MASS, E_BALL_PIN, BALL_R + PIN_R)) settleHit(p, i, step, falls);
        }
      }
    }
    // Pins that are down and still sliding.
    let moving = false;
    for (let i = 0; i < 10; i++) {
      const p = pins[i];
      if (!p.down || p.gone) continue;
      if (p.vx === 0 && p.vy === 0) continue;
      slow(p, DOWN_DECEL);
      p.x += p.vx * DT;
      p.y += p.vy * DT;
      if (p.y >= KICKBACK_FROM_Y) {
        if (p.x > KICKBACK_X - DOWN_PIN_R && p.vx > 0) p.vx = -p.vx * E_WALL;
        else if (p.x < -KICKBACK_X + DOWN_PIN_R && p.vx < 0) p.vx = -p.vx * E_WALL;
      }
      if (p.y > PIT_Y || p.y < KICKBACK_FROM_Y - 1500 || p.x > KICKBACK_X + DOWN_PIN_R || p.x < -KICKBACK_X - DOWN_PIN_R) {
        p.gone = true;
        p.vx = 0;
        p.vy = 0;
        continue;
      }
      for (let k = 0; k < 10; k++) {
        const q = pins[k];
        if (!q.standing) continue;
        if (collide(p, q, PIN_MASS, PIN_MASS, E_PIN_PIN, DOWN_PIN_R + PIN_R)) settleHit(q, k, step, falls);
      }
      if (speedOf(p) < REST_SPEED) {
        p.vx = 0;
        p.vy = 0;
      } else moving = true;
    }
    if (!ballActive && !moving) break;
  }
  let standing = 0;
  for (let i = 0; i < 10; i++) if (pins[i].standing) standing |= 1 << i;
  standing &= standingMask;
  const result: RollResult = { down: standingMask & ~standing, standing, gutter: gutterBeforePins, falls, steps: step };
  if (frames) {
    frames.push({ bx: ball.x, by: ball.y, gutter, pins: pins.map((p) => ({ x: p.x, y: p.y, s: p.gone ? 2 : p.standing ? 0 : 1 })) });
    result.frames = frames;
  }
  return result;
}
