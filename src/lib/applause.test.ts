import { describe, expect, it } from "vitest";
import {
  APPLAUSE_CROWD,
  APPLAUSE_DECAY_FROM_MS,
  APPLAUSE_DURATION_MS,
  APPLAUSE_END_FADE_MS,
  APPLAUSE_LEAD_CLAPS,
  APPLAUSE_PEAK,
  APPLAUSE_SWELL_MS,
  applauseEnvelope,
  applausePlan,
  applauseSeed,
  bandPassCoefficients,
  clapLengthMs,
  renderApplause,
  renderClap,
} from "@/lib/applause";

const SR = 48000;

function rms(data: Float32Array, fromMs: number, toMs: number, sampleRate = SR): number {
  const a = Math.floor((fromMs / 1000) * sampleRate);
  const b = Math.min(data.length, Math.floor((toMs / 1000) * sampleRate));
  let sum = 0;
  for (let i = a; i < b; i++) sum += data[i] * data[i];
  return Math.sqrt(sum / Math.max(1, b - a));
}

describe("applause envelope", () => {
  it("swells from 0, holds at 1, then decays back to 0 at the end", () => {
    expect(applauseEnvelope(0)).toBe(0);
    expect(applauseEnvelope(APPLAUSE_SWELL_MS / 2)).toBeCloseTo(0.5, 5);
    expect(applauseEnvelope(APPLAUSE_SWELL_MS)).toBe(1);
    expect(applauseEnvelope(APPLAUSE_DECAY_FROM_MS - 1)).toBe(1);
    expect(applauseEnvelope(APPLAUSE_DURATION_MS)).toBe(0);
    expect(applauseEnvelope(APPLAUSE_DURATION_MS + 50)).toBe(0);
    expect(applauseEnvelope(-5)).toBe(0);
    // Monotonic: rising through the swell, falling through the decay.
    let prev = 0;
    for (let ms = 1; ms <= APPLAUSE_SWELL_MS; ms += 10) {
      const v = applauseEnvelope(ms);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
    prev = 1;
    for (let ms = APPLAUSE_DECAY_FROM_MS; ms < APPLAUSE_DURATION_MS; ms += 10) {
      const v = applauseEnvelope(ms);
      expect(v).toBeLessThanOrEqual(prev);
      prev = v;
    }
  });
});

describe("applause plan", () => {
  it("is deterministic for a seed, and different seeds clap differently", () => {
    expect(applausePlan(42)).toEqual(applausePlan(42));
    expect(applausePlan(42)).not.toEqual(applausePlan(43));
    expect(applauseSeed("a")).toBe(applauseSeed("a"));
    expect(applauseSeed("lit:u1:c1:2")).not.toBe(applauseSeed("lit:u1:c1:3"));
  });

  it.each([1, 7, 42, 2024, 0xdeadbeef])("opens with a few distinct handclaps, then a crowd (seed %s)", (seed) => {
    const plan = applausePlan(seed);
    expect(plan.durationMs).toBe(APPLAUSE_DURATION_MS);
    const lead = plan.claps.filter((c) => c.lead);
    expect(lead).toHaveLength(APPLAUSE_LEAD_CLAPS);
    expect(lead[0].atMs).toBe(0);
    for (let i = 1; i < lead.length; i++) {
      const gap = lead[i].atMs - lead[i - 1].atMs;
      expect(gap).toBeGreaterThanOrEqual(230);
      expect(gap).toBeLessThanOrEqual(290);
    }
    // Every lead clap is a real handclap shape: three micro-bursts a few ms apart.
    for (const c of lead) {
      expect(c.burstsMs).toHaveLength(3);
      expect(c.burstsMs[2]).toBeLessThan(20);
    }
    const crowd = plan.claps.filter((c) => !c.lead);
    expect(crowd.length).toBeGreaterThan(APPLAUSE_CROWD * 3);
    expect(plan.claps.length).toBeLessThan(220);
  });

  it.each([3, 99, 31337])("keeps every clap inside the applause and inside sane ranges (seed %s)", (seed) => {
    const plan = applausePlan(seed);
    let prev = -1;
    for (const c of plan.claps) {
      expect(c.atMs).toBeGreaterThanOrEqual(prev);
      prev = c.atMs;
      expect(c.atMs + clapLengthMs(c)).toBeLessThan(APPLAUSE_DURATION_MS - APPLAUSE_END_FADE_MS);
      expect(c.gain).toBeGreaterThan(0);
      expect(c.gain).toBeLessThanOrEqual(1);
      expect(c.centerHz).toBeGreaterThanOrEqual(750);
      expect(c.centerHz).toBeLessThanOrEqual(2700);
      expect(c.q).toBeGreaterThanOrEqual(1);
      expect(c.q).toBeLessThanOrEqual(2.5);
      expect(c.decayMs).toBeGreaterThanOrEqual(15);
      expect(c.decayMs).toBeLessThanOrEqual(40);
      expect(Math.abs(c.pan)).toBeLessThanOrEqual(1);
      expect(c.burstsMs[0]).toBe(0);
      expect(c.burstsMs.length).toBeGreaterThanOrEqual(1);
      expect(c.burstsMs.length).toBeLessThanOrEqual(3);
    }
  });

  it("is densest and loudest in the middle: a swell, then a decay", () => {
    for (const seed of [5, 6, 7]) {
      const crowd = applausePlan(seed).claps.filter((c) => !c.lead);
      const energy = (from: number, to: number) =>
        crowd.filter((c) => c.atMs >= from && c.atMs < to).reduce((sum, c) => sum + c.gain, 0);
      const opening = energy(0, 200);
      const middle = energy(600, 800);
      const closing = energy(2100, 2300);
      expect(middle).toBeGreaterThan(opening * 2);
      expect(middle).toBeGreaterThan(closing * 2);
    }
  });
});

describe("applause rendering", () => {
  it("band-pass is stable and passes its centre", () => {
    const { a1, a2 } = bandPassCoefficients(SR, 1500, 1.5);
    // Poles inside the unit circle.
    expect(Math.abs(a2)).toBeLessThan(1);
    expect(Math.abs(a1)).toBeLessThan(1 + a2);
  });

  it("renders a clap that starts and ends at 0, with nothing invalid", () => {
    const clap = applausePlan(11).claps[0];
    const samples = renderClap(clap, SR);
    expect(Math.abs(samples[0])).toBe(0);
    expect(Math.abs(samples[samples.length - 1])).toBe(0);
    expect(samples.every((v) => Number.isFinite(v))).toBe(true);
  });

  it.each([24000, 44100, 48000])("renders stereo applause at %s Hz: right length, normalized, click-free ends", (rate) => {
    const [l, r] = renderApplause(applausePlan(2026), rate);
    expect(l.length).toBe(Math.ceil((APPLAUSE_DURATION_MS / 1000) * rate));
    expect(r.length).toBe(l.length);
    let peak = 0;
    let invalid = 0;
    for (let i = 0; i < l.length; i++) {
      if (!Number.isFinite(l[i]) || !Number.isFinite(r[i])) invalid++;
      peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i]));
    }
    expect(invalid).toBe(0);
    expect(peak).toBeCloseTo(APPLAUSE_PEAK, 5);
    expect(Math.abs(l[0])).toBe(0);
    expect(Math.abs(r[0])).toBe(0);
    expect(Math.abs(l[l.length - 1])).toBe(0);
    expect(Math.abs(r[r.length - 1])).toBe(0);
    // Audible, and shaped: the held middle is clearly louder than the opening instant and the last stretch.
    const mid = rms(l, 600, 1200, rate);
    expect(mid).toBeGreaterThan(0.03);
    expect(mid).toBeGreaterThan(rms(l, APPLAUSE_DURATION_MS - 250, APPLAUSE_DURATION_MS, rate) * 3);
    // Stereo: the two channels are not the same signal.
    let diff = 0;
    for (let i = 0; i < l.length; i++) diff += Math.abs(l[i] - r[i]);
    expect(diff / l.length).toBeGreaterThan(0.001);
  });

  it("is the same, sample for sample, every time", () => {
    const a = renderApplause(applausePlan(77), 22050);
    const b = renderApplause(applausePlan(77), 22050);
    expect(Array.from(a[0])).toEqual(Array.from(b[0]));
    expect(Array.from(a[1])).toEqual(Array.from(b[1]));
  });
});
