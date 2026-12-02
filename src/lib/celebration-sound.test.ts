import { beforeEach, describe, expect, it } from "vitest";
import {
  CELEBRATION_STOP_FADE_MS,
  RESUME_WAIT_MS,
  createCelebrationSoundController,
  mayPlayCelebrationSound,
  type CelebrationSoundEnv,
  type CelebrationSoundGate,
} from "@/lib/celebration-sound";

// A small stand-in for AudioContext: enough of the API for the controller, with promises the test settles by hand.

class FakeParam {
  value = 1;
  ramps: [number, number][] = [];
  cancelScheduledValues() {}
  setValueAtTime(v: number) {
    this.value = v;
  }
  linearRampToValueAtTime(v: number, t: number) {
    this.ramps.push([v, t]);
  }
}

class FakeSource {
  buffer: unknown = null;
  onended: (() => void) | null = null;
  started: number | null = null;
  stopped = false;
  disconnected = false;
  connect(target: unknown) {
    return target;
  }
  disconnect() {
    this.disconnected = true;
  }
  start(at: number) {
    this.started = at;
  }
  stop() {
    this.stopped = true;
  }
}

class FakeContext {
  state: "running" | "suspended" | "closed" = "suspended";
  sampleRate = 48000;
  currentTime = 1;
  destination = {};
  /** When false, resume() never settles (iPhone outside a tap). */
  resumable = true;
  resumes = 0;
  suspends = 0;
  sources: FakeSource[] = [];
  gains: { gain: FakeParam; connect: (t: unknown) => unknown; disconnect: () => void }[] = [];
  resume() {
    this.resumes++;
    if (!this.resumable) return new Promise<void>(() => {});
    this.state = "running";
    return Promise.resolve();
  }
  suspend() {
    this.suspends++;
    this.state = "suspended";
    return Promise.resolve();
  }
  close() {
    this.state = "closed";
    return Promise.resolve();
  }
  bufferRates: number[] = [];
  createBuffer(channels: number, length: number, rate: number) {
    this.bufferRates.push(rate);
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { getChannelData: (i: number) => data[i] };
  }
  createBufferSource() {
    const s = new FakeSource();
    this.sources.push(s);
    return s;
  }
  createGain() {
    const g = { gain: new FakeParam(), connect: (t: unknown) => t, disconnect() {} };
    this.gains.push(g);
    return g;
  }
}

type Harness = {
  env: CelebrationSoundEnv;
  ctx: FakeContext;
  created: number;
  muted: boolean;
  callHeld: boolean;
  session: boolean;
  hidden: boolean;
  giftPlaying: boolean;
  interrupt: () => void;
  listeners: number;
  timers: { fn: () => void; ms: number; cleared: boolean }[];
  renders: number;
};

function harness(): Harness {
  const h: Harness = {
    ctx: new FakeContext(),
    created: 0,
    muted: false,
    callHeld: false,
    session: false,
    hidden: false,
    giftPlaying: false,
    interrupt: () => {},
    listeners: 0,
    timers: [],
    renders: 0,
    env: null as unknown as CelebrationSoundEnv,
  };
  h.env = {
    createContext: () => {
      h.created++;
      return h.ctx as unknown as AudioContext;
    },
    readMuted: () => h.muted,
    writeMuted: (m) => {
      h.muted = m;
    },
    isCallHeld: () => h.callHeld,
    isSessionActive: () => h.session,
    isHidden: () => h.hidden,
    isOtherSoundPlaying: () => h.giftPlaying,
    subscribeInterruptions(listener) {
      h.listeners++;
      h.interrupt = listener;
      return () => {
        h.listeners--;
        h.interrupt = () => {};
      };
    },
    render: () => {
      h.renders++;
      return [new Float32Array(4), new Float32Array(4)];
    },
    setTimeout(fn, ms) {
      const t = { fn, ms, cleared: false };
      h.timers.push(t);
      return t;
    },
    clearTimeout(id) {
      (id as { cleared: boolean }).cleared = true;
    },
  };
  return h;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
function runTimers(h: Harness) {
  for (const t of h.timers.splice(0)) if (!t.cleared) t.fn();
}

describe("mayPlayCelebrationSound", () => {
  const ok: CelebrationSoundGate = {
    muted: false,
    callActive: false,
    sessionActive: false,
    documentHidden: false,
    otherSoundPlaying: false,
    audioAvailable: true,
  };
  it("plays only when nothing holds it back", () => {
    expect(mayPlayCelebrationSound(ok)).toBe(true);
    expect(mayPlayCelebrationSound({ ...ok, muted: true })).toBe(false);
    expect(mayPlayCelebrationSound({ ...ok, callActive: true })).toBe(false);
    expect(mayPlayCelebrationSound({ ...ok, sessionActive: true })).toBe(false);
    expect(mayPlayCelebrationSound({ ...ok, documentHidden: true })).toBe(false);
    expect(mayPlayCelebrationSound({ ...ok, otherSoundPlaying: true })).toBe(false);
    expect(mayPlayCelebrationSound({ ...ok, audioAvailable: false })).toBe(false);
  });
});

describe("celebration sound controller", () => {
  let h: Harness;
  beforeEach(() => {
    h = harness();
  });

  it("does nothing at all until asked: no context is created on its own", () => {
    createCelebrationSoundController(h.env);
    expect(h.created).toBe(0);
  });

  it("unlocks from a tap: creates the context, starts it, then lets it rest", async () => {
    const c = createCelebrationSoundController(h.env);
    c.unlock();
    expect(h.created).toBe(1);
    expect(h.ctx.resumes).toBe(1);
    await flush();
    expect(h.ctx.state).toBe("suspended");
    expect(h.ctx.suspends).toBe(1);
    c.unlock();
    expect(h.created).toBe(1);
  });

  it("creates nothing when muted", () => {
    h.muted = true;
    const c = createCelebrationSoundController(h.env);
    c.unlock();
    expect(c.play(1)).toBe(false);
    expect(h.created).toBe(0);
  });

  it("plays the rendered applause through the unlocked context, then rests it again", async () => {
    const c = createCelebrationSoundController(h.env);
    c.unlock();
    await flush();
    expect(c.play(7)).toBe(true);
    await flush();
    expect(h.renders).toBe(1);
    // Rendered at the applause's own rate (the context resamples it), never above the context's.
    expect(h.ctx.bufferRates).toEqual([24000]);
    const source = h.ctx.sources[0];
    expect(source.started).not.toBeNull();
    expect(c.isPlaying()).toBe(true);
    source.onended?.();
    expect(c.isPlaying()).toBe(false);
    expect(h.listeners).toBe(0);
    expect(h.ctx.state).toBe("suspended");
  });

  it.each([
    ["a call", (x: Harness) => (x.callHeld = true)],
    ["a live or voice session", (x: Harness) => (x.session = true)],
    ["a hidden page", (x: Harness) => (x.hidden = true)],
    ["a gift's score", (x: Harness) => (x.giftPlaying = true)],
  ])("never starts during %s", (_name, set) => {
    const c = createCelebrationSoundController(h.env);
    set(h);
    expect(c.play(1)).toBe(false);
    expect(h.ctx.sources).toHaveLength(0);
  });

  it("stops with a short fade when interrupted (a call starts, a viewer opens, the page hides)", async () => {
    const c = createCelebrationSoundController(h.env);
    h.ctx.state = "running";
    c.play(3);
    await flush();
    const source = h.ctx.sources[0];
    h.interrupt();
    expect(c.isPlaying()).toBe(false);
    expect(h.ctx.gains[0].gain.ramps.at(-1)).toEqual([0, 1 + CELEBRATION_STOP_FADE_MS / 1000]);
    expect(source.stopped).toBe(false);
    runTimers(h);
    expect(source.stopped).toBe(true);
    expect(source.disconnected).toBe(true);
    expect(h.listeners).toBe(0);
  });

  it("muting stops what plays and is remembered", async () => {
    const c = createCelebrationSoundController(h.env);
    h.ctx.state = "running";
    c.play(3);
    await flush();
    c.setMuted(true);
    expect(h.muted).toBe(true);
    expect(c.isPlaying()).toBe(false);
    expect(c.play(4)).toBe(false);
  });

  it("gives up silently when the context can't start outside a tap (iPhone without an earlier tap)", async () => {
    h.ctx.resumable = false;
    const c = createCelebrationSoundController(h.env);
    expect(c.play(5)).toBe(true);
    await flush();
    expect(h.renders).toBe(0);
    const wait = h.timers.find((t) => t.ms === RESUME_WAIT_MS);
    expect(wait).toBeDefined();
    runTimers(h);
    expect(c.isPlaying()).toBe(false);
    expect(h.listeners).toBe(0);
    expect(h.ctx.sources).toHaveLength(0);
  });

  it("does not start if a call began while the context was starting", async () => {
    const c = createCelebrationSoundController(h.env);
    expect(c.play(6)).toBe(true);
    h.callHeld = true;
    await flush();
    expect(h.ctx.sources).toHaveLength(0);
    expect(c.isPlaying()).toBe(false);
  });

  it("one applause at a time: a new one replaces the one playing", async () => {
    const c = createCelebrationSoundController(h.env);
    h.ctx.state = "running";
    c.play(1);
    c.play(2);
    await flush();
    expect(h.ctx.sources).toHaveLength(2);
    expect(h.ctx.sources[0].stopped).toBe(true);
    expect(h.ctx.sources[1].stopped).toBe(false);
    expect(h.listeners).toBe(1);
    // The context was not put to rest between the two.
    expect(h.ctx.suspends).toBe(0);
  });

  it("stays silent, without throwing, when Web Audio is missing", () => {
    h.env.createContext = () => null;
    const c = createCelebrationSoundController(h.env);
    expect(() => c.unlock()).not.toThrow();
    expect(c.play(1)).toBe(false);
  });
});
