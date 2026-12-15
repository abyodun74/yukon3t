"use client";

import { useSyncExternalStore } from "react";
import { planBowlingSound, trimPlan, type SoundPlan, type SoundPlanInput } from "@/components/games/bowling-sound-plan";
import { seededRandom } from "@/lib/games/seeded";
import { isGiftSoundPlaying } from "@/lib/gift-sound";
import { sessionSwitch } from "@/lib/session-switch-instance";
import { isCallMediaHoldActive } from "@/lib/video-playback-guard";

// Bowling's sound (Games hub Phase 10): everything is synthesized with the Web Audio API (oscillators, filtered noise,
// envelopes), so there is no audio file to download or license and nothing touches the network (the CSP stays as is).
// Client only; cosmetic only: it reads a SoundPlan (bowling-sound-plan.ts) made from a throw already simulated and never
// reaches the rules, the physics or the replay.
//
// Same conventions as the celebration sound (src/lib/celebration-sound.ts): Web Audio, so an iPhone on silent stays
// silent; the one AudioContext is created and resumed inside a person's tap (unlockBowlingSound, from Roll and the sound
// button), never on page load; never during a call, live, Collab or voice room, never with the page hidden, never
// while a gift's score plays; never throws (no Web Audio = silence).
//
// - ON by default, remembered per device (localStorage "yukon3t:bowlingSoundOff"), not synced, nothing sent anywhere.
// - One shared context, suspended when idle; the lane's unmount (hand-over screens, leaving) closes it.
// - stopBowlingSound() cuts everything within a few ms (Skip, hidden page, a call, toggle off); a new throw or the lane's
//   unmount (soft) fades the rumble and pins but lets a ringing chime finish on its own bus (at most 1.5 s).
// - Cues: release thud, ball rumble (low filtered noise + a soft low tone, pitch/volume follow the ball's speed, a hook
//   adds a slight wobble), pin clacks (noisy wood "tok" + two short partials), a seeded clatter for many pins, a strike
//   chime (three rising notes) and a spare chime (two notes), a hollow gutter roll that ends in a dull thud.

const OFF_KEY = "yukon3t:bowlingSoundOff";
const MASTER_GAIN = 0.55;

// --- The per-device preference -------------------------------------------------------------------------------------

let off: boolean | null = null;
const listeners = new Set<() => void>();

export function readBowlingSoundOff(): boolean {
  if (off === null) {
    try {
      off = typeof window !== "undefined" && window.localStorage.getItem(OFF_KEY) === "1";
    } catch {
      off = false;
    }
  }
  return off;
}

export function setBowlingSoundOff(next: boolean): void {
  if (typeof window === "undefined") return;
  if (readBowlingSoundOff() !== next) {
    off = next;
    try {
      window.localStorage.setItem(OFF_KEY, next ? "1" : "0");
    } catch {
      // Not remembered; the in-memory value still applies until the page reloads.
    }
    listeners.forEach((l) => l());
  }
  if (next) stopBowlingSound();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether Bowling's sound is switched off on this device (false on the server and before hydration). */
export function useBowlingSoundOff(): boolean {
  return useSyncExternalStore(subscribe, readBowlingSoundOff, () => false);
}

// --- The context ---------------------------------------------------------------------------------------------------

type Voice = { stop: () => void };
/** `bus` carries the rumble, release and pins; `cue` carries the chime / gutter thud, which a soft stop lets finish. */
type Session = { bus: GainNode; cue: GainNode; voices: Voice[]; cueVoices: Voice[]; timers: number[]; done: boolean; cueDone: boolean };

/** Sessions whose main voices were faded out but whose cue is still ringing. */
const tails = new Set<Session>();
const CUE_TAIL_MS = 1500;
/** If the context took longer than this to start running, an old throw is trimmed instead of played late. */
const STALE_MS = 500;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noise: AudioBuffer | null = null;
let session: Session | null = null;
let watching = false;

// TEMP-DIAG (remove with the Bowling diagnostics panel): plain facts about what this device's audio did.
const diag = {
  plays: 0,
  unlocks: 0,
  lastError: "",
  lastStale: false,
  lastLateMs: 0,
  gates: { hiddenPage: false, callMediaHold: false, ongoingSession: false, giftSound: false, off: false },
};
function noteError(where: string, e: unknown) {
  try {
    const m = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    diag.lastError = `${where}: ${m}`.slice(0, 200);
  } catch {
    // Never throws.
  }
}

/** TEMP-DIAG: plain data for the temporary Bowling diagnostics panel. Never throws. */
export function bowlingSoundDiagnostics() {
  try {
    const w = typeof window === "undefined" ? undefined : window;
    const Ctor = w ? (w.AudioContext ?? (w as unknown as { webkitAudioContext?: unknown }).webkitAudioContext) : undefined;
    return {
      hasAudioContext: Boolean(w && w.AudioContext),
      hasWebkitAudioContext: Boolean(w && (w as unknown as { webkitAudioContext?: unknown }).webkitAudioContext),
      hasAnyCtor: Boolean(Ctor),
      state: ctx ? ctx.state : "(no context yet)",
      sampleRate: ctx ? ctx.sampleRate : null,
      baseLatency: ctx ? (ctx.baseLatency ?? null) : null,
      soundOff: readBowlingSoundOff(),
      playCalls: diag.plays,
      unlockCalls: diag.unlocks,
      lastError: diag.lastError || "(none)",
      lastBeginTrimmedAsStale: diag.lastStale,
      lastBeginLateMs: Math.round(diag.lastLateMs),
      gatesAtLastThrow: { ...diag.gates },
    };
  } catch (e) {
    return { diagnosticsError: String(e) };
  }
}

function audioAllowed(): boolean {
  try {
    const g = {
      hiddenPage: typeof document !== "undefined" && document.visibilityState === "hidden",
      callMediaHold: isCallMediaHoldActive(),
      ongoingSession: sessionSwitch.hasOngoingSession(),
      giftSound: isGiftSoundPlaying(),
      off: readBowlingSoundOff(),
    };
    diag.gates = g; // TEMP-DIAG
    return typeof window !== "undefined" && !g.off && !g.hiddenPage && !g.callMediaHold && !g.ongoingSession && !g.giftSound;
  } catch (e) {
    noteError("audioAllowed", e);
    return false;
  }
}

function watchInterruptions() {
  if (watching) return;
  watching = true;
  const check = () => {
    if (document.visibilityState === "hidden" || isCallMediaHoldActive() || sessionSwitch.hasOngoingSession()) stopBowlingSound();
  };
  document.addEventListener("visibilitychange", check);
  window.addEventListener("pagehide", () => stopBowlingSound());
  sessionSwitch.subscribe(check);
}

function context(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (ctx && ctx.state !== "closed") return ctx;
  ctx = null;
  master = null;
  noise = null;
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      ctx = new Ctor({ latencyHint: "interactive" });
    } catch {
      ctx = new Ctor();
    }
    const comp = ctx.createDynamicsCompressor();
    master = ctx.createGain();
    master.gain.value = MASTER_GAIN;
    master.connect(comp);
    comp.connect(ctx.destination);
    watchInterruptions();
  } catch (e) {
    noteError("context", e);
    ctx = null;
    master = null;
  }
  return ctx;
}

/** Call synchronously from a tap (Roll, the sound button): lets the throws that follow be heard. */
export function unlockBowlingSound(): void {
  try {
    diag.unlocks++; // TEMP-DIAG
    if (readBowlingSoundOff()) return;
    const c = context();
    if (c && c.state !== "running") {
      // The standard iOS unlock: a one-sample silent buffer started inside the gesture, then resume.
      try {
        const src = c.createBufferSource();
        src.buffer = c.createBuffer(1, 1, 22050);
        src.connect(c.destination);
        src.start(0);
      } catch (e) {
        noteError("unlock-silent-buffer", e); // Resume alone may still do.
      }
      void c.resume().catch((e) => noteError("unlock-resume", e));
    }
  } catch (e) {
    noteError("unlock", e);
  }
}

function silence(s: Session, which: "main" | "cue") {
  const gain = which === "main" ? s.bus : s.cue;
  const voices = which === "main" ? s.voices : s.cueVoices;
  try {
    const c = ctx;
    if (c && c.state !== "closed") {
      const now = c.currentTime;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.linearRampToValueAtTime(0, now + 0.02);
    }
  } catch {
    // Already closed.
  }
  window.setTimeout(() => {
    voices.forEach((v) => {
      try {
        v.stop();
      } catch {
        // Already stopped.
      }
    });
    try {
      gain.disconnect();
    } catch {
      // Already disconnected.
    }
    restIfIdle();
  }, 40);
}

function endTail(s: Session) {
  tails.delete(s);
  if (!s.cueDone) {
    s.cueDone = true;
    silence(s, "cue");
  }
}

/**
 * Cuts the sound within a few milliseconds. `soft` (the next throw starting, the lane unmounting) fades the rumble, release
 * and pins but lets a chime / gutter thud that is ringing finish (its own bus, at most CUE_TAIL_MS); Skip, a hidden page,
 * a call and switching the sound off cut everything.
 */
export function stopBowlingSound(soft = false): void {
  const s = session;
  session = null;
  if (!soft) [...tails].forEach(endTail);
  if (!s || s.done) return;
  s.done = true;
  s.timers.forEach((t) => window.clearTimeout(t));
  silence(s, "main");
  if (soft && s.cueVoices.length > 0) {
    tails.add(s);
    window.setTimeout(() => endTail(s), CUE_TAIL_MS);
  } else {
    endTail(s);
  }
}

function restIfIdle() {
  try {
    if (!session && tails.size === 0 && ctx && ctx.state === "running") void ctx.suspend().catch(() => {});
  } catch {
    // Closed.
  }
}

/** The lane's unmount: stop, and give the audio hardware back. */
export function releaseBowlingSound(): void {
  stopBowlingSound(true);
  const c = ctx;
  const ringing = tails.size > 0;
  ctx = null;
  master = null;
  noise = null;
  if (c && c.state !== "closed") {
    // A chime that is ringing gets to finish before the context is closed.
    window.setTimeout(() => {
      void c.close().catch(() => {});
    }, ringing ? CUE_TAIL_MS + 100 : 60);
  }
}

// --- Synthesis -----------------------------------------------------------------------------------------------------

function noiseBuffer(c: AudioContext): AudioBuffer {
  if (noise) return noise;
  const len = Math.floor(c.sampleRate * 2);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  // Cosmetic randomness only: a fixed-seed generator, so even the noise is the same every time.
  const rnd = seededRandom(0x5eed);
  for (let i = 0; i < len; i++) data[i] = rnd() * 2 - 1;
  noise = buf;
  return buf;
}

type Ctx = { c: AudioContext; out: AudioNode; s: Session; t0: number; rnd: () => number; cue?: boolean };

function track(k: Ctx, node: { stop: (when?: number) => void }) {
  (k.cue ? k.s.cueVoices : k.s.voices).push({ stop: () => node.stop() });
}

function tone(k: Ctx, at: number, freq: number, dur: number, gain: number, type: OscillatorType = "sine", freqEnd?: number, pan = 0) {
  const { c } = k;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  const t = k.t0 + at;
  osc.frequency.setValueAtTime(freq, t);
  if (freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(1, freqEnd), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g);
  connectPan(k, g, pan);
  osc.start(t);
  osc.stop(t + dur + 0.05);
  track(k, osc);
}

function connectPan(k: Ctx, node: AudioNode, pan: number) {
  try {
    if (pan !== 0 && typeof k.c.createStereoPanner === "function") {
      const p = k.c.createStereoPanner();
      p.pan.value = pan;
      node.connect(p);
      p.connect(k.out);
      return;
    }
  } catch {
    // No panner: centre.
  }
  node.connect(k.out);
}

function burst(k: Ctx, at: number, dur: number, gain: number, freq: number, q: number, type: BiquadFilterType = "bandpass", pan = 0) {
  const { c } = k;
  const src = c.createBufferSource();
  src.buffer = noiseBuffer(c);
  const f = c.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = c.createGain();
  const t = k.t0 + at;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f);
  f.connect(g);
  connectPan(k, g, pan);
  src.start(t, k.rnd() * 1.5);
  src.stop(t + dur + 0.05);
  track(k, src);
}

/** One wooden pin clack: a sharp noisy "tok" plus two short, slightly inharmonic partials. */
function clack(k: Ctx, at: number, intensity: number, pan: number) {
  const v = 0.07 + 0.3 * intensity;
  const base = 1500 + k.rnd() * 900;
  burst(k, at, 0.03 + 0.03 * intensity, v, 2400 + k.rnd() * 1800, 5, "bandpass", pan);
  tone(k, at, base, 0.05 + 0.04 * intensity, v * 0.5, "triangle", base * 0.8, pan);
  tone(k, at, base * 1.52, 0.035, v * 0.3, "sine", undefined, pan);
}

function clatter(k: Ctx, at: number, dur: number, intensity: number) {
  const n = Math.round(6 + 14 * intensity);
  for (let i = 0; i < n; i++) {
    const pos = (i + k.rnd() * 0.8) / n;
    // Denser at the start, thinning out as the pins settle.
    const when = at + dur * pos * pos;
    clack(k, when / 1000, (0.25 + 0.5 * k.rnd()) * (1 - 0.6 * pos) * (0.5 + intensity), (k.rnd() - 0.5) * 0.8);
  }
  burst(k, at / 1000, dur / 1000, 0.05 + 0.07 * intensity, 1200, 0.8, "bandpass");
}

/** A cue (chime, gutter thud) goes through the session's own cue bus, so a soft stop lets it ring out. */
function cueCtx(k: Ctx): Ctx {
  return { ...k, out: k.s.cue, cue: true };
}

function chime(k0: Ctx, at: number, notes: number[], gap: number, gain: number) {
  const k = cueCtx(k0);
  notes.forEach((f, i) => {
    const t = at + i * gap;
    tone(k, t, f, 0.7, gain, "sine");
    tone(k, t, f * 2, 0.45, gain * 0.3, "triangle");
  });
}

function rumble(k: Ctx, plan: SoundPlan) {
  const pts = plan.roll;
  if (pts.length < 2) return;
  const { c } = k;
  const src = c.createBufferSource();
  src.buffer = noiseBuffer(c);
  src.loop = true;
  const f = c.createBiquadFilter();
  f.type = "bandpass";
  const g = c.createGain();
  const low = c.createOscillator();
  low.type = "sine";
  const lowGain = c.createGain();
  src.connect(f);
  f.connect(g);
  low.connect(lowGain);
  g.connect(k.out);
  lowGain.connect(k.out);

  const first = k.t0 + pts[0].at / 1000 + 0.06;
  g.gain.setValueAtTime(0.0001, k.t0);
  lowGain.gain.setValueAtTime(0.0001, k.t0);
  pts.forEach((p, i) => {
    const t = Math.max(first, k.t0 + p.at / 1000 + 0.06);
    const hollow = p.gutter;
    // Hollow in the gutter: resonant, higher, louder tone and less grit.
    const freq = hollow ? 320 + 260 * p.speed : 140 + 520 * p.speed;
    const level = (hollow ? 0.07 : 0.05) + (hollow ? 0.16 : 0.2) * p.speed;
    const ramp = i === 0 ? 0.08 : 0.06;
    f.frequency.linearRampToValueAtTime(freq, t);
    f.Q.linearRampToValueAtTime(hollow ? 5 : 1.2, t);
    g.gain.linearRampToValueAtTime(i === pts.length - 1 ? 0.0001 : level, i === 0 ? t + ramp : t);
    low.frequency.linearRampToValueAtTime(48 + 46 * p.speed + (hollow ? 20 : 0), t);
    lowGain.gain.linearRampToValueAtTime(i === pts.length - 1 ? 0.0001 : 0.04 + 0.08 * p.speed, t);
  });
  low.frequency.setValueAtTime(48, k.t0);
  f.frequency.setValueAtTime(140, k.t0);
  if (plan.hook > 0.05) {
    // A hook: a slight, slow wobble in the rumble's loudness.
    const lfo = c.createOscillator();
    const depth = c.createGain();
    lfo.frequency.value = 4.5;
    depth.gain.value = 0.012 + 0.02 * plan.hook;
    lfo.connect(depth);
    depth.connect(g.gain);
    lfo.start(first);
    track(k, lfo);
  }
  const end = k.t0 + pts[pts.length - 1].at / 1000 + 0.2;
  src.start(k.t0, 0.3);
  low.start(k.t0);
  src.stop(end);
  low.stop(end);
  track(k, src);
  track(k, low);
}

function render(c: AudioContext, plan: SoundPlan, s: Session) {
  const rnd = seededRandom(plan.seed ^ 0x9e3779b9);
  const k: Ctx = { c, out: s.bus, s, t0: c.currentTime + 0.03, rnd };
  rumble(k, plan);
  for (const e of plan.events) {
    const at = e.at / 1000;
    if (e.kind === "release") {
      tone(k, at, 95, 0.16, 0.34 * (0.6 + 0.4 * e.level), "sine", 42);
      burst(k, at, 0.07, 0.16 * (0.5 + 0.5 * e.level), 380, 0.9, "lowpass");
    } else if (e.kind === "pin") {
      clack(k, at, e.intensity, e.pan);
    } else if (e.kind === "clatter") {
      clatter(k, e.at, e.dur, e.intensity);
    } else if (e.cue === "strike") {
      chime(k, at, [1046.5, 1318.5, 1568], 0.11, 0.11);
    } else if (e.cue === "spare") {
      chime(k, at, [784, 1174.7], 0.13, 0.1);
    } else {
      // Gutter: a dull end thud, no pin sound.
      const g = cueCtx(k);
      tone(g, at, 70, 0.22, 0.3, "sine", 38);
      burst(g, at, 0.1, 0.14, 260, 0.8, "lowpass");
    }
  }
}

/** Plays one throw's sound (the plan comes from `planBowlingSound`). Silent when the gate says no. */
export function playBowlingThrow(input: SoundPlanInput): void {
  try {
    diag.plays++; // TEMP-DIAG
    if (!audioAllowed()) return;
    const c = context();
    if (!c || !master) return;
    stopBowlingSound(true);
    const plan = planBowlingSound(input);
    const requestedAt = performance.now();
    const bus = c.createGain();
    bus.gain.value = 1;
    bus.connect(master);
    const cue = c.createGain();
    cue.gain.value = 1;
    cue.connect(master);
    const s: Session = { bus, cue, voices: [], cueVoices: [], timers: [], done: false, cueDone: false };
    session = s;
    const begin = () => {
      if (s.done || session !== s) return;
      if (!audioAllowed()) {
        stopBowlingSound();
        return;
      }
      try {
        // A context that took a while to start (a suspended one resuming) must not play an old throw late.
        const late = performance.now() - requestedAt;
        diag.lastStale = late > STALE_MS; // TEMP-DIAG
        diag.lastLateMs = late;
        render(c, late > STALE_MS ? trimPlan(plan, late) : plan, s);
      } catch (e) {
        noteError("render", e);
        stopBowlingSound();
        return;
      }
      // After the last cue has rung out, let the context rest.
      const tail = plan.durationMs + 1500;
      s.timers.push(
        window.setTimeout(() => {
          if (session === s) stopBowlingSound();
        }, tail),
      );
    };
    if (c.state === "running") begin();
    else
      void c.resume().then(begin, (e) => {
        noteError("play-resume", e);
        stopBowlingSound();
      });
  } catch (e) {
    noteError("play", e);
  }
}
