// Fixed-point maths for Ghost Racing (Games hub Phase 8), pure and client-safe.
// The car simulation (sim.ts) must give exactly the same result in every browser and on the server: the server replays
// a run's recorded inputs to check a clear and every shared ghost before it is saved, and a ghost IS a recorded input
// stream replayed through the same simulation. So, like the cue games' det-math.ts, nothing here uses Math.sin /
// Math.cos / Math.atan2 / Math.hypot / Math.exp / Math.pow (their last bits differ between JavaScript engines):
// - positions and speeds are INTEGERS (UNITS_PER_M units per metre; speeds in units per tick), and every tick ends with
//   whole numbers (Math.trunc), so an engine could only ever differ if + - * / did, which IEEE 754 forbids;
// - a heading is an INTEGER (HEADING_UNITS per full turn) and its sine / cosine come from a fixed integer table built
//   once from Taylor polynomials (+ - * / only), rounded to whole numbers;
// - Math.sqrt is correctly rounded in every engine (IEEE 754), so it is allowed where noted (track building only).
// Tests: sim.test.ts (pinned table bits and checksums).

/** Position units per metre (so a position is an integer; 1 unit ~ 0.015 mm). */
export const UNITS_PER_M = 65536;
/** Simulation ticks per second: time in a run IS this integer tick counter, never a clock. */
export const TICKS_PER_SECOND = 60;
/** Heading units per full turn (an integer in [0, HEADING_UNITS)). 0 = +x, growing towards +y (clockwise on a y-down map). */
export const HEADING_UNITS = 65536;
/** Entries in the trig table (one per 16 heading units). */
export const TRIG_STEPS = 4096;
/** Trig table scale: sin/cos are integers in [-TRIG_ONE, TRIG_ONE]. */
export const TRIG_ONE = 16384;

const PI = 3.141592653589793;

/** sin(x) for |x| <= pi/4: Taylor to x^17 (far below one table step). */
function sinSmall(x: number): number {
  const x2 = x * x;
  let term = x;
  let sum = x;
  for (let n = 1; n <= 8; n++) {
    term = (-term * x2) / (2 * n * (2 * n + 1));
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

function buildSinTable(): Int32Array {
  const table = new Int32Array(TRIG_STEPS);
  const quarter = TRIG_STEPS / 4;
  const eighth = TRIG_STEPS / 8;
  const radPerStep = (2 * PI) / TRIG_STEPS;
  for (let i = 0; i < TRIG_STEPS; i++) {
    const q = Math.floor(i / quarter);
    const r = i - q * quarter;
    // sin and cos of r steps within the quadrant, from the series nearest to 0.
    const s = r <= eighth ? sinSmall(r * radPerStep) : cosSmall((quarter - r) * radPerStep);
    const c = r <= eighth ? cosSmall(r * radPerStep) : sinSmall((quarter - r) * radPerStep);
    const value = q === 0 ? s : q === 1 ? c : q === 2 ? -s : -c;
    table[i] = Math.round(value * TRIG_ONE);
  }
  return table;
}

const SIN = buildSinTable();

/** A heading wrapped into [0, HEADING_UNITS) (integers only). */
export function wrapHeading(h: number): number {
  const w = Math.trunc(h) % HEADING_UNITS;
  return w < 0 ? w + HEADING_UNITS : w;
}

/** sin of a heading, as an integer in [-TRIG_ONE, TRIG_ONE]. */
export function isin(h: number): number {
  return SIN[(wrapHeading(h) >> 4) & (TRIG_STEPS - 1)];
}

/** cos of a heading, as an integer in [-TRIG_ONE, TRIG_ONE]. */
export function icos(h: number): number {
  return SIN[((wrapHeading(h) >> 4) + TRIG_STEPS / 4) & (TRIG_STEPS - 1)];
}

/** The signed shortest turn from heading `from` to heading `to`, in (-HEADING_UNITS/2, HEADING_UNITS/2]. */
export function headingDelta(from: number, to: number): number {
  let d = wrapHeading(to - from);
  if (d > HEADING_UNITS / 2) d -= HEADING_UNITS;
  return d;
}

/** A sum of the table, pinned in a test so any change to the table (or an engine difference) shows. */
export function trigTableChecksum(): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < TRIG_STEPS; i++) {
    h ^= SIN[i] & 0xffff;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Metres to units (rounded). */
export function metres(m: number): number {
  return Math.round(m * UNITS_PER_M);
}

/** Metres per second to units per tick (rounded). */
export function mps(v: number): number {
  return Math.round((v * UNITS_PER_M) / TICKS_PER_SECOND);
}
