// The computer's driving and its ghosts (Ghost Racing, Games hub Phase 8), pure and client-safe. The computer is a plain
// driving-line follower: every tick it looks a little way down the centre line (further the faster it goes), steers
// towards that point (pure pursuit, quantised to the same -3..3 steering a person has) and chooses the pedal from the
// track's speed profile (tracks.ts targetSpeed) times its level's pace. Its level also decides its MISTAKES: a few
// stretches per run where it lifts early, brakes too late (and runs wide) or drifts off its line, placed by the deal's
// seed (mulberry32 seeded with FNV-1a of "yukon3t.games.racing.ai:<seed>"). No clock, no Math.random: every choice is a
// function of the track, the level, the seed and the car's own state, so its ghost is the same everywhere.
// A computer ghost is exactly what a person's ghost is: the input stream it produced, replayed through sim.ts.
// Changing anything here that alters a choice changes every computer ghost: bump RACING_AI_VERSION.
// Tests: ai.test.ts (determinism, replay == live, strength order Beginner < Intermediate < Expert on every track, the
// Expert ghost can be finished ahead of).

import { hashString, seededRandom } from "@/lib/games/seeded";
import { HEADING_UNITS, TRIG_ONE, icos, isin } from "@/lib/games/racing/fixed";
import { RACING_MAX_TICKS, PEDAL_BRAKE, PEDAL_COAST, PEDAL_GAS, STEER_MAX, maxTurn, startState, stepCar, type CarState, type Pedal } from "@/lib/games/racing/sim";
import { encodeInputs, inputSymbol } from "@/lib/games/racing/inputs";
import type { Track } from "@/lib/games/racing/tracks";
import type { GameDifficulty } from "@/lib/games/progress";

export const RACING_AI_VERSION = 1;

const RAD_TO_HEADING = HEADING_UNITS / (2 * 3.141592653589793);

export type MistakeKind = "lift" | "late" | "wide";
export type Mistake = { lap: number; from: number; to: number; kind: MistakeKind; amount: number };

export type DriverParams = {
  /** Fraction (/1024) of the track's speed profile it aims for. */
  pace: number;
  mistakes: readonly Mistake[];
};

/** Each level's pace (/1024) and mistakes per run. */
export const AI_LEVELS: Readonly<Record<GameDifficulty, { pace: number; mistakes: number; scale: number }>> = {
  beginner: { pace: 810, mistakes: 6, scale: 1024 },
  intermediate: { pace: 895, mistakes: 3, scale: 700 },
  expert: { pace: 965, mistakes: 1, scale: 400 },
};

/** The assisted run's controller: the line at Intermediate pace, no mistakes. The board steers with it and the server
 *  recognises a run steered entirely by it (check.ts), so this must stay the one definition. */
export const ASSIST_DRIVER: DriverParams = { pace: 895, mistakes: [] };

/** The computer's mistakes for a level, a track and a deal's seed. */
export function mistakesFor(track: Track, level: GameDifficulty, seed: number): Mistake[] {
  const random = seededRandom(hashString(`yukon3t.games.racing.ai:${seed >>> 0}:${track.key}:${level}`));
  const { mistakes, scale } = AI_LEVELS[level];
  const out: Mistake[] = [];
  const kinds: MistakeKind[] = ["lift", "late", "wide"];
  for (let i = 0; i < mistakes; i++) {
    const lap = Math.floor(random() * track.laps);
    const from = Math.floor(random() * track.n);
    const length = 8 + Math.floor(random() * 22);
    const kind = kinds[Math.floor(random() * kinds.length)];
    // lift: pace multiplier (/1024) below 1; late: above 1; wide: lateral offset in units.
    const base = kind === "lift" ? 300 : kind === "late" ? 140 : 3 * 65536;
    const amount = Math.trunc((base * scale) / 1024);
    out.push({ lap, from, to: from + length, kind, amount });
  }
  return out;
}

export function driverFor(track: Track, level: GameDifficulty, seed: number): DriverParams {
  return { pace: AI_LEVELS[level].pace, mistakes: mistakesFor(track, level, seed) };
}

function activeMistake(track: Track, s: CarState, params: DriverParams): Mistake | null {
  for (const m of params.mistakes) {
    if (m.lap !== s.laps) continue;
    const rel = (s.seg - m.from + track.n) % track.n;
    if (rel <= m.to - m.from) return m;
  }
  return null;
}

/** The computer's input for this tick. */
export function driverInput(track: Track, s: CarState, params: DriverParams): { steer: number; pedal: Pedal } {
  const n = track.n;
  const mistake = activeMistake(track, s, params);
  let pace = params.pace;
  if (mistake?.kind === "lift") pace = Math.trunc((pace * (1024 - mistake.amount)) / 1024);
  if (mistake?.kind === "late") pace = Math.trunc((pace * (1024 + mistake.amount)) / 1024);
  const offset = mistake?.kind === "wide" ? mistake.amount : 0;

  // Steering: pure pursuit towards a point down the line.
  const look = 2 + Math.trunc(s.v / 9000);
  const t = (s.seg + look) % n;
  const len = track.len[t];
  const tx = track.px[t] + Math.trunc((offset * -track.dy[t]) / len) - s.x;
  const ty = track.py[t] + Math.trunc((offset * track.dx[t]) / len) - s.y;
  const c = icos(s.h);
  const sn = isin(s.h);
  const right = (-sn * tx + c * ty) / TRIG_ONE;
  const ahead = (c * tx + sn * ty) / TRIG_ONE;
  let steer: number;
  const available = maxTurn(s.v, s.onGrass);
  if (ahead <= 0) steer = right >= 0 ? STEER_MAX : -STEER_MAX;
  else if (available <= 0) steer = 0;
  else {
    const dist2 = tx * tx + ty * ty;
    const wanted = ((2 * right * s.v) / dist2) * RAD_TO_HEADING;
    steer = Math.round((wanted * STEER_MAX) / available);
    if (steer > STEER_MAX) steer = STEER_MAX;
    if (steer < -STEER_MAX) steer = -STEER_MAX;
  }

  // Pedal: the profile a little ahead, times its pace.
  const target = Math.trunc((track.targetSpeed[(s.seg + 2) % n] * pace) / 1024);
  let pedal: Pedal = PEDAL_COAST;
  if (s.v < target) pedal = PEDAL_GAS;
  else if (s.v > target + 250) pedal = PEDAL_BRAKE;
  return { steer, pedal };
}

export type DrivenRun = { stream: string; finishTicks: number | null; symbols: Uint8Array };

/** Drives a whole run with `params` and returns its input stream (the ghost) and finish. */
export function driveRun(track: Track, params: DriverParams, maxTicks: number = RACING_MAX_TICKS): DrivenRun {
  const s = startState(track);
  const symbols = new Uint8Array(maxTicks);
  let used = 0;
  while (s.finishTick === null && used < maxTicks) {
    const input = driverInput(track, s, params);
    symbols[used++] = inputSymbol(input.steer, input.pedal);
    stepCar(track, s, input.steer, input.pedal);
  }
  const out = symbols.slice(0, used);
  return { stream: encodeInputs(out), finishTicks: s.finishTick, symbols: out };
}

const CACHE = new Map<string, DrivenRun>();

/** The computer ghost of a level on a track for a deal's seed (cached: a handful of entries at most). */
export function computerGhost(track: Track, level: GameDifficulty, seed: number): DrivenRun {
  const key = `${track.key}:${level}:${seed >>> 0}`;
  let run = CACHE.get(key);
  if (!run) {
    run = driveRun(track, driverFor(track, level, seed));
    if (CACHE.size > 32) CACHE.delete(CACHE.keys().next().value!);
    CACHE.set(key, run);
  }
  return run;
}
