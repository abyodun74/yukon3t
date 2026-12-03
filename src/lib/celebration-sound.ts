"use client";

import { useSyncExternalStore } from "react";
import { APPLAUSE_RENDER_RATE, applausePlan, renderApplause } from "@/lib/applause";
import { isGiftSoundPlaying } from "@/lib/gift-sound";
import { sessionSwitch } from "@/lib/session-switch-instance";
import { isCallMediaHoldActive, subscribeCallMediaHold, subscribePageMediaHold } from "@/lib/video-playback-guard";

// When the level-unlock applause (src/lib/applause.ts) may play, and stopping it. Web Audio, not an <audio> element:
// on iPhone (Safari and the app's WKWebView) Web Audio follows the ring/silent switch, so a phone set to silent stays
// silent, which is what a celebration should do.
//
// - Audio is unlocked only from the person's own tap in the game (opening a game card, checking an answer, the
//   celebration's own sound button): unlockCelebrationSound creates the one AudioContext and resumes it inside that
//   gesture (what iOS and Chrome require), then suspends it again until there is something to play. Nothing is ever
//   created or played on page load.
// - A celebration then plays through that context, also when it comes from the other player's answer (a realtime
//   refresh): browsers let a context that was started from a tap resume later. Without that earlier tap (iOS) it stays
//   silent after RESUME_WAIT_MS: the message and confetti still show.
// - Never while muted (the per-device preference, the celebration's own sound button), during a call / live / Collab /
//   voice room / outgoing ring (the call media hold and the session registry), with the page hidden, or while a
//   gift's score plays. A call starting, a session registering, the page being hidden or left, or a full-screen viewer
//   opening over the page stops it at once (a short fade).
// - Never throws: without Web Audio, or if anything in it fails, the celebration simply stays silent.

/** Fade used when the applause is stopped before its end, ms. */
export const CELEBRATION_STOP_FADE_MS = 120;
/** How long a celebration outside a tap waits for the audio context to start before giving up silently, ms. */
export const RESUME_WAIT_MS = 600;

export type CelebrationSoundGate = {
  muted: boolean;
  /** A call is ringing or under way (isCallMediaHoldActive). */
  callActive: boolean;
  /** A call / live stream / Collab / voice room / outgoing ring is registered (sessionSwitch). */
  sessionActive: boolean;
  documentHidden: boolean;
  /** Another app sound owns the moment (a gift's score). */
  otherSoundPlaying: boolean;
  audioAvailable: boolean;
};

/** True only when the applause may start. */
export function mayPlayCelebrationSound(gate: CelebrationSoundGate): boolean {
  return (
    gate.audioAvailable &&
    !gate.muted &&
    !gate.callActive &&
    !gate.sessionActive &&
    !gate.documentHidden &&
    !gate.otherSoundPlaying
  );
}

/** Everything the controller needs from the browser, injectable so its rules are unit-tested with fakes. */
export type CelebrationSoundEnv = {
  createContext(): AudioContext | null;
  readMuted(): boolean;
  writeMuted(muted: boolean): void;
  isCallHeld(): boolean;
  isSessionActive(): boolean;
  isHidden(): boolean;
  isOtherSoundPlaying(): boolean;
  /** Calls `listener` whenever the applause must stop now (see the header). */
  subscribeInterruptions(listener: () => void): () => void;
  render(seed: number, sampleRate: number): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
};

type Playback = {
  ctx: AudioContext;
  source: AudioBufferSourceNode | null;
  gain: GainNode | null;
  done: boolean;
  waitTimer: unknown;
  cleanup: (() => void)[];
};

export type CelebrationSoundController = ReturnType<typeof createCelebrationSoundController>;

export function createCelebrationSoundController(env: CelebrationSoundEnv) {
  let ctx: AudioContext | null = null;
  let unusable = false;
  let playing: Playback | null = null;

  function context(): AudioContext | null {
    if (unusable) return null;
    if (ctx && ctx.state !== "closed") return ctx;
    ctx = null;
    try {
      ctx = env.createContext();
    } catch {
      ctx = null;
    }
    if (!ctx) unusable = true;
    return ctx;
  }

  /** Nothing to play: keep the (unlocked) context, but quiet, so it holds no audio resources. */
  function idle(c: AudioContext) {
    if (playing && playing.ctx === c) return;
    try {
      if (c.state === "running") c.suspend().catch(() => {});
    } catch {
      // Already closed.
    }
  }

  function gateNow(): boolean {
    return mayPlayCelebrationSound({
      muted: env.readMuted(),
      callActive: env.isCallHeld(),
      sessionActive: env.isSessionActive(),
      documentHidden: env.isHidden(),
      otherSoundPlaying: env.isOtherSoundPlaying(),
      audioAvailable: !unusable,
    });
  }

  function release(p: Playback) {
    p.done = true;
    if (p.waitTimer !== null) env.clearTimeout(p.waitTimer);
    p.waitTimer = null;
    p.cleanup.splice(0).forEach((off) => off());
    if (playing === p) playing = null;
  }

  function disconnect(p: Playback) {
    try {
      if (p.source) p.source.onended = null;
      p.source?.disconnect();
      p.gain?.disconnect();
    } catch {
      // Already disconnected.
    }
  }

  /** Stops `p`; `rest` lets the context rest afterwards (not when another applause is about to start on it). */
  function stopPlayback(p: Playback, fadeMs = CELEBRATION_STOP_FADE_MS, rest = true) {
    if (p.done) return;
    release(p);
    const { source, gain, ctx: c } = p;
    if (!source || !gain) {
      if (rest) idle(c);
      return;
    }
    try {
      if (fadeMs > 0 && c.state === "running") {
        const now = c.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(0, now + fadeMs / 1000);
        env.setTimeout(() => {
          try {
            source.stop();
          } catch {
            // Already ended.
          }
          disconnect(p);
          idle(c);
        }, fadeMs + 30);
        return;
      }
      source.stop();
    } catch {
      // Already ended.
    }
    disconnect(p);
    if (rest) idle(c);
  }

  return {
    /** From the person's tap in a game: lets a celebration that follows (from this tap or a later answer) be heard. */
    unlock() {
      try {
        if (env.readMuted()) return;
        const c = context();
        if (!c) return;
        if (c.state === "running") {
          idle(c);
          return;
        }
        c.resume().then(
          () => idle(c),
          () => {},
        );
      } catch {
        // Stays silent.
      }
    },

    /**
     * Plays the applause for `seed` if the gate allows (or, given `render`, another synthesized celebration sound through
     * the same gate, context and interruptions: the Penalty Shootout's goal roar, src/lib/goal-sound.ts). Returns whether
     * it is starting.
     */
    play(seed: number, render?: CelebrationSoundEnv["render"]): boolean {
      try {
        if (!gateNow()) return false;
        const c = context();
        if (!c) return false;
        if (playing) stopPlayback(playing, 0, false);
        const p: Playback = { ctx: c, source: null, gain: null, done: false, waitTimer: null, cleanup: [] };
        playing = p;
        p.cleanup.push(env.subscribeInterruptions(() => stopPlayback(p)));
        const begin = () => {
          if (p.done) return;
          if (c.state !== "running" || !gateNow()) {
            stopPlayback(p);
            return;
          }
          if (p.waitTimer !== null) env.clearTimeout(p.waitTimer);
          p.waitTimer = null;
          try {
            const rate = Math.min(c.sampleRate, APPLAUSE_RENDER_RATE);
            const [left, right] = (render ?? env.render)(seed, rate);
            const buffer = c.createBuffer(2, left.length, rate);
            buffer.getChannelData(0).set(left);
            buffer.getChannelData(1).set(right);
            const source = c.createBufferSource();
            source.buffer = buffer;
            const gain = c.createGain();
            gain.gain.value = 1;
            source.connect(gain);
            gain.connect(c.destination);
            source.onended = () => {
              if (p.done) return;
              release(p);
              disconnect(p);
              idle(c);
            };
            p.source = source;
            p.gain = gain;
            source.start(c.currentTime + 0.02);
          } catch {
            stopPlayback(p, 0);
          }
        };
        if (c.state === "running") {
          begin();
        } else {
          // Outside a tap the context may never start (iPhone without an earlier tap in the game): give up quietly.
          p.waitTimer = env.setTimeout(() => {
            p.waitTimer = null;
            if (!p.source) stopPlayback(p, 0);
          }, RESUME_WAIT_MS);
          c.resume().then(begin, () => stopPlayback(p, 0));
        }
        return true;
      } catch {
        return false;
      }
    },

    /** Stops the applause (a short fade). */
    stop() {
      try {
        if (playing) stopPlayback(playing);
      } catch {
        // Nothing left to stop.
      }
    },

    /** The celebration's sound button: remembered on this device; muting stops what is playing. */
    setMuted(next: boolean) {
      try {
        env.writeMuted(next);
        if (next && playing) stopPlayback(playing);
      } catch {
        // The preference is what matters.
      }
    },

    isPlaying(): boolean {
      return playing !== null && !playing.done;
    },
  };
}

// --- The per-device preference -------------------------------------------------------------------------------------

const MUTED_KEY = "yukon3t:celebrationSoundMuted";
let muted: boolean | null = null;
const mutedListeners = new Set<() => void>();

export function readCelebrationSoundMuted(): boolean {
  if (muted === null) {
    try {
      muted = typeof window !== "undefined" && window.localStorage.getItem(MUTED_KEY) === "1";
    } catch {
      muted = false;
    }
  }
  return muted;
}

function writeCelebrationSoundMuted(next: boolean) {
  if (readCelebrationSoundMuted() === next) return;
  muted = next;
  try {
    window.localStorage.setItem(MUTED_KEY, next ? "1" : "0");
  } catch {
    // Not remembered on this device; the in-memory value still applies until the page reloads.
  }
  mutedListeners.forEach((listener) => listener());
}

function subscribeMuted(listener: () => void) {
  mutedListeners.add(listener);
  return () => {
    mutedListeners.delete(listener);
  };
}

/** Whether the celebration sound is muted on this device (false on the server and before hydration). */
export function useCelebrationSoundMuted(): boolean {
  return useSyncExternalStore(subscribeMuted, readCelebrationSoundMuted, () => false);
}

// --- The browser -----------------------------------------------------------------------------------------------------

function browserEnv(): CelebrationSoundEnv {
  return {
    createContext() {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      try {
        return new Ctor({ latencyHint: "playback" });
      } catch {
        try {
          return new Ctor();
        } catch {
          return null;
        }
      }
    },
    readMuted: readCelebrationSoundMuted,
    writeMuted: writeCelebrationSoundMuted,
    isCallHeld: isCallMediaHoldActive,
    isSessionActive: () => sessionSwitch.hasOngoingSession(),
    isHidden: () => document.visibilityState === "hidden",
    isOtherSoundPlaying: isGiftSoundPlaying,
    subscribeInterruptions(listener) {
      const check = () => {
        if (isCallMediaHoldActive() || sessionSwitch.hasOngoingSession() || document.visibilityState === "hidden") listener();
      };
      const offs = [subscribeCallMediaHold(check), sessionSwitch.subscribe(check), subscribePageMediaHold(listener)];
      document.addEventListener("visibilitychange", check);
      window.addEventListener("pagehide", listener);
      return () => {
        offs.forEach((off) => off());
        document.removeEventListener("visibilitychange", check);
        window.removeEventListener("pagehide", listener);
      };
    },
    render: (seed, sampleRate) => renderApplause(applausePlan(seed), sampleRate),
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (id) => window.clearTimeout(id as number),
  };
}

let controller: CelebrationSoundController | null = null;
function shared(): CelebrationSoundController {
  controller ??= createCelebrationSoundController(browserEnv());
  return controller;
}

/** Call synchronously from a tap in a game (open a game card, check an answer). */
export function unlockCelebrationSound(): void {
  if (typeof window !== "undefined") shared().unlock();
}
export function playCelebrationApplause(seed: number): boolean {
  return typeof window !== "undefined" && shared().play(seed);
}
/** Another synthesized celebration sound (pure renderer, seeded), under exactly the applause's rules. */
export function playCelebrationSound(seed: number, render: CelebrationSoundEnv["render"]): boolean {
  return typeof window !== "undefined" && shared().play(seed, render);
}
export function stopCelebrationApplause(): void {
  if (controller) controller.stop();
}
export function setCelebrationSoundMuted(next: boolean): void {
  if (typeof window !== "undefined") shared().setMuted(next);
}
