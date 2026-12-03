// The Penalty Shootout's goal sound and its "ohh" after a save or a miss (Games hub Phase 7), synthesized in code like
// the level-unlock applause (src/lib/applause.ts): no samples, no recordings, no files, no network. Pure and
// deterministic: the same seed gives the same samples on every device, so it is unit-tested (goal-sound.test.ts) and only
// played by src/lib/celebration-sound.ts (playCelebrationSound), under the applause's rules: the per-device mute, never
// during a call or another session or with the page hidden, unlocked only from the player's own tap. Reduced motion
// does not silence it (only the mute does), as for the applause.
//
// The goal: a short referee's whistle (a pea whistle: a ~2.9 kHz tone with a fast trill), then a crowd roar (two layers
// of band-passed seeded noise, a swell, a hold and a long decay, with a slow "wave" in its level), with the existing
// applause mixed in under it. The "ohh": a short, low, falling murmur of band-passed noise, much quieter.
// Both start and end at exactly 0 (no clicks) and are normalized to a fixed peak.

import { APPLAUSE_RENDER_RATE, applausePlan, applauseRandom, bandPassCoefficients, renderApplause } from "@/lib/applause";

/** Length of the goal sound, ms. */
export const GOAL_SOUND_MS = 3200;
/** The whistle at its start, ms. */
export const GOAL_WHISTLE_MS = 420;
/** The goal sound's peak (about -6 dBFS, like the applause). */
export const GOAL_SOUND_PEAK = 0.5;
/** Length and peak of the "ohh" after a save or a miss: short and much quieter. */
export const GROAN_SOUND_MS = 1100;
export const GROAN_SOUND_PEAK = 0.22;
/** Both render at the applause's rate (the context resamples it). */
export const GOAL_RENDER_RATE = APPLAUSE_RENDER_RATE;
const END_FADE_MS = 30;

function filtered(rand: () => number, length: number, sampleRate: number, centerHz: number, q: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(length);
  const { b0, b1, b2, a1, a2 } = bandPassCoefficients(sampleRate, centerHz, q);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < length; i++) {
    const x = rand() * 2 - 1;
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    out[i] = y;
  }
  return out;
}

/** The roar's level at `ms`: a raised-cosine swell to full by 350 ms, a hold to 1500 ms, a squared-cosine decay to 0. */
export function roarEnvelope(ms: number, durationMs: number = GOAL_SOUND_MS): number {
  const start = GOAL_WHISTLE_MS * 0.6;
  const t = ms - start;
  if (t <= 0 || ms >= durationMs) return 0;
  if (t < 350) return 0.5 - 0.5 * Math.cos((Math.PI * t) / 350);
  if (ms < 1500) return 1;
  const x = (ms - 1500) / (durationMs - 1500);
  const c = 0.5 + 0.5 * Math.cos(Math.PI * x);
  return c * c;
}

function normalize(left: Float32Array<ArrayBuffer>, right: Float32Array<ArrayBuffer>, peakTarget: number, sampleRate: number) {
  const length = left.length;
  let peak = 0;
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  const scale = peak > 0 ? peakTarget / peak : 0;
  const fade = Math.min(length, Math.ceil((END_FADE_MS / 1000) * sampleRate));
  for (let i = 0; i < length; i++) {
    const tail = length - 1 - i;
    const f = tail < fade ? tail / fade : 1;
    left[i] *= scale * f;
    right[i] *= scale * f;
  }
  left[0] = 0;
  right[0] = 0;
  left[length - 1] = 0;
  right[length - 1] = 0;
}

/** The goal sound for `seed` as stereo samples at `sampleRate`, normalized to GOAL_SOUND_PEAK. */
export function renderGoalSound(seed: number, sampleRate: number): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const length = Math.ceil((GOAL_SOUND_MS / 1000) * sampleRate);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const rand = applauseRandom(seed ^ 0x6a09e667);

  // The whistle: a trilled tone, three short blasts' worth of breath in one, with soft edges.
  const whistleLen = Math.min(length, Math.ceil((GOAL_WHISTLE_MS / 1000) * sampleRate));
  const base = 2800 + rand() * 200;
  let phase = 0;
  for (let i = 0; i < whistleLen; i++) {
    const t = i / sampleRate;
    const freq = base + 140 * Math.sin(2 * Math.PI * 27 * t);
    phase += (2 * Math.PI * freq) / sampleRate;
    const edge = Math.min(1, i / (0.012 * sampleRate), (whistleLen - i) / (0.03 * sampleRate));
    const flutter = 0.75 + 0.25 * Math.sin(2 * Math.PI * 27 * t + 1.3);
    const v = Math.sin(phase) * edge * flutter * 0.32;
    left[i] += v;
    right[i] += v;
  }

  // The roar: per channel, a low "voices" band and a brighter one, under the envelope and a slow wave.
  for (const [channel, data] of [left, right].entries()) {
    const r = applauseRandom(seed + 977 * (channel + 1));
    const low = filtered(r, length, sampleRate, 420 + 60 * channel, 0.8);
    const high = filtered(r, length, sampleRate, 1250 - 80 * channel, 0.9);
    const wavePhase = r() * Math.PI * 2;
    for (let i = 0; i < length; i++) {
      const ms = (i / sampleRate) * 1000;
      const env = roarEnvelope(ms);
      if (env === 0) continue;
      const wave = 0.85 + 0.15 * Math.sin(2 * Math.PI * 0.9 * (ms / 1000) + wavePhase);
      data[i] += (low[i] * 1.0 + high[i] * 0.55) * env * wave;
    }
  }

  // The applause under it, a little after the roar starts.
  const [al, ar] = renderApplause(applausePlan(seed), sampleRate);
  const offset = Math.round(0.35 * sampleRate);
  for (let i = 0; i < al.length && offset + i < length; i++) {
    left[offset + i] += al[i] * 0.7;
    right[offset + i] += ar[i] * 0.7;
  }

  normalize(left, right, GOAL_SOUND_PEAK, sampleRate);
  return [left, right];
}

/** The quiet "ohh" after a save or a miss, as stereo samples at `sampleRate`, normalized to GROAN_SOUND_PEAK. */
export function renderGroanSound(seed: number, sampleRate: number): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const length = Math.ceil((GROAN_SOUND_MS / 1000) * sampleRate);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  for (const [channel, data] of [left, right].entries()) {
    const r = applauseRandom((seed ^ 0x3c6ef372) + channel * 131);
    const voices = filtered(r, length, sampleRate, 330 + 30 * channel, 1.4);
    for (let i = 0; i < length; i++) {
      const x = i / length;
      // Rises quickly, then falls away (a sigh, not a cheer).
      const env = x < 0.12 ? 0.5 - 0.5 * Math.cos((Math.PI * x) / 0.12) : (1 - (x - 0.12) / 0.88) * (1 - (x - 0.12) / 0.88);
      data[i] = voices[i] * env;
    }
  }
  normalize(left, right, GROAN_SOUND_PEAK, sampleRate);
  return [left, right];
}
