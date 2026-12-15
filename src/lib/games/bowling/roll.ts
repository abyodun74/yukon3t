// A Bowling throw's grammar (Games hub Phase 10), pure and client-safe, like the cue games' shot.ts: a throw is four
// INTEGERS, so the browser and the server simulate exactly the same throw.
// - x: where the ball is released across the foul line, in mm from the lane's centre (- left, + right as the bowler
//   sees it), ROLL_X_MIN..ROLL_X_MAX;
// - a: the launch angle in hundredths of a degree from straight down the lane (+ towards the right), ROLL_ANGLE_MIN..MAX;
// - p: power 1..100 (the release speed, physics.ts);
// - h: hook -3..3 (the curve the ball takes once it reaches the dry end of the lane: - curves left, + curves right).
// Token: `x<x>a<a>p<p>h<h>`, e.g. `x-120a150p72h-2`; one spelling only (no leading zeros, no "-0", no "+"). A list is
// tokens separated by single spaces. Tests: physics.test.ts.

export const ROLL_X_MIN = -400;
export const ROLL_X_MAX = 400;
export const ROLL_ANGLE_MIN = -600;
export const ROLL_ANGLE_MAX = 600;
export const ROLL_POWER_MIN = 1;
export const ROLL_POWER_MAX = 100;
export const ROLL_HOOK_MAX = 3;

export type Roll = { x: number; a: number; p: number; h: number };

const INT = "(0|-?[1-9][0-9]{0,2})";
export const ROLL_TOKEN_PATTERN = new RegExp(`^x${INT}a${INT}p([1-9][0-9]?|100)h(0|-?[1-3])$`);
/** Longest token: x-400a-600p100h-3. */
export const ROLL_TOKEN_MAX_LENGTH = 17;

export function isRoll(r: Roll): boolean {
  return (
    Number.isInteger(r.x) &&
    Number.isInteger(r.a) &&
    Number.isInteger(r.p) &&
    Number.isInteger(r.h) &&
    r.x >= ROLL_X_MIN &&
    r.x <= ROLL_X_MAX &&
    r.a >= ROLL_ANGLE_MIN &&
    r.a <= ROLL_ANGLE_MAX &&
    r.p >= ROLL_POWER_MIN &&
    r.p <= ROLL_POWER_MAX &&
    r.h >= -ROLL_HOOK_MAX &&
    r.h <= ROLL_HOOK_MAX
  );
}

/** "-0" is never written: zero is "0". */
function int(n: number): string {
  return n === 0 ? "0" : String(n);
}

export function formatRoll(r: Roll): string {
  return `x${int(r.x)}a${int(r.a)}p${r.p}h${int(r.h)}`;
}

/** One token as a throw, or null if it isn't exactly one well-formed, in-range token. */
export function parseRoll(token: string): Roll | null {
  if (typeof token !== "string" || token.length > ROLL_TOKEN_MAX_LENGTH) return null;
  const m = ROLL_TOKEN_PATTERN.exec(token);
  if (!m) return null;
  const r = { x: Number(m[1]), a: Number(m[2]), p: Number(m[3]), h: Number(m[4]) };
  return isRoll(r) ? r : null;
}

/** A space-separated list of throws, or null if any token is malformed (an empty string is an empty list). */
export function parseRolls(text: string, max: number): Roll[] | null {
  if (typeof text !== "string") return null;
  if (text === "") return [];
  const tokens = text.split(" ");
  if (tokens.length > max) return null;
  const out: Roll[] = [];
  for (const t of tokens) {
    const r = parseRoll(t);
    if (!r) return null;
    out.push(r);
  }
  return out;
}

export function formatRolls(rolls: readonly Roll[]): string {
  return rolls.map(formatRoll).join(" ");
}
