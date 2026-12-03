// Deterministic trigonometry for the cue games (Pool and Snooker, Games hub Phase 5), pure and client-safe.
// The physics (physics.ts) must give exactly the same result in every browser and on the server, because the server
// replays a player's shots to check a solo clear and referees every shot of a shared match. IEEE 754 guarantees
// correctly rounded + - * / and Math.sqrt in every JavaScript engine (and JavaScript never fuses a multiply-add), but
// NOT Math.sin / Math.cos / Math.atan2 / Math.hypot / Math.exp / Math.pow, whose last bits differ between engines and
// versions. So everything the simulation and the computer opponent need is built here from + - * / and sqrt only:
// - a shot's direction comes from an INTEGER angle (hundredths of a degree), reduced in integers to [0, 45 degrees]
//   and evaluated with fixed Taylor polynomials;
// - the computer opponent's aiming uses detAtan2 (argument halving + a fixed series) and rounds to the same integer
//   units, so a tiny difference could never reach the shot anyway, and there is none.
// Tests: det-math.test.ts (accuracy against Math.*, symmetry, and fixed expected bits).

/** Angle units per full turn: hundredths of a degree. A shot's angle is an integer in [0, ANGLE_UNITS). */
export const ANGLE_UNITS = 36000;
const QUARTER = ANGLE_UNITS / 4;
const EIGHTH = ANGLE_UNITS / 8;
export const PI = 3.141592653589793;
const RAD_PER_UNIT = PI / (ANGLE_UNITS / 2);

/** sin(x) for |x| <= pi/4: Taylor to x^17 (error far below one double ulp there). */
function sinSmall(x: number): number {
  const x2 = x * x;
  let term = x;
  let sum = x;
  for (let n = 1; n <= 8; n++) {
    term = (-term * x2) / ((2 * n) * (2 * n + 1));
    sum += term;
  }
  return sum;
}

/** cos(x) for |x| <= pi/4: Taylor to x^16. */
function cosSmall(x: number): number {
  const x2 = x * x;
  let term = 1;
  let sum = 1;
  for (let n = 1; n <= 8; n++) {
    term = (-term * x2) / ((2 * n - 1) * (2 * n));
    sum += term;
  }
  return sum;
}

/** An angle in units wrapped into [0, ANGLE_UNITS) (integers only). */
export function wrapUnits(units: number): number {
  const u = Math.trunc(units) % ANGLE_UNITS;
  return u < 0 ? u + ANGLE_UNITS : u;
}

/** The unit vector of an integer angle (0 = +x, counter-clockwise towards +y), deterministic in every engine. */
export function unitVector(units: number): { x: number; y: number } {
  const u = wrapUnits(units);
  const quadrant = Math.floor(u / QUARTER);
  const r = u - quadrant * QUARTER; // 0 .. 8999
  let s: number;
  let c: number;
  if (r <= EIGHTH) {
    const x = r * RAD_PER_UNIT;
    s = sinSmall(x);
    c = cosSmall(x);
  } else {
    const x = (QUARTER - r) * RAD_PER_UNIT;
    s = cosSmall(x);
    c = sinSmall(x);
  }
  switch (quadrant) {
    case 0:
      return { x: c, y: s };
    case 1:
      return { x: -s, y: c };
    case 2:
      return { x: -c, y: -s };
    default:
      return { x: s, y: -c };
  }
}

/** atan(z) for 0 <= z <= 1, by two argument halvings (tan(a/2) = z / (1 + sqrt(1 + z^2))) and a series. */
function atanUnit(z: number): number {
  let t = z / (1 + Math.sqrt(1 + z * z));
  t = t / (1 + Math.sqrt(1 + t * t));
  // |t| <= tan(pi/16) ~ 0.199: the alternating series to t^25 is far below one ulp.
  const t2 = t * t;
  let term = t;
  let sum = t;
  for (let n = 1; n <= 12; n++) {
    term = -term * t2;
    sum += term / (2 * n + 1);
  }
  return 4 * sum;
}

/** atan2(y, x) in radians, (-pi, pi], from + - * / and sqrt only. */
export function detAtan2(y: number, x: number): number {
  if (x === 0 && y === 0) return 0;
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const a = ay <= ax ? atanUnit(ay / ax) : PI / 2 - atanUnit(ax / ay);
  const withX = x < 0 ? PI - a : a;
  return y < 0 ? -withX : withX;
}

/** The integer angle (units) pointing along (x, y), rounded to the nearest unit. */
export function unitsOf(x: number, y: number): number {
  return wrapUnits(Math.round(detAtan2(y, x) / RAD_PER_UNIT));
}
