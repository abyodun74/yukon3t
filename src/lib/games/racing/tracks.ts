// The three Ghost Racing tracks (Games hub Phase 8), pure and client-safe. Each is ORIGINAL: a closed loop drawn here
// from a handful of control points (metres), not a copy of any real circuit.
// - Harbour Loop (Beginner): oval-ish, two long straights joined by wide bends and one gentle kink.
// - Quarry Switchback (Intermediate): a chicane on the main straight, two hairpins and a sweeper.
// - Lantern Gardens (Expert): technical, with a tight sequence of esses, a hairpin and a pair of square corners.
// Decision (documented in CLAUDE.md and the FAQ): ONE TRACK PER LEVEL, so each level is a genuinely different drive, and
// each level's computer ghost drives at that level's own pace with that level's own mistakes (ai.ts).
//
// Building a track is deterministic (the server and every browser must get the very same integers): a closed
// Catmull-Rom curve through the control points, sampled densely, then resampled every SAMPLE_M metres along its length,
// using + - * / and Math.sqrt only (both correctly rounded in every engine, IEEE 754) and rounded to integer units; the
// direction of each segment comes from detAtan2 (cue/det-math.ts: + - * / and sqrt only), rounded to integer heading
// units. Everything the simulation reads (points, segment vectors, lengths, headings, widths, checkpoints) is an integer.
// The computer's speed profile (targetSpeed) is built the same way from each segment's bend.
// Tests: tracks.test.ts (geometry, separation so no part of a track can be reached through a wall from another, checkpoint
// order, pinned checksums).

import { detAtan2 } from "@/lib/games/cue/det-math";
import { HEADING_UNITS, UNITS_PER_M, TICKS_PER_SECOND, headingDelta, metres, wrapHeading } from "@/lib/games/racing/fixed";

export const TRACK_KEYS = ["harbour", "quarry", "lantern"] as const;
export type TrackKey = (typeof TRACK_KEYS)[number];

export function isTrackKey(value: unknown): value is TrackKey {
  return typeof value === "string" && (TRACK_KEYS as readonly string[]).includes(value);
}

/** Centre-line samples are this far apart (metres). */
export const SAMPLE_M = 3;
/** Half the road's width, the kerb beyond it, and the run-off (grass) up to the barrier, metres. */
export const ROAD_HALF_M = 6;
export const KERB_M = 1.2;
export const RUNOFF_M = 5;
/** Checkpoints per lap, the finish line included (it is checkpoint 0, at segment 0). */
export const CHECKPOINTS_PER_LAP = 8;

/** The computer's cornering grip and braking for its speed profile (m/s^2), a little under the car's real limits. */
const PROFILE_LATERAL = 20;
const PROFILE_BRAKE = 15;
/** Top speed used for the profile (m/s); the car's own top speed is in sim.ts. */
const PROFILE_TOP = 46;

type TrackSpec = { key: TrackKey; laps: number; controls: readonly (readonly [number, number])[] };

const SPECS: Record<TrackKey, TrackSpec> = {
  harbour: {
    key: "harbour",
    laps: 3,
    controls: [
      [0, 0],
      [70, -3],
      [140, 0],
      [186, 14],
      [210, 50],
      [204, 92],
      [170, 118],
      [120, 126],
      [70, 116],
      [20, 124],
      [-30, 112],
      [-58, 78],
      [-58, 36],
      [-36, 8],
    ],
  },
  quarry: {
    key: "quarry",
    laps: 2,
    controls: [
      [0, 0],
      [80, 0],
      [150, 0],
      [178, 8],
      [196, -6],
      [222, 0],
      [300, 0],
      [340, 8],
      [356, 36],
      [340, 64],
      [300, 72],
      [240, 72],
      [196, 82],
      [176, 112],
      [150, 138],
      [100, 140],
      [50, 140],
      [12, 150],
      [-10, 178],
      [-40, 182],
      [-56, 156],
      [-50, 110],
      [-56, 60],
      [-44, 18],
    ],
  },
  lantern: {
    key: "lantern",
    laps: 2,
    controls: [
      [0, 0],
      [60, 0],
      [100, 4],
      [124, 24],
      [150, 32],
      [176, 20],
      [200, 30],
      [222, 52],
      [218, 82],
      [194, 92],
      [170, 84],
      [146, 92],
      [138, 120],
      [150, 148],
      [150, 176],
      [126, 194],
      [96, 186],
      [86, 156],
      [62, 140],
      [30, 150],
      [0, 150],
      [-30, 146],
      [-50, 120],
      [-46, 90],
      [-62, 62],
      [-58, 30],
      [-34, 6],
    ],
  },
};

export type CornerKind = "hairpin" | "tight" | "bend";
export type Corner = { seg: number; dir: "left" | "right"; kind: CornerKind };

export type Track = {
  key: TrackKey;
  laps: number;
  /** Number of centre-line points = number of segments (segment i runs from point i to point i+1, wrapping). */
  n: number;
  /** Centre-line points (units). */
  px: Int32Array;
  py: Int32Array;
  /** Segment vectors, lengths (units) and directions (heading units). */
  dx: Int32Array;
  dy: Int32Array;
  len: Int32Array;
  heading: Int32Array;
  /** Lateral distances from the centre line (units): road edge, kerb's outer edge, and where the car meets the barrier. */
  roadHalf: number;
  kerbOuter: number;
  barrier: number;
  /** Segment index of each checkpoint, in order; [0] is the finish line. */
  checkpoints: number[];
  /** The computer's target speed on each segment (units per tick), before its level's pace factor. */
  targetSpeed: Int32Array;
  /** Bends, for the assisted run's announcements. */
  corners: Corner[];
  /** Length of one lap in metres (rounded), for display. */
  lapMetres: number;
};

/** Closed Catmull-Rom through the control points, densely sampled (metres, doubles). */
function denseLoop(controls: readonly (readonly [number, number])[]): [number, number][] {
  const n = controls.length;
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const p0 = controls[(i - 1 + n) % n];
    const p1 = controls[i];
    const p2 = controls[(i + 1) % n];
    const p3 = controls[(i + 2) % n];
    const steps = 40;
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const x = 0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y = 0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      out.push([x, y]);
    }
  }
  return out;
}

/** Resamples a closed polyline every `step` metres along its length. */
function resample(points: [number, number][], step: number): [number, number][] {
  const n = points.length;
  let total = 0;
  const seg: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const l = Math.sqrt((b[0] - a[0]) * (b[0] - a[0]) + (b[1] - a[1]) * (b[1] - a[1]));
    seg.push(l);
    total += l;
  }
  const count = Math.round(total / step);
  const spacing = total / count;
  const out: [number, number][] = [];
  let i = 0;
  let walked = 0;
  for (let k = 0; k < count; k++) {
    const target = k * spacing;
    while (walked + seg[i] < target) {
      walked += seg[i];
      i++;
    }
    const a = points[i];
    const b = points[(i + 1) % n];
    const t = seg[i] === 0 ? 0 : (target - walked) / seg[i];
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

const RAD_TO_HEADING = HEADING_UNITS / (2 * 3.141592653589793);

function buildTrack(spec: TrackSpec): Track {
  const pts = resample(denseLoop(spec.controls), SAMPLE_M);
  const n = pts.length;
  const px = new Int32Array(n);
  const py = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    px[i] = metres(pts[i][0]);
    py[i] = metres(pts[i][1]);
  }
  const dx = new Int32Array(n);
  const dy = new Int32Array(n);
  const len = new Int32Array(n);
  const heading = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    dx[i] = px[j] - px[i];
    dy[i] = py[j] - py[i];
    len[i] = Math.max(1, Math.round(Math.sqrt(dx[i] * dx[i] + dy[i] * dy[i])));
    heading[i] = wrapHeading(Math.round(detAtan2(dy[i], dx[i]) * RAD_TO_HEADING));
  }

  // Speed profile: each segment's bend over a window of +-3 segments gives a radius, a cornering speed from it, then a
  // backward braking pass (twice round the loop, so the bends just after the finish are seen too).
  const turn = new Float64Array(n);
  for (let i = 0; i < n; i++) turn[i] = headingDelta(heading[(i - 1 + n) % n], heading[i]);
  const speed = new Float64Array(n);
  const window = 3;
  const smoothTurn = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = -window; k <= window; k++) sum += turn[(i + k + n) % n];
    smoothTurn[i] = sum;
    const angle = Math.abs(sum) / RAD_TO_HEADING;
    const arc = (2 * window + 1) * SAMPLE_M;
    const radius = angle < 1e-6 ? 1e9 : arc / angle;
    speed[i] = Math.min(PROFILE_TOP, Math.sqrt(PROFILE_LATERAL * radius));
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let i = n - 1; i >= 0; i--) {
      const next = speed[(i + 1) % n];
      const reach = Math.sqrt(next * next + 2 * PROFILE_BRAKE * (len[i] / UNITS_PER_M));
      if (reach < speed[i]) speed[i] = reach;
    }
  }
  const targetSpeed = new Int32Array(n);
  for (let i = 0; i < n; i++) targetSpeed[i] = Math.round((speed[i] * UNITS_PER_M) / TICKS_PER_SECOND);

  // Bends for announcements: runs whose smoothed turn passes a threshold, named by their tightest radius.
  const corners: Corner[] = [];
  const threshold = 0.18 * RAD_TO_HEADING; // ~10 degrees over the window
  let i = 0;
  while (i < n) {
    if (Math.abs(smoothTurn[i]) < threshold) {
      i++;
      continue;
    }
    const sign = Math.sign(smoothTurn[i]);
    let peak = 0;
    const start = i;
    while (i < n && Math.sign(smoothTurn[i]) === sign && Math.abs(smoothTurn[i]) >= threshold) {
      peak = Math.max(peak, Math.abs(smoothTurn[i]));
      i++;
    }
    const radius = ((2 * window + 1) * SAMPLE_M) / (peak / RAD_TO_HEADING);
    const kind: CornerKind = radius < 22 ? "hairpin" : radius < 45 ? "tight" : "bend";
    corners.push({ seg: start, dir: sign > 0 ? "right" : "left", kind });
  }

  const checkpoints: number[] = [];
  for (let c = 0; c < CHECKPOINTS_PER_LAP; c++) checkpoints.push(Math.floor((c * n) / CHECKPOINTS_PER_LAP));
  let lapLen = 0;
  for (let k = 0; k < n; k++) lapLen += len[k];

  return {
    key: spec.key,
    laps: spec.laps,
    n,
    px,
    py,
    dx,
    dy,
    len,
    heading,
    roadHalf: metres(ROAD_HALF_M),
    kerbOuter: metres(ROAD_HALF_M + KERB_M),
    barrier: metres(ROAD_HALF_M + KERB_M + RUNOFF_M),
    checkpoints,
    targetSpeed,
    corners,
    lapMetres: Math.round(lapLen / UNITS_PER_M),
  };
}

const BUILT = new Map<TrackKey, Track>();

/** The built track (cached; built the same way everywhere). */
export function getTrack(key: TrackKey): Track {
  let track = BUILT.get(key);
  if (!track) {
    track = buildTrack(SPECS[key]);
    BUILT.set(key, track);
  }
  return track;
}

/** A stable hash of everything the simulation reads from a track, pinned in a test. */
export function trackChecksum(track: Track): number {
  let h = 0x811c9dc5;
  const mix = (v: number) => {
    h ^= v & 0xffff;
    h = Math.imul(h, 0x01000193);
    h ^= (v >>> 16) & 0xffff;
    h = Math.imul(h, 0x01000193);
  };
  for (let i = 0; i < track.n; i++) {
    mix(track.px[i]);
    mix(track.py[i]);
    mix(track.len[i]);
    mix(track.heading[i]);
    mix(track.targetSpeed[i]);
  }
  for (const c of track.checkpoints) mix(c);
  return h >>> 0;
}
