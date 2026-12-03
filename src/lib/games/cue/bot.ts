// The computer opponent for solo Pool and Snooker (Games hub Phase 5), pure, deterministic and client-safe. Its shot is
// a function of the level, the game state, the deal's seed and the shot number only (no clock, no Math.random): the
// board runs it to play against, and the server runs exactly the same code when it replays a solo game to check a
// claimed clear (actions/games.ts), so both see the same answers.
// How it chooses: every (legal ball, pocket) pair is lined up with the "ghost ball" method (where the cue ball must be
// at contact), kept only when the cue ball's path and the object ball's path to the pocket are clear and the cut is
// not too thin; with the cue ball in hand it also tries a few placements (straight in behind the ghost ball, and a
// fixed grid of the area). The angle comes from det-math.ts's deterministic atan2 rounded to whole units.
// - Beginner: one of its easiest few lines, picked by the seeded generator, aimed with up to ~3 degrees of seeded
//   error and a seeded strength error; it never tries a shot first.
// - Intermediate: tries its best few lines in the physics (the same simulateShot as the real shot) and keeps the one
//   that pots legally, then aims it with a small seeded error (~0.8 degrees).
// - Expert: tries more lines, at two strengths and with draw, values where the cue ball ends up (how many easy pots it
//   leaves itself, or the other side), plays safe (a soft legal contact leaving little) when nothing pots, and aims
//   with a very small seeded error (~0.3 degrees), so it can miss a long thin cut.
// Effort is bounded by a fixed number of simulated shots per answer (CUE_BOT_SIMS), never by time. Measured on the dev
// machine: see cue-solo.test.ts and the CLAUDE.md entry. Changing anything that changes a choice = bump
// CUE_BOT_VERSION (a saved game of another version is dropped). Tests: bot.test.ts.

import { hashString, seededRandom } from "@/lib/games/seeded";
import { unitsOf, wrapUnits } from "@/lib/games/cue/det-math";
import { ROLL_DECEL, SHOT_SPEED_MAX, SHOT_SPEED_MIN, type Ball } from "@/lib/games/cue/physics";
import { SHOT_POWER_MAX, type Shot } from "@/lib/games/cue/shot";
import { ballsOn, canPlaceCueBall, playCueShot, specOf, type CueState, type Side } from "@/lib/games/cue/rules";
import { defaultPlacement, insideArea, type Point, type TableSpec } from "@/lib/games/cue/table";
import type { GameDifficulty } from "@/lib/games/progress";

export const CUE_BOT_VERSION = 1;
export type CueBotLevel = GameDifficulty;

/** The most a shot's aim is off, in angle units (hundredths of a degree), seeded per shot. */
export const CUE_BOT_AIM_ERROR: Readonly<Record<CueBotLevel, number>> = { beginner: 300, intermediate: 90, expert: 30 };

/** Simulated tries per answer (an upper bound; Beginner never simulates). */
export const CUE_BOT_SIMS: Readonly<Record<CueBotLevel, number>> = { beginner: 0, intermediate: 4, expert: 16 };

type Line = {
  target: number;
  pocket: number;
  from: Point;
  /** Set when the cue ball is in hand. */
  place: Point | null;
  angle: number;
  power: number;
  ease: number;
};

const dist = (ax: number, ay: number, bx: number, by: number) => Math.sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));

/** Squared distance from p to segment a-b. */
function segDist2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const sx = bx - ax;
  const sy = by - ay;
  const l2 = sx * sx + sy * sy;
  let t = l2 === 0 ? 0 : ((px - ax) * sx + (py - ay) * sy) / l2;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const dx = ax + sx * t - px;
  const dy = ay + sy * t - py;
  return dx * dx + dy * dy;
}

function pathClear(balls: readonly Ball[], ax: number, ay: number, bx: number, by: number, ignore: readonly number[], clearance: number): boolean {
  const c2 = clearance * clearance;
  for (const b of balls) {
    if (!b.on || ignore.includes(b.id)) continue;
    if (segDist2(b.x, b.y, ax, ay, bx, by) < c2) return false;
  }
  return true;
}

/** The point an object ball is sent towards for each pocket, and the direction it should arrive from (into the pocket). */
function pocketAim(spec: TableSpec, index: number): { x: number; y: number; nx: number; ny: number; side: boolean } {
  const p = spec.pockets[index];
  const R = spec.ballRadius;
  const sx = p.x === 0 ? -1 : p.x === spec.width ? 1 : 0;
  const sy = p.y === 0 ? -1 : 1;
  if (p.kind === "side") return { x: p.x, y: p.y + sy * R, nx: 0, ny: sy, side: true };
  const k = Math.SQRT1_2;
  return { x: p.x, y: p.y, nx: sx * k, ny: sy * k, side: false };
}

function powerFor(cut: number, cueDist: number, objectDist: number): number {
  const vObject = Math.sqrt(2 * ROLL_DECEL * (objectDist + 180));
  const atContact = vObject / (0.975 * Math.max(cut, 0.25));
  const v0 = Math.sqrt(atContact * atContact + 2 * ROLL_DECEL * cueDist) * 1.12;
  const p = Math.round(1 + ((Math.min(v0, SHOT_SPEED_MAX) - SHOT_SPEED_MIN) * (SHOT_POWER_MAX - 1)) / (SHOT_SPEED_MAX - SHOT_SPEED_MIN));
  return Math.max(1, Math.min(SHOT_POWER_MAX, p));
}

/** Every clear line from `from` (or each candidate placement) to a legal ball and on to a pocket. */
function findLines(state: CueState, froms: readonly { from: Point; place: Point | null }[]): Line[] {
  const spec = specOf(state.game);
  const R = spec.ballRadius;
  const legal = ballsOn(state);
  const lines: Line[] = [];
  for (const { from, place } of froms) {
    for (const target of legal) {
      const t = state.balls.find((b) => b.id === target)!;
      for (let pocket = 0; pocket < spec.pockets.length; pocket++) {
        const aim = pocketAim(spec, pocket);
        const toPocketX = aim.x - t.x;
        const toPocketY = aim.y - t.y;
        const dTP = Math.sqrt(toPocketX * toPocketX + toPocketY * toPocketY);
        if (dTP < 1) continue;
        const ux = toPocketX / dTP;
        const uy = toPocketY / dTP;
        // Arriving too far off the pocket's own direction hits a jaw.
        const approach = ux * aim.nx + uy * aim.ny;
        if (approach < (aim.side ? 0.6 : 0.45)) continue;
        const gx = t.x - ux * 2 * R;
        const gy = t.y - uy * 2 * R;
        const dCG = dist(from.x, from.y, gx, gy);
        if (dCG < 1) continue;
        const cx = (gx - from.x) / dCG;
        const cy = (gy - from.y) / dCG;
        const cut = cx * ux + cy * uy;
        if (cut < 0.22) continue;
        if (!pathClear(state.balls, t.x, t.y, aim.x, aim.y, [0, target], 2 * R - 0.5)) continue;
        if (!pathClear(state.balls, from.x, from.y, gx, gy, [0, target], 2 * R - 0.5)) continue;
        const ease = (cut * cut * cut * 1e6) / ((dCG + 300) * (dTP + 300));
        lines.push({ target, pocket, from, place, angle: unitsOf(gx - from.x, gy - from.y), power: powerFor(cut, dCG, dTP), ease });
      }
    }
  }
  // Easiest first; ties by target, pocket, placement (a stable, deterministic order).
  return lines.sort((a, b) => b.ease - a.ease || a.target - b.target || a.pocket - b.pocket);
}

/** Where the cue ball could go when it's in hand: straight in behind each legal ball's ghost ball, and a fixed grid. */
function placements(state: CueState): { from: Point; place: Point | null }[] {
  const cue = state.balls.find((b) => b.id === 0)!;
  if (!state.inHand) return [{ from: { x: cue.x, y: cue.y }, place: null }];
  const spec = specOf(state.game);
  const R = spec.ballRadius;
  const area = state.inHand;
  const out: { from: Point; place: Point | null }[] = [];
  const add = (x: number, y: number) => {
    const p = { x: Math.round(x), y: Math.round(y) };
    if (!insideArea(spec, area, p.x, p.y) || !canPlaceCueBall(state, p.x, p.y)) return;
    if (out.some((o) => o.from.x === p.x && o.from.y === p.y)) return;
    out.push({ from: p, place: p });
  };
  for (const target of ballsOn(state)) {
    const t = state.balls.find((b) => b.id === target)!;
    for (let pocket = 0; pocket < spec.pockets.length; pocket++) {
      const aim = pocketAim(spec, pocket);
      const d = dist(aim.x, aim.y, t.x, t.y);
      if (d < 1) continue;
      const ux = (aim.x - t.x) / d;
      const uy = (aim.y - t.y) / d;
      for (const back of [6 * R, 14 * R]) add(t.x - ux * (2 * R + back), t.y - uy * (2 * R + back));
    }
  }
  const base = defaultPlacement(spec, area);
  const span = area === "d" ? 110 : area === "kitchen" ? 180 : 420;
  for (const gx of [-1, 0, 1]) for (const gy of [-2, -1, 0, 1, 2]) add(base.x + gx * span, base.y + gy * span);
  if (out.length === 0) add(base.x, base.y);
  // Last resort: walk across the area until a free spot turns up.
  for (let k = 0; out.length === 0 && k < 400; k++) add(base.x + ((k % 20) - 10) * 2 * R, base.y + (Math.floor(k / 20) - 10) * 2 * R);
  return out;
}

/** How many clear lines `side` would have from this state (without the cue ball in hand): a cheap position value. */
function linesFor(state: CueState, side: Side): number {
  if (state.over) return 0;
  const view = { ...state, toMove: side } as CueState;
  const cue = view.balls.find((b) => b.id === 0)!;
  if (!cue.on || view.inHand) return 6;
  return findLines(view, [{ from: { x: cue.x, y: cue.y }, place: null }]).filter((l) => l.ease > 0.4).length;
}

function shotOf(line: Line, extra: Partial<Shot> = {}): Shot {
  const shot: Shot = { angle: line.angle, power: line.power, side: 0, follow: 0, ...extra };
  if (line.place) shot.place = line.place;
  return shot;
}

/** The value of what a tried shot would do, from the computer's side. */
function judge(state: CueState, shot: Shot, me: Side, expert: boolean): number {
  const out = playCueShot(state, shot);
  if (!out) return -1e9;
  const s = out.summary;
  if (s.end) return out.state.winner === me ? 1e6 : -1e6;
  if (s.foul) return -5000;
  if (s.continues) return 10000 + (expert ? 50 * Math.min(linesFor(out.state, me), 12) : 0);
  return expert ? -60 * Math.min(linesFor(out.state, out.state.toMove), 12) : 0;
}

/** A soft, legal contact on the nearest ball that's on: what the computer does when it has no line. */
function contactShots(state: CueState): Shot[] {
  const spec = specOf(state.game);
  const froms = placements(state).slice(0, 3);
  const out: Shot[] = [];
  for (const { from, place } of froms) {
    const targets = ballsOn(state)
      .map((id) => state.balls.find((b) => b.id === id)!)
      .sort((a, b) => dist(from.x, from.y, a.x, a.y) - dist(from.x, from.y, b.x, b.y) || a.id - b.id);
    for (const t of targets.slice(0, 3)) {
      const d = dist(from.x, from.y, t.x, t.y);
      for (const extra of [0, 1]) {
        const power = Math.max(8, Math.min(70, Math.round(10 + d / 45 + extra * 14)));
        const shot: Shot = { angle: unitsOf(t.x - from.x, t.y - from.y), power, side: 0, follow: 0 };
        if (place) shot.place = place;
        out.push(shot);
      }
    }
    if (out.length > 0 && !place) break;
  }
  if (out.length === 0) {
    const cue = state.balls.find((b) => b.id === 0)!;
    const p = state.inHand ? defaultPlacement(spec, state.inHand) : { x: cue.x, y: cue.y };
    out.push({ angle: 0, power: 30, side: 0, follow: 0, ...(state.inHand ? { place: p } : {}) });
  }
  return out;
}

/** The computer's shot for this state (it must be the computer's turn; `shotNo` = the shot's index in the game). */
export function chooseCueBotShot(state: CueState, level: CueBotLevel, seed: number, shotNo: number): Shot {
  const random = seededRandom(hashString(`yukon3t.games.${state.game}.ai:${seed >>> 0}:${shotNo}`));
  const me = state.toMove;
  const froms = placements(state);
  const lines = findLines(state, froms);

  if (level === "beginner") {
    if (lines.length === 0) {
      const contact = contactShots(state);
      return contact[Math.floor(random() * contact.length)];
    }
    const pick = lines[Math.floor(random() * Math.min(4, lines.length))];
    const noise = Math.round((random() * 2 - 1) * CUE_BOT_AIM_ERROR.beginner);
    const power = Math.max(1, Math.min(SHOT_POWER_MAX, Math.round(pick.power * (0.75 + random() * 0.5))));
    return shotOf(pick, { angle: wrapUnits(pick.angle + noise), power });
  }

  const expert = level === "expert";
  const budget = CUE_BOT_SIMS[level];
  const tries: Shot[] = [];
  for (const line of lines.slice(0, expert ? budget / 2 : budget)) {
    tries.push(shotOf(line));
    if (expert) tries.push(shotOf(line, { power: Math.min(SHOT_POWER_MAX, Math.round(line.power * 1.3)), follow: -1 }));
  }
  let best: Shot | null = null;
  let bestValue = -Infinity;
  for (const shot of tries) {
    const value = judge(state, shot, me, expert);
    if (value > bestValue) {
      bestValue = value;
      best = shot;
    }
  }
  if (!best || bestValue < 10000) {
    // Nothing pots legally in its tries: the safest legal contact it can find (a bounded handful of tries).
    for (const shot of contactShots(state).slice(0, expert ? 6 : 2)) {
      const value = judge(state, shot, me, expert);
      if (value > bestValue) {
        bestValue = value;
        best = shot;
      }
    }
  }
  const chosen = best ?? contactShots(state)[0];
  const noise = Math.round((random() * 2 - 1) * CUE_BOT_AIM_ERROR[level]);
  return { ...chosen, angle: wrapUnits(chosen.angle + noise) };
}

/** The angle a board shows as the aim when a turn starts: towards the nearest ball that's on (deterministic). */
export function suggestedAngle(state: CueState, from: Point): number {
  const targets = ballsOn(state)
    .map((id) => state.balls.find((b) => b.id === id)!)
    .sort((a, b) => dist(from.x, from.y, a.x, a.y) - dist(from.x, from.y, b.x, b.y) || a.id - b.id);
  const t = targets[0];
  return t ? unitsOf(t.x - from.x, t.y - from.y) : 0;
}
