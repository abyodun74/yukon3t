// One cue shot as quantised integers (Pool and Snooker, Games hub Phase 5), pure and client-safe. This is everything
// a board sends and the server replays: the direction (ANGLE_UNITS per turn, hundredths of a degree), the strength
// (1-100), side spin and top/back spin (-3..3 each) and, only when the shooter has the cue ball in hand, where they put
// it (whole millimetres). A shot list is these tokens separated by single spaces:
//   a<angle>p<power>s<side>f<follow>[x<x>y<y>]   e.g. "a17950p62s0f-1" or "a9000p40s1f0x420y635"
// Nothing else (no clock, no device data) goes into a shot. Tests: physics.test.ts ("shot tokens").

import { ANGLE_UNITS } from "@/lib/games/cue/det-math";

export const SHOT_POWER_MIN = 1;
export const SHOT_POWER_MAX = 100;
export const SHOT_SPIN_MAX = 3;
/** Placement coordinates are whole millimetres within the largest table (snooker, 3569 x 1778). */
export const SHOT_PLACE_MAX = 4000;

export type Shot = {
  /** 0 .. ANGLE_UNITS-1, counter-clockwise from +x (towards the far end of the table). */
  angle: number;
  power: number;
  /** Side spin: negative = left, positive = right (as seen from behind the cue ball). */
  side: number;
  /** Top spin (follow) positive, back spin (draw) negative. */
  follow: number;
  place?: { x: number; y: number };
};

/** One token; the regex the Zod schemas and the parser share. */
export const SHOT_TOKEN_PATTERN = /^a(\d{1,5})p(\d{1,3})s(-?\d)f(-?\d)(?:x(\d{1,4})y(\d{1,4}))?$/;
/** A whole list (one token, or several separated by single spaces). */
export const SHOT_LIST_PATTERN = /^a\d{1,5}p\d{1,3}s-?\df-?\d(?:x\d{1,4}y\d{1,4})?(?: a\d{1,5}p\d{1,3}s-?\df-?\d(?:x\d{1,4}y\d{1,4})?)*$/;
/** Longest token: "a35999p100s-3f-3x4000y4000". */
export const SHOT_TOKEN_MAX_LENGTH = 26;

function inRange(n: number, lo: number, hi: number): boolean {
  return Number.isInteger(n) && n >= lo && n <= hi;
}

export function isValidShot(shot: Shot): boolean {
  if (!inRange(shot.angle, 0, ANGLE_UNITS - 1)) return false;
  if (!inRange(shot.power, SHOT_POWER_MIN, SHOT_POWER_MAX)) return false;
  if (!inRange(shot.side, -SHOT_SPIN_MAX, SHOT_SPIN_MAX) || !inRange(shot.follow, -SHOT_SPIN_MAX, SHOT_SPIN_MAX)) return false;
  if (shot.place && (!inRange(shot.place.x, 0, SHOT_PLACE_MAX) || !inRange(shot.place.y, 0, SHOT_PLACE_MAX))) return false;
  return true;
}

export function formatShot(shot: Shot): string {
  const base = `a${shot.angle}p${shot.power}s${shot.side}f${shot.follow}`;
  return shot.place ? `${base}x${shot.place.x}y${shot.place.y}` : base;
}

/** One token as a shot, or null for anything malformed or out of range ("-0" and leading zeros are refused). */
export function parseShot(token: string): Shot | null {
  const m = SHOT_TOKEN_PATTERN.exec(token);
  if (!m) return null;
  const nums = m.slice(1).filter((v) => v !== undefined);
  if (nums.some((v) => /^-?0\d/.test(v) || v === "-0")) return null;
  const shot: Shot = { angle: Number(m[1]), power: Number(m[2]), side: Number(m[3]), follow: Number(m[4]) };
  if (m[5] !== undefined) shot.place = { x: Number(m[5]), y: Number(m[6]) };
  return isValidShot(shot) ? shot : null;
}

export function formatShotList(shots: readonly Shot[]): string {
  return shots.map(formatShot).join(" ");
}

/** A stored or sent list as shots; "" is the empty list; null when any token is malformed. */
export function parseShotList(list: string): Shot[] | null {
  if (list === "") return [];
  if (!SHOT_LIST_PATTERN.test(list)) return null;
  const out: Shot[] = [];
  for (const token of list.split(" ")) {
    const shot = parseShot(token);
    if (!shot) return null;
    out.push(shot);
  }
  return out;
}
