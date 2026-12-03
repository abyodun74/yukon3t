// The cue-ball physics shared by Pool and Snooker (Games hub Phase 5), pure, deterministic and client-safe: the board
// runs it to show a shot, the computer opponent (bot.ts) runs it to try shots, and the server runs exactly the same code
// to check a solo clear and to referee every shot of a shared match. Its own small engine (the CSP blocks
// WebAssembly, and no third-party physics engine is deterministic across browsers):
// - fixed time step SIM_HZ, and inside each step EVENT-DRIVEN: the earliest ball-ball, ball-cushion or ball-jaw contact
//   is found exactly (a quadratic or linear solve), everything moves to it, it is resolved, repeat; no tunnelling;
// - ball-ball contact: equal masses, restitution BALL_RESTITUTION along the line of centres;
// - cushions: restitution CUSHION_RESTITUTION, a little tangential loss; the cushion ends are "jaw" points;
// - rolling friction: a constant deceleration ROLL_DECEL, stopping below STOP_SPEED;
// - spin, kept simple (owner decision): top / back spin adds FOLLOW_KICK of the cue ball's incoming speed along its
//   path at its first contact (follow through or draw back); side spin bends the cue ball's rebounds off cushions
//   (SIDE_KICK, halved at each cushion) and "throws" the first object ball slightly (THROW_KICK). No swerve, no squirt,
//   no ball-to-cloth sliding phase;
// - pockets: a ball whose centre crosses the edge of the playing area (only possible through a pocket's mouth) drops
//   into the nearest pocket at once.
// Determinism: only + - * / and Math.sqrt on doubles (correctly rounded in every engine; JavaScript never fuses a
// multiply-add), the shot's direction from det-math.ts's integer-angle table, every loop in a fixed order, ties broken
// by index, no Math.random, no Date, no performance.now. Positions at rest are rounded to 1/64 mm so the stored game
// state is small and identical everywhere. Bounded: at most SIM_MAX_STEPS steps (a shot that would roll longer is
// stopped there, deterministically) and SIM_MAX_EVENTS_PER_STEP contacts per step.
// Tests: physics.test.ts (determinism over many seeded shots, energy never grows, momentum on a single contact,
// pockets, cushions, spin).

import { unitVector } from "@/lib/games/cue/det-math";
import { SHOT_POWER_MAX, SHOT_SPIN_MAX, type Shot } from "@/lib/games/cue/shot";
import type { TableSpec } from "@/lib/games/cue/table";

export const SIM_HZ = 200;
const DT = 1 / SIM_HZ;
export const SIM_MAX_STEPS = 30 * SIM_HZ;
export const SIM_MAX_EVENTS_PER_STEP = 48;
/** mm/s at power 1 and at power 100 (linear between). */
export const SHOT_SPEED_MIN = 250;
export const SHOT_SPEED_MAX = 5000;
export const ROLL_DECEL = 420;
export const STOP_SPEED = 6;
export const BALL_RESTITUTION = 0.95;
export const CUSHION_RESTITUTION = 0.78;
const CUSHION_TANGENT_KEEP = 0.96;
export const FOLLOW_KICK = 0.55;
export const SIDE_KICK = 0.3;
export const THROW_KICK = 0.035;
/** Positions at rest are rounded to this grid (mm). */
export const REST_GRID = 64;
/** The board's animation gets the positions every this many steps (SIM_HZ / RECORD_EVERY frames per simulated second). */
export const RECORD_EVERY = 4;

/** A ball: id 0 is always the cue ball. `on` false = potted (off the table). */
export type Ball = { id: number; x: number; y: number; on: boolean };

export type PotEvent = { id: number; pocket: number; step: number };

export type ShotEvents = {
  /** The first ball the cue ball touched (null: it touched none). */
  firstHit: number | null;
  /** Whether any ball touched a cushion (or a jaw) after the cue ball's first contact. */
  railAfterContact: boolean;
  /** Balls that dropped, in order (the cue ball included). */
  potted: PotEvent[];
  /** Steps simulated. */
  steps: number;
};

/** Positions for the board's animation: frames x balls x (x, y); NaN for a ball off the table. */
export type ShotFrames = { every: number; hz: number; count: number; balls: number; data: Float32Array };

export type SimResult = { balls: Ball[]; events: ShotEvents; frames: ShotFrames | null };

/** The cue ball's speed for a power 1..100. */
export function shotSpeed(power: number): number {
  return SHOT_SPEED_MIN + ((power - 1) * (SHOT_SPEED_MAX - SHOT_SPEED_MIN)) / (SHOT_POWER_MAX - 1);
}

function nearestPocket(spec: TableSpec, x: number, y: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < spec.pockets.length; i++) {
    const dx = spec.pockets[i].x - x;
    const dy = spec.pockets[i].y - y;
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

const atRest = (v: number) => Math.round(v * REST_GRID) / REST_GRID;

/**
 * Plays one shot from `balls` (the cue ball, id 0, must be on the table where the shot is taken from). Never mutates
 * its input. `record` adds the animation frames (the board; the server and the computer never ask for them).
 */
export function simulateShot(
  spec: TableSpec,
  balls: readonly Ball[],
  shot: Shot,
  record = false,
  /** Tests only: sees the velocities after every step. */
  probe?: (vx: Float64Array, vy: Float64Array, on: Uint8Array) => void,
): SimResult {
  const n = balls.length;
  const R = spec.ballRadius;
  const D2 = 4 * R * R;
  const W = spec.width;
  const H = spec.height;
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const vx = new Float64Array(n);
  const vy = new Float64Array(n);
  const on = new Uint8Array(n);
  let ci = -1;
  for (let i = 0; i < n; i++) {
    x[i] = balls[i].x;
    y[i] = balls[i].y;
    on[i] = balls[i].on ? 1 : 0;
    if (balls[i].id === 0) ci = i;
  }
  const events: ShotEvents = { firstHit: null, railAfterContact: false, potted: [], steps: 0 };
  if (ci < 0 || !on[ci]) {
    return { balls: balls.map((b) => ({ ...b })), events, frames: null };
  }

  const dir = unitVector(shot.angle);
  const speed = shotSpeed(shot.power);
  vx[ci] = dir.x * speed;
  vy[ci] = dir.y * speed;
  let side = shot.side / SHOT_SPIN_MAX;
  const follow = shot.follow / SHOT_SPIN_MAX;
  let contactDone = false;

  const cushions = spec.cushions;
  const jaws = spec.jaws;

  const frameList: number[] = [];
  let frameCount = 0;
  const pushFrame = () => {
    for (let i = 0; i < n; i++) {
      frameList.push(on[i] ? x[i] : NaN, on[i] ? y[i] : NaN);
    }
    frameCount++;
  };
  if (record) pushFrame();

  let step = 0;
  const moving = (i: number) => vx[i] !== 0 || vy[i] !== 0;

  const advance = (t: number) => {
    if (t <= 0) return;
    for (let i = 0; i < n; i++) {
      if (!on[i] || (vx[i] === 0 && vy[i] === 0)) continue;
      x[i] += vx[i] * t;
      y[i] += vy[i] * t;
      if (x[i] < 0 || x[i] > W || y[i] < 0 || y[i] > H) {
        on[i] = 0;
        events.potted.push({ id: balls[i].id, pocket: nearestPocket(spec, x[i], y[i]), step });
        vx[i] = 0;
        vy[i] = 0;
      }
    }
  };

  const bounce = (i: number, nx: number, ny: number) => {
    const vn = vx[i] * nx + vy[i] * ny;
    if (vn >= 0) return;
    const inX = vx[i];
    const inY = vy[i];
    // Reflect the normal part with restitution; keep most of the tangential part.
    let ox = vx[i] - (1 + CUSHION_RESTITUTION) * vn * nx;
    let oy = vy[i] - (1 + CUSHION_RESTITUTION) * vn * ny;
    const on2 = ox * nx + oy * ny;
    const tx = ox - on2 * nx;
    const ty = oy - on2 * ny;
    ox = on2 * nx + tx * CUSHION_TANGENT_KEEP;
    oy = on2 * ny + ty * CUSHION_TANGENT_KEEP;
    if (i === ci && side !== 0) {
      // Side spin: the rebound is pushed along the cushion, towards the side the spin is on (seen from behind the ball).
      const lx = -ny;
      const ly = nx;
      // "Right" of the ball's path as drawn (the table's y grows downwards on screen, in 2D and seen from above in 3D).
      const s = Math.sqrt(inX * inX + inY * inY);
      const rightX = -inY / s;
      const rightY = inX / s;
      const sign = rightX * lx + rightY * ly >= 0 ? 1 : -1;
      const kick = side * SIDE_KICK * -vn * sign;
      ox += kick * lx;
      oy += kick * ly;
      side *= 0.5;
    }
    vx[i] = ox;
    vy[i] = oy;
    if (events.firstHit !== null) events.railAfterContact = true;
  };

  const collide = (i: number, j: number) => {
    let nx = x[j] - x[i];
    let ny = y[j] - y[i];
    const len = Math.sqrt(nx * nx + ny * ny);
    if (len === 0) return;
    nx /= len;
    ny /= len;
    const rel = (vx[i] - vx[j]) * nx + (vy[i] - vy[j]) * ny;
    if (rel <= 0) return;
    const cueFirst = !contactDone && (i === ci || j === ci);
    const cue = i === ci ? i : j;
    const other = i === ci ? j : i;
    const inX = vx[cue];
    const inY = vy[cue];
    const J = ((1 + BALL_RESTITUTION) / 2) * rel;
    vx[i] -= J * nx;
    vy[i] -= J * ny;
    vx[j] += J * nx;
    vy[j] += J * ny;
    if (cueFirst) {
      contactDone = true;
      events.firstHit = balls[other].id;
      const s = Math.sqrt(inX * inX + inY * inY);
      if (s > 0 && follow !== 0) {
        vx[cue] += follow * FOLLOW_KICK * inX;
        vy[cue] += follow * FOLLOW_KICK * inY;
      }
      if (side !== 0 && s > 0) {
        // Throw: the object ball is nudged sideways, against the spin (right spin throws it left of the cue ball's path).
        const kick = -side * THROW_KICK * J;
        vx[other] += (kick * -inY) / s;
        vy[other] += (kick * inX) / s;
      }
    }
  };

  const nCushions = cushions.length;
  const nJaws = jaws.length;
  for (step = 0; step < SIM_MAX_STEPS; step++) {
    let any = false;
    for (let i = 0; i < n; i++) if (on[i] && moving(i)) any = true;
    if (!any) break;
    let remaining = DT;
    for (let iter = 0; remaining > 0; iter++) {
      if (iter >= SIM_MAX_EVENTS_PER_STEP) {
        advance(remaining);
        remaining = 0;
        break;
      }
      let best = remaining;
      let kind = 0; // 0 none, 1 ball-ball, 2 cushion, 3 jaw
      let ba = -1;
      let bb = -1;
      for (let i = 0; i < n; i++) {
        if (!on[i]) continue;
        const pvx = vx[i];
        const pvy = vy[i];
        const mi = pvx !== 0 || pvy !== 0;
        if (mi) {
          for (let k = 0; k < nCushions; k++) {
            const c = cushions[k];
            const vn = pvx * c.nx + pvy * c.ny;
            if (vn >= 0) continue;
            const dist = (x[i] - c.ax) * c.nx + (y[i] - c.ay) * c.ny - R;
            if (dist < -R * 0.5) continue;
            const t = dist <= 0 ? 0 : dist / -vn;
            if (t >= best) continue;
            const px = x[i] + pvx * t;
            const py = y[i] + pvy * t;
            const sx = c.bx - c.ax;
            const sy = c.by - c.ay;
            const along = ((px - c.ax) * sx + (py - c.ay) * sy) / (sx * sx + sy * sy);
            if (along < 0 || along > 1) continue;
            best = t;
            kind = 2;
            ba = i;
            bb = k;
          }
          const a = pvx * pvx + pvy * pvy;
          for (let k = 0; k < nJaws; k++) {
            const dx = x[i] - jaws[k].x;
            const dy = y[i] - jaws[k].y;
            const b = 2 * (dx * pvx + dy * pvy);
            if (b >= 0) continue;
            const c = dx * dx + dy * dy - R * R;
            let t: number;
            if (c <= 0) t = 0;
            else {
              const disc = b * b - 4 * a * c;
              if (disc < 0) continue;
              t = (-b - Math.sqrt(disc)) / (2 * a);
            }
            if (t >= best) continue;
            best = t;
            kind = 3;
            ba = i;
            bb = k;
          }
        }
        for (let j = i + 1; j < n; j++) {
          if (!on[j]) continue;
          const wx = pvx - vx[j];
          const wy = pvy - vy[j];
          if (wx === 0 && wy === 0) continue;
          const dx = x[i] - x[j];
          const dy = y[i] - y[j];
          const b = 2 * (dx * wx + dy * wy);
          if (b >= 0) continue;
          const c = dx * dx + dy * dy - D2;
          const a = wx * wx + wy * wy;
          let t: number;
          if (c <= 0) t = 0;
          else {
            // Quick reject: the gap can't close within `best` (c + b t + a t^2 > 0 there).
            if (c + b * best > 0) continue;
            const disc = b * b - 4 * a * c;
            if (disc < 0) continue;
            t = (-b - Math.sqrt(disc)) / (2 * a);
          }
          if (t >= best) continue;
          best = t;
          kind = 1;
          ba = i;
          bb = j;
        }
      }
      advance(best);
      remaining -= best;
      if (kind === 0) break;
      if (!on[ba] || (kind === 1 && !on[bb])) continue;
      if (kind === 1) collide(ba, bb);
      else if (kind === 2) bounce(ba, cushions[bb].nx, cushions[bb].ny);
      else {
        let nx = x[ba] - jaws[bb].x;
        let ny = y[ba] - jaws[bb].y;
        const len = Math.sqrt(nx * nx + ny * ny);
        if (len > 0) {
          nx /= len;
          ny /= len;
          bounce(ba, nx, ny);
        }
      }
    }
    // Rolling friction.
    for (let i = 0; i < n; i++) {
      if (!on[i]) continue;
      const pvx = vx[i];
      const pvy = vy[i];
      if (pvx === 0 && pvy === 0) continue;
      const s = Math.sqrt(pvx * pvx + pvy * pvy);
      const ns = s - ROLL_DECEL * DT;
      if (ns <= STOP_SPEED) {
        vx[i] = 0;
        vy[i] = 0;
      } else {
        const k = ns / s;
        vx[i] = pvx * k;
        vy[i] = pvy * k;
      }
    }
    if (probe) probe(vx, vy, on);
    if (record && (step + 1) % RECORD_EVERY === 0) pushFrame();
  }
  events.steps = step;

  const out: Ball[] = balls.map((b, i) => ({
    id: b.id,
    x: on[i] ? atRest(x[i]) : b.x,
    y: on[i] ? atRest(y[i]) : b.y,
    on: on[i] === 1,
  }));
  let frames: ShotFrames | null = null;
  if (record) {
    // The last frame is exactly the resting state.
    for (let i = 0; i < n; i++) frameList.push(out[i].on ? out[i].x : NaN, out[i].on ? out[i].y : NaN);
    frameCount++;
    frames = { every: RECORD_EVERY, hz: SIM_HZ, count: frameCount, balls: n, data: Float32Array.from(frameList) };
  }
  return { balls: out, events, frames };
}

/** Whether a ball at (x, y) would overlap a ball on the table (other than `ignoreId`). */
export function ballsOverlap(spec: TableSpec, balls: readonly Ball[], x: number, y: number, ignoreId = -1): boolean {
  const d2 = 4 * spec.ballRadius * spec.ballRadius;
  for (const b of balls) {
    if (!b.on || b.id === ignoreId) continue;
    const dx = b.x - x;
    const dy = b.y - y;
    if (dx * dx + dy * dy < d2) return true;
  }
  return false;
}
