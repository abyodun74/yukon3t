import { describe, expect, it } from "vitest";
import {
  GOAL_RENDER_RATE,
  GOAL_SOUND_MS,
  GOAL_SOUND_PEAK,
  GOAL_WHISTLE_MS,
  GROAN_SOUND_MS,
  GROAN_SOUND_PEAK,
  renderGoalSound,
  renderGroanSound,
  roarEnvelope,
} from "@/lib/goal-sound";
import { createCelebrationSoundController, type CelebrationSoundEnv } from "@/lib/celebration-sound";

// The Penalty Shootout's synthesized goal sound (whistle + crowd roar + the existing applause) and its quiet "ohh", in
// the style of applause.test.ts / celebration-sound.test.ts: deterministic per seed, the right length and peak, clean
// (silent) ends, a whistle at the start, and played only through the celebration controller's gate (mute, calls,
// sessions, hidden page), never on its own.

const peak = (a: Float32Array, b: Float32Array) => {
  let p = 0;
  for (let i = 0; i < a.length; i++) p = Math.max(p, Math.abs(a[i]), Math.abs(b[i]));
  return p;
};
const rms = (a: Float32Array, from: number, to: number) => {
  let s = 0;
  for (let i = from; i < to; i++) s += a[i] * a[i];
  return Math.sqrt(s / Math.max(1, to - from));
};

describe("renderGoalSound", () => {
  const rate = GOAL_RENDER_RATE;
  const [left, right] = renderGoalSound(42, rate);

  it("has the right length and peak, and silent ends", () => {
    expect(left.length).toBe(Math.ceil((GOAL_SOUND_MS / 1000) * rate));
    expect(right.length).toBe(left.length);
    expect(peak(left, right)).toBeCloseTo(GOAL_SOUND_PEAK, 5);
    expect(left[0]).toBe(0);
    expect(right[0]).toBe(0);
    expect(left[left.length - 1]).toBe(0);
    expect(right[right.length - 1]).toBe(0);
    expect(left.every((v) => Number.isFinite(v)) && right.every((v) => Number.isFinite(v))).toBe(true);
  });

  it("is deterministic per seed and differs between seeds", () => {
    const [again] = renderGoalSound(42, rate);
    expect(again).toEqual(left);
    const [other] = renderGoalSound(43, rate);
    expect(other).not.toEqual(left);
  });

  it("opens with the whistle, then the roar swells and fades", () => {
    const ms = (n: number) => Math.round((n / 1000) * rate);
    // Loud during the whistle, louder still at the roar's hold, quiet by the very end.
    expect(rms(left, ms(50), ms(GOAL_WHISTLE_MS - 80))).toBeGreaterThan(0.02);
    expect(rms(left, ms(900), ms(1400))).toBeGreaterThan(rms(left, ms(GOAL_SOUND_MS - 150), ms(GOAL_SOUND_MS)));
    expect(roarEnvelope(0)).toBe(0);
    expect(roarEnvelope(1000)).toBe(1);
    expect(roarEnvelope(GOAL_SOUND_MS)).toBe(0);
  });
});

describe("renderGroanSound", () => {
  it("is short, much quieter than the goal, deterministic, with silent ends", () => {
    const [l, r] = renderGroanSound(7, GOAL_RENDER_RATE);
    expect(l.length).toBe(Math.ceil((GROAN_SOUND_MS / 1000) * GOAL_RENDER_RATE));
    expect(peak(l, r)).toBeCloseTo(GROAN_SOUND_PEAK, 5);
    expect(GROAN_SOUND_PEAK).toBeLessThan(GOAL_SOUND_PEAK / 2);
    expect(l[0]).toBe(0);
    expect(l[l.length - 1]).toBe(0);
    expect(renderGroanSound(7, GOAL_RENDER_RATE)[0]).toEqual(l);
  });
});

/** The smallest stand-in for AudioContext the controller needs. */
function fakeEnv(state: { muted: boolean; call: boolean; session: boolean; hidden: boolean }) {
  const ctx = {
    state: "running" as string,
    sampleRate: 48000,
    currentTime: 1,
    destination: {},
    sources: [] as { started: number | null }[],
    resume: () => Promise.resolve(),
    suspend() {
      this.state = "suspended";
      return Promise.resolve();
    },
    createBuffer: (channels: number, length: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { getChannelData: (i: number) => data[i] };
    },
    createBufferSource() {
      const s = { buffer: null, onended: null, started: null as number | null, connect: (t: unknown) => t, disconnect() {}, start(at: number) { s.started = at; }, stop() {} };
      ctx.sources.push(s);
      return s;
    },
    createGain: () => ({ gain: { value: 1 }, connect: (t: unknown) => t, disconnect() {} }),
  };
  const renders: string[] = [];
  const env: CelebrationSoundEnv = {
    createContext: () => ctx as unknown as AudioContext,
    readMuted: () => state.muted,
    writeMuted: (m) => void (state.muted = m),
    isCallHeld: () => state.call,
    isSessionActive: () => state.session,
    isHidden: () => state.hidden,
    isOtherSoundPlaying: () => false,
    subscribeInterruptions: () => () => {},
    render: () => {
      renders.push("applause");
      return [new Float32Array(4), new Float32Array(4)];
    },
    setTimeout: () => 0,
    clearTimeout: () => {},
  };
  return { env, ctx, renders };
}

describe("playing the goal sound", () => {
  it("goes through the celebration controller with its own renderer", () => {
    const state = { muted: false, call: false, session: false, hidden: false };
    const { env, ctx, renders } = fakeEnv(state);
    const c = createCelebrationSoundController(env);
    let goal = 0;
    expect(
      c.play(5, (seed, rate) => {
        goal++;
        return renderGroanSound(seed, rate);
      }),
    ).toBe(true);
    expect(goal).toBe(1);
    expect(renders).toEqual([]);
    expect(ctx.sources[0].started).not.toBeNull();
  });

  it.each([
    ["muted", { muted: true, call: false, session: false, hidden: false }],
    ["during a call", { muted: false, call: true, session: false, hidden: false }],
    ["during another session", { muted: false, call: false, session: true, hidden: false }],
    ["with the page hidden", { muted: false, call: false, session: false, hidden: true }],
  ])("stays silent %s", (_name, state) => {
    const { env, ctx } = fakeEnv(state);
    const c = createCelebrationSoundController(env);
    let rendered = 0;
    expect(
      c.play(5, () => {
        rendered++;
        return [new Float32Array(2), new Float32Array(2)];
      }),
    ).toBe(false);
    expect(rendered).toBe(0);
    expect(ctx.sources).toHaveLength(0);
  });
});
