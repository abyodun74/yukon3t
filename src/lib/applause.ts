// The level-unlock applause (src/lib/level-celebration.ts), synthesized in code: no samples, no recordings, no files,
// no network. Pure and deterministic: the same seed gives the same plan and the same samples on every device, so it
// is unit-tested here (applause.test.ts) and only played by src/lib/celebration-sound.ts.
//
// How it sounds: a small crowd clapping. A few distinct handclaps open it (one "front row" clapper), then a crowd of
// clappers joins in a short swell, holds for a moment and thins out in a decay. Each clap is a burst of seeded noise
// through its own band-pass (a clapper's hand size sets the centre), shaped like a real handclap: two or three
// micro-bursts a few milliseconds apart (the palms meeting unevenly) and a short ringing tail, panned to a seat in the
// room. Under it, a quiet band-passed noise bed follows the same envelope (the claps too far away to hear one by one).
// The finished stereo buffer is normalized to APPLAUSE_PEAK, starts and ends at exactly 0 (no clicks) and lasts
// APPLAUSE_DURATION_MS.

/** Total length of the applause, ms. */
export const APPLAUSE_DURATION_MS = 2600;
/** Where the crowd's swell reaches full level, ms. */
export const APPLAUSE_SWELL_MS = 450;
/** Where the crowd starts to thin out, ms. */
export const APPLAUSE_DECAY_FROM_MS = 1250;
/** The finished buffer's peak (about -6 dBFS): clearly audible, far from clipping, quieter than the gift scores. */
export const APPLAUSE_PEAK = 0.5;
/** Clappers in the crowd (besides the front-row one). */
export const APPLAUSE_CROWD = 14;
/** The distinct opening handclaps of the front-row clapper. */
export const APPLAUSE_LEAD_CLAPS = 3;
/**
 * The rate the applause is rendered at (the audio context resamples it). Its content is band-passed under ~5 kHz, so
 * 24 kHz loses nothing audible on a phone and halves the rendering work on the main thread.
 */
export const APPLAUSE_RENDER_RATE = 24000;
/** Fade applied to the last samples, so the buffer always ends at 0. */
export const APPLAUSE_END_FADE_MS = 30;

export type Clap = {
  /** When the clap starts, ms from the start. */
  atMs: number;
  /** Peak level before normalization, 0..1. */
  gain: number;
  /** Band-pass centre, Hz (a clapper's hand size). */
  centerHz: number;
  /** Band-pass Q (how hollow the clap sounds). */
  q: number;
  /** The tail's decay time constant, ms. */
  decayMs: number;
  /** Stereo position, -1 (left) .. 1 (right). */
  pan: number;
  /** Micro-bursts: offsets (ms) of the palms meeting, the last one carries the tail. */
  burstsMs: number[];
  /** The noise seed of this clap. */
  seed: number;
  /** One of the opening handclaps. */
  lead: boolean;
};

export type ApplausePlan = {
  durationMs: number;
  claps: Clap[];
  /** The noise bed's level at full swell (before normalization) and its band. */
  bed: { gain: number; centerHz: number; q: number; seed: number };
};

/** A small deterministic PRNG (mulberry32). */
export function applauseRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A stable 32-bit seed from any text (FNV-1a), e.g. a celebration's key, so each celebration claps a little differently. */
export function applauseSeed(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * The crowd's level at `ms`, 0..1: a smooth swell (raised cosine) to full by APPLAUSE_SWELL_MS, a hold, then a decay
 * (squared falling cosine, so it tails off rather than stopping) to 0 at the end.
 */
export function applauseEnvelope(ms: number, durationMs: number = APPLAUSE_DURATION_MS): number {
  if (ms <= 0 || ms >= durationMs) return 0;
  if (ms < APPLAUSE_SWELL_MS) return 0.5 - 0.5 * Math.cos((Math.PI * ms) / APPLAUSE_SWELL_MS);
  if (ms < APPLAUSE_DECAY_FROM_MS) return 1;
  const x = (ms - APPLAUSE_DECAY_FROM_MS) / (durationMs - APPLAUSE_DECAY_FROM_MS);
  const c = 0.5 + 0.5 * Math.cos(Math.PI * x);
  return c * c;
}

/** How long a clap rings (ms), from its last micro-burst: about six decay constants, after which it is inaudible. */
export function clapLengthMs(clap: Pick<Clap, "decayMs" | "burstsMs">): number {
  return clap.burstsMs[clap.burstsMs.length - 1] + clap.decayMs * 6 + 1;
}

function between(rand: () => number, lo: number, hi: number): number {
  return lo + (hi - lo) * rand();
}

function burstsFor(rand: () => number): number[] {
  const count = 1 + Math.floor(rand() * 3); // 1..3 palms meeting
  const out = [0];
  for (let i = 1; i < count; i++) out.push(out[i - 1] + between(rand, 5, 11));
  return out;
}

/** The applause's whole plan, from a seed. */
export function applausePlan(seed: number): ApplausePlan {
  const rand = applauseRandom(seed);
  const durationMs = APPLAUSE_DURATION_MS;
  const claps: Clap[] = [];
  const fits = (c: Clap) => c.atMs + clapLengthMs(c) < durationMs - APPLAUSE_END_FADE_MS;

  // The front-row clapper: a few distinct, slightly louder handclaps before the crowd swells, near the centre.
  const leadCenter = between(rand, 1300, 1700);
  let at = 0;
  for (let i = 0; i < APPLAUSE_LEAD_CLAPS; i++) {
    claps.push({
      atMs: at,
      gain: 1,
      centerHz: leadCenter * between(rand, 0.96, 1.04),
      q: between(rand, 1.6, 2.2),
      decayMs: between(rand, 26, 34),
      pan: between(rand, -0.15, 0.15),
      burstsMs: [0, between(rand, 6, 9), between(rand, 15, 19)],
      seed: (seed ^ (0x9e3779b9 * (i + 1))) >>> 0,
      lead: true,
    });
    at += between(rand, 230, 290);
  }

  // The crowd: each clapper has a seat (pan), a hand (band) and a tempo, joins during the swell and stops during the
  // decay; each clap is jittered and follows the envelope, so the claps are densest and loudest in the middle.
  for (let p = 0; p < APPLAUSE_CROWD; p++) {
    const pan = between(rand, -0.85, 0.85);
    const centerHz = between(rand, 850, 2500);
    const q = between(rand, 1.1, 2.4);
    const loudness = between(rand, 0.35, 0.9);
    const periodMs = 1000 / between(rand, 3.2, 5.4);
    const startMs = between(rand, 60, APPLAUSE_SWELL_MS);
    const stopMs = between(rand, APPLAUSE_DECAY_FROM_MS + 150, durationMs - 250);
    let t = startMs;
    let n = 0;
    while (t < stopMs) {
      const env = applauseEnvelope(t, durationMs);
      const clap: Clap = {
        atMs: t,
        gain: loudness * env * between(rand, 0.75, 1),
        centerHz: centerHz * between(rand, 0.94, 1.06),
        q,
        decayMs: between(rand, 16, 40),
        pan: Math.max(-1, Math.min(1, pan + between(rand, -0.05, 0.05))),
        burstsMs: burstsFor(rand),
        seed: (seed + 7919 * (p + 1) + 104729 * ++n) >>> 0,
        lead: false,
      };
      if (clap.gain > 0.02 && fits(clap)) claps.push(clap);
      t += periodMs * between(rand, 0.85, 1.15);
    }
  }

  claps.sort((a, b) => a.atMs - b.atMs || a.seed - b.seed);
  return {
    durationMs,
    claps,
    bed: { gain: 0.22, centerHz: between(rand, 1700, 2300), q: 0.7, seed: (seed ^ 0x5bd1e995) >>> 0 },
  };
}

/** RBJ band-pass (0 dB peak gain) coefficients, normalized by a0. */
export function bandPassCoefficients(sampleRate: number, centerHz: number, q: number) {
  const w0 = (2 * Math.PI * Math.min(centerHz, sampleRate * 0.45)) / sampleRate;
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: alpha / a0,
    b1: 0,
    b2: -alpha / a0,
    a1: (-2 * Math.cos(w0)) / a0,
    a2: (1 - alpha) / a0,
  };
}

function bandPass(input: Float32Array<ArrayBuffer>, sampleRate: number, centerHz: number, q: number): void {
  const { b0, b1, b2, a1, a2 } = bandPassCoefficients(sampleRate, centerHz, q);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x = input[i];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    input[i] = y;
  }
}

/** One clap's mono samples (noise through its band-pass, under its micro-burst envelope), starting at its atMs. */
export function renderClap(clap: Clap, sampleRate: number): Float32Array<ArrayBuffer> {
  const length = Math.max(1, Math.ceil((clapLengthMs(clap) / 1000) * sampleRate));
  const out = new Float32Array(length);
  const rand = applauseRandom(clap.seed);
  for (let i = 0; i < length; i++) out[i] = rand() * 2 - 1;
  bandPass(out, sampleRate, clap.centerHz, clap.q);
  const attack = 0.0006 * sampleRate; // 0.6 ms: a hard, but not clicking, onset
  const last = clap.burstsMs.length - 1;
  const env = new Float32Array(length);
  for (let b = 0; b <= last; b++) {
    const start = Math.round((clap.burstsMs[b] / 1000) * sampleRate);
    // Earlier micro-bursts are short slaps; the last one rings out with the clap's decay. The exponential decay is a
    // running product (one multiply per sample instead of an exp).
    const tau = ((b === last ? clap.decayMs : 2.2) / 1000) * sampleRate;
    const step = Math.exp(-1 / tau);
    let level = b === last ? 1 : 0.7;
    for (let i = start; i < length; i++) {
      const since = i - start;
      env[i] += since < attack ? (level * since) / attack : level;
      level *= step;
      if (level < 1e-6) break;
    }
  }
  for (let i = 0; i < length; i++) out[i] *= env[i];
  // The tail ends on exactly 0.
  const fade = Math.min(length, Math.ceil(0.002 * sampleRate));
  for (let i = 0; i < fade; i++) out[length - 1 - i] *= i / fade;
  return out;
}

/**
 * The applause as stereo samples at `sampleRate`, normalized to APPLAUSE_PEAK. Starts at 0 and ends at 0. About 1M
 * multiply-adds at 48 kHz: a few milliseconds on a phone.
 */
export function renderApplause(plan: ApplausePlan, sampleRate: number): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const length = Math.ceil((plan.durationMs / 1000) * sampleRate);
  const left = new Float32Array(length);
  const right = new Float32Array(length);

  // The bed: decorrelated noise per channel through one wide band, under the crowd's envelope.
  for (const [channel, data] of [left, right].entries()) {
    const rand = applauseRandom(plan.bed.seed + channel * 7907);
    const bed = new Float32Array(length);
    for (let i = 0; i < length; i++) bed[i] = rand() * 2 - 1;
    bandPass(bed, sampleRate, plan.bed.centerHz, plan.bed.q);
    for (let i = 0; i < length; i++) data[i] += bed[i] * plan.bed.gain * applauseEnvelope((i / sampleRate) * 1000, plan.durationMs);
  }

  for (const clap of plan.claps) {
    const samples = renderClap(clap, sampleRate);
    const start = Math.round((clap.atMs / 1000) * sampleRate);
    // Equal-power pan.
    const angle = ((clap.pan + 1) / 2) * (Math.PI / 2);
    const gl = Math.cos(angle) * clap.gain;
    const gr = Math.sin(angle) * clap.gain;
    for (let i = 0; i < samples.length && start + i < length; i++) {
      left[start + i] += samples[i] * gl;
      right[start + i] += samples[i] * gr;
    }
  }

  let peak = 0;
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  const scale = peak > 0 ? APPLAUSE_PEAK / peak : 0;
  const fade = Math.min(length, Math.ceil((APPLAUSE_END_FADE_MS / 1000) * sampleRate));
  for (let i = 0; i < length; i++) {
    const tail = length - 1 - i;
    const f = tail < fade ? tail / fade : 1;
    left[i] *= scale * f;
    right[i] *= scale * f;
  }
  left[0] = 0;
  right[0] = 0;
  return [left, right];
}
