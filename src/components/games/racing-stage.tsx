"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { ChevronLeft, ChevronRight, Volume2, VolumeX } from "lucide-react";
import { useGamesText } from "@/components/games/games-text";
import { createFlatRenderer, drawMinimap } from "@/components/games/racing-flat";
import { centreLine, poseBetween, type RacingRenderer } from "@/components/games/racing-renderer";
import { format } from "@/lib/i18n/locales";
import { soccerConfetti } from "@/lib/games/soccer/confetti";
import { playCelebrationApplause, playCelebrationSound, setCelebrationSoundMuted, unlockCelebrationSound, useCelebrationSoundMuted } from "@/lib/celebration-sound";
import { renderGroanSound } from "@/lib/goal-sound";
import { RACING_CELEBRATION_MS, type CarLook } from "@/lib/games/racing/palette";
import { COUNTDOWN_TICKS, RaceSession, createTickAccumulator, type Held } from "@/lib/games/racing/runner";
import { raceOutcome, type RaceOutcome } from "@/lib/games/racing/solo";
import { TICKS_PER_SECOND, UNITS_PER_M } from "@/lib/games/racing/fixed";
import type { DriverParams } from "@/lib/games/racing/ai";
import type { Track } from "@/lib/games/racing/tracks";

// The Ghost Racing stage (Games hub Phase 8): the 3D chase view (racing-three.ts, loaded with a dynamic import only here
// and only when WebGL works, so three.js stays out of every other route's bundle) or the view from above
// (racing-flat.ts: no WebGL, the 3D code failed to load, or the WebGL context was lost), the minimap, the 3-2-1-GO, the
// controls, the live region and the finish celebration.
// THE SIMULATION NEVER DEPENDS ON THE FRAME RATE: requestAnimationFrame only hands frame times to a fixed-timestep
// accumulator (racing/runner.ts createTickAccumulator), the race session advances by WHOLE ticks and samples the held
// controls once per tick, recording that tick's quantised input; drawing interpolates between the last two ticks
// (cosmetic). A hidden page stops the frames; on return the gap is not run (the race simply carries on).
// Controls: touch the left or right half of the track, or hold the Left / Right buttons, to steer (steering ramps up the
// longer it is held), Brake and Accelerate buttons (Accelerate is hidden while "Accelerate automatically" is on); keyboard
// arrows or W A S D (up = accelerate, down or Space = brake) while a race runs. Every button is at least 56px tall.
// No gyro. The stage has `touch-action: none` (CSS .racing-stage) and data-no-tab-swipe.
// Reduced motion: no camera shake, no dust and no confetti; the race itself still plays (it IS the content).
// Sound: only the finish (applause when the car gets there first, a quiet groan otherwise) through the shared
// celebration controller, so the celebration mute (the speaker button), calls and sessions are honoured; no engine sound.

export type RaceResult = { stream: string; finishTicks: number | null; ghostTicks: number | null; outcome: RaceOutcome };

type GhostInput = { symbols: Uint8Array; finishTicks: number | null; look: CarLook; label: string };

type Props = {
  track: Track;
  trackName: string;
  car: CarLook;
  ghost: GhostInput | null;
  autoThrottle: boolean;
  assist: DriverParams | null;
  reducedMotion: boolean;
  disabled?: boolean;
  onStart?: () => void;
  onFinished: (result: RaceResult) => void;
  announce: (text: string) => void;
};

let webglKnown: boolean | null = null;
function hasWebGL(): boolean {
  if (webglKnown !== null) return webglKnown;
  try {
    const canvas = document.createElement("canvas");
    const options = { failIfMajorPerformanceCaveat: true } as const;
    const gl = (canvas.getContext("webgl2", options) as WebGL2RenderingContext | null) ?? (canvas.getContext("webgl", options) as WebGLRenderingContext | null);
    webglKnown = Boolean(gl);
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    webglKnown = false;
  }
  return webglKnown;
}

type Phase = "idle" | "countdown" | "racing" | "done";
const KEYS: Record<string, keyof Held> = {
  ArrowLeft: "left",
  a: "left",
  A: "left",
  ArrowRight: "right",
  d: "right",
  D: "right",
  ArrowUp: "gas",
  w: "gas",
  W: "gas",
  ArrowDown: "brake",
  s: "brake",
  S: "brake",
  " ": "brake",
};
const NO_HELD: Held = { left: false, right: false, gas: false, brake: false };

export function RacingStage(props: Props) {
  const { track, trackName, car, ghost, autoThrottle, assist, reducedMotion, disabled, onStart, onFinished, announce } = props;
  const { t: words } = useGamesText();
  const t = words.racing;
  const host = useRef<HTMLDivElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const minimap = useRef<HTMLCanvasElement | null>(null);
  const renderer = useRef<RacingRenderer | null>(null);
  const session = useRef<RaceSession | null>(null);
  const raf = useRef<number | null>(null);
  const keys = useRef<Held>({ ...NO_HELD });
  const pointers = useRef(new Map<number, keyof Held>());
  const buttons = useRef<Held>({ ...NO_HELD });
  const [kind, setKind] = useState<"3d" | "2d" | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [countdownText, setCountdownText] = useState<string | null>(null);
  const [lapText, setLapText] = useState("");
  const [stageHeight, setStageHeight] = useState(225);
  const [finish, setFinish] = useState<{ key: number; outcome: RaceOutcome } | null>(null);
  const muted = useCelebrationSoundMuted();
  const line = useMemo(() => centreLine(track), [track]);
  const hintId = useId();
  const lastBarrier = useRef(0);

  const lapLabel = useCallback((laps: number) => (laps + 1 >= track.laps ? t.finalLap : format(t.lapOf, { n: String(laps + 1), total: String(track.laps) })), [t, track.laps]);

  /** Draws the session's current state (or the grid before a race). */
  const drawNow = useCallback(
    (alpha: number) => {
      const r = renderer.current;
      const s = session.current ?? new RaceSession({ track, ghost: ghost?.symbols ?? null, autoThrottle, assist: assist ? { driver: assist } : null });
      const player = poseBetween(s.prevCar, s.car, alpha);
      const ghostPose = s.ghost && s.prevGhost ? poseBetween(s.prevGhost, s.ghost, alpha) : null;
      const bump = s.car.barrierTicks !== lastBarrier.current;
      lastBarrier.current = s.car.barrierTicks;
      r?.draw({ player, ghost: ghostPose, speed: (s.car.v * TICKS_PER_SECOND) / UNITS_PER_M, onGrass: s.car.onGrass, bump });
      if (minimap.current) drawMinimap(minimap.current, line, player, ghostPose, car.body);
    },
    [track, ghost, autoThrottle, assist, line, car.body],
  );

  // Pick and start a renderer: 3D when WebGL works and the module loads, else the view from above.
  useEffect(() => {
    let cancelled = false;
    const setup = { track, car, ghost: ghost?.look ?? null, reducedMotion };
    const goFlat = () => {
      if (cancelled || !canvas.current) return;
      renderer.current?.dispose();
      try {
        renderer.current = createFlatRenderer(canvas.current, setup);
        setKind("2d");
      } catch {
        renderer.current = null;
      }
    };
    if (!hasWebGL()) goFlat();
    else {
      import("@/components/games/racing-three")
        .then((mod) => {
          if (cancelled || !host.current) return;
          try {
            renderer.current = mod.createThreeRenderer(host.current, setup, () => {
              webglKnown = false;
              goFlat();
            });
            setKind("3d");
          } catch {
            goFlat();
          }
        })
        .catch(goFlat);
    }
    return () => {
      cancelled = true;
      renderer.current?.dispose();
      renderer.current = null;
    };
  }, [track, car, ghost, reducedMotion]);

  // The grid before a race (and whenever the renderer changes while idle).
  useEffect(() => {
    if (phase === "idle" && kind) drawNow(1);
  }, [phase, kind, drawNow]);

  useEffect(() => {
    const el = host.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      renderer.current?.resize();
      setStageHeight(el.clientHeight);
      if (!session.current || phase !== "racing") drawNow(1);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [drawNow, phase]);

  const held = useCallback((): Held => {
    const out = { ...NO_HELD };
    for (const source of [keys.current, buttons.current]) for (const k of Object.keys(out) as (keyof Held)[]) out[k] ||= source[k];
    for (const side of pointers.current.values()) out[side] = true;
    return out;
  }, []);

  const stop = useCallback(() => {
    if (raf.current !== null) cancelAnimationFrame(raf.current);
    raf.current = null;
  }, []);
  useEffect(() => stop, [stop]);

  const stopListening = useRef<() => void>(() => {});

  const start = () => {
    if (disabled || phase === "countdown" || phase === "racing") return;
    unlockCelebrationSound();
    stop();
    keys.current = { ...NO_HELD };
    buttons.current = { ...NO_HELD };
    pointers.current.clear();
    const s = new RaceSession({ track, ghost: ghost?.symbols ?? null, autoThrottle, assist: assist ? { driver: assist } : null });
    session.current = s;
    lastBarrier.current = 0;
    setFinish(null);
    setPhase("countdown");
    setLapText(lapLabel(0));
    onStart?.();
    host.current?.focus();
    const clock = createTickAccumulator();
    let shownCount = -1;
    let goHidden = false;
    let laps = 0;
    let cornerSeen = -1;
    let cornerLap = 0;
    const onVisibility = () => {
      clock.reset();
      if (document.visibilityState === "hidden") {
        keys.current = { ...NO_HELD };
        buttons.current = { ...NO_HELD };
        pointers.current.clear();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    const frame = (now: number) => {
      const ticks = clock.frame(now);
      if (ticks > 0) s.advance(ticks, () => held());
      // 3, 2, 1, GO (counted in ticks).
      if (s.phase === "countdown") {
        const n = 3 - Math.floor(s.countdown / (COUNTDOWN_TICKS / 3));
        if (n !== shownCount) {
          shownCount = n;
          setCountdownText(String(n));
          announce(String(n));
        }
      } else if (shownCount !== 0) {
        shownCount = 0;
        setCountdownText(t.go);
        setPhase("racing");
        announce(t.go);
      } else if (s.car.tick > 50 && !goHidden) {
        goHidden = true;
        setCountdownText(null);
      }
      if (s.car.laps !== laps && s.car.finishTick === null) {
        laps = s.car.laps;
        const label = lapLabel(laps);
        setLapText(label);
        announce(label);
      }
      // Assisted runs: the next bend is announced about three seconds before it.
      if (assist && s.phase === "racing") {
        const lead = Math.max(8, Math.round((s.car.v * 180) / UNITS_PER_M / 3));
        for (let ci = 0; ci < track.corners.length; ci++) {
          const c = track.corners[ci];
          const ahead = (c.seg - s.car.seg + track.n) % track.n;
          if (ahead > 0 && ahead <= lead && (ci !== cornerSeen || cornerLap !== s.car.laps)) {
            cornerSeen = ci;
            cornerLap = s.car.laps;
            announce(format(t.cornerAhead, { kind: t.cornerKinds[c.kind], dir: t.cornerDirs[c.dir] }));
            break;
          }
        }
      }
      drawNow(clock.alpha());
      if (s.phase === "finished" || s.phase === "stopped") {
        document.removeEventListener("visibilitychange", onVisibility);
        raf.current = null;
        setPhase("done");
        setCountdownText(null);
        const ghostTicks = ghost?.finishTicks ?? null;
        const finishTicks = s.phase === "finished" ? s.car.finishTick : null;
        const outcome = ghost ? raceOutcome(finishTicks, ghostTicks) : finishTicks === null ? "unfinished" : "ahead";
        setFinish({ key: now, outcome });
        if (outcome === "ahead") playCelebrationApplause(Math.floor(now) >>> 0);
        else playCelebrationSound(Math.floor(now) >>> 0, renderGroanSound);
        onFinished({ stream: s.stream(), finishTicks, ghostTicks, outcome });
        return;
      }
      raf.current = requestAnimationFrame(frame);
    };
    raf.current = requestAnimationFrame(frame);
    stopListening.current = () => document.removeEventListener("visibilitychange", onVisibility);
  };
  useEffect(() => () => stopListening.current(), []);

  const abandon = () => {
    stop();
    stopListening.current();
    session.current = null;
    setPhase("idle");
    setCountdownText(null);
    setFinish(null);
  };

  // Keyboard: only while a race runs, so the page's own keys are left alone otherwise.
  const running = phase === "countdown" || phase === "racing";
  useEffect(() => {
    if (!running) return;
    const down = (e: KeyboardEvent) => {
      const key = KEYS[e.key];
      if (!key || e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
      e.preventDefault();
      keys.current[key] = true;
    };
    const up = (e: KeyboardEvent) => {
      const key = KEYS[e.key];
      if (key) keys.current[key] = false;
    };
    const clear = () => (keys.current = { ...NO_HELD });
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clear);
    };
  }, [running]);

  // Touch on the stage: the left half steers left, the right half right.
  const onStagePointer = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!running || (e.target as HTMLElement).closest("button")) return;
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, e.clientX - rect.left < rect.width / 2 ? "left" : "right");
  };
  const onStageRelease = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
  };
  const hold = (key: keyof Held, on: boolean) => () => {
    buttons.current[key] = on;
  };
  const holdProps = (key: keyof Held) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => {
      e.currentTarget.setPointerCapture?.(e.pointerId);
      hold(key, true)();
    },
    onPointerUp: hold(key, false),
    onPointerCancel: hold(key, false),
    onLostPointerCapture: hold(key, false),
    onContextMenu: (e: { preventDefault(): void }) => e.preventDefault(),
  });

  // The finish celebration on the stage (a cosmetic timer, never part of the race).
  const [shown, setShown] = useState<{ key: number; outcome: RaceOutcome } | null>(null);
  const [seenFinish, setSeenFinish] = useState<number | null>(null);
  if (finish && finish.key !== seenFinish) {
    setSeenFinish(finish.key);
    setShown(finish);
  }
  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(() => setShown(null), RACING_CELEBRATION_MS);
    return () => window.clearTimeout(timer);
  }, [shown]);
  const pieces = useMemo(() => (shown && shown.outcome === "ahead" ? soccerConfetti(shown.key >>> 0, stageHeight, car.body) : []), [shown, stageHeight, car.body]);
  const finishShout =
    shown?.outcome === "ahead" ? t.aheadShout : shown?.outcome === "level" ? t.levelShout : shown?.outcome === "behind" ? t.behindShout : t.stoppedShout;

  return (
    <div className="space-y-3">
      <div
        ref={host}
        role="application"
        tabIndex={0}
        aria-label={format(t.stageLabel, { track: trackName, number: String(car.number) })}
        aria-describedby={hintId}
        data-no-tab-swipe=""
        className="racing-stage relative aspect-[16/10] w-full overflow-hidden rounded-2xl bg-[#5b9bd5] outline-none focus-visible:ring-2 focus-visible:ring-accent"
        onPointerDown={onStagePointer}
        onPointerUp={onStageRelease}
        onPointerCancel={onStageRelease}
        onLostPointerCapture={onStageRelease}
      >
        <canvas ref={canvas} aria-hidden="true" className={kind === "2d" ? "block h-full w-full" : "hidden"} />
        {kind === null && <p className="absolute inset-0 grid place-items-center text-sm text-white">{t.loadingTrack}</p>}
        <canvas ref={minimap} aria-hidden="true" className="pointer-events-none absolute start-2 top-2 h-[5.5rem] w-[5.5rem]" />
        {phase !== "idle" && (
          <p aria-hidden="true" className="racing-chip pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 rounded-full px-3 py-1 text-sm font-bold">
            {lapText}
          </p>
        )}
        {countdownText && (
          <p key={countdownText} aria-hidden="true" className="racing-count pointer-events-none absolute inset-0 grid place-items-center font-display font-black">
            {countdownText}
          </p>
        )}
        {shown && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0" data-outcome={shown.outcome}>
            {!reducedMotion &&
              pieces.map((p, i) => (
                <span
                  key={`${shown.key}-${i}`}
                  data-shape={p.shape}
                  className="racing-confetti"
                  style={
                    {
                      "--fall": `${p.fallPx}px`,
                      "--x": `${p.leftPct}%`,
                      "--drift": `${p.driftPx}px`,
                      "--rot": `${p.rotateDeg}deg`,
                      "--delay": `${p.delayMs}ms`,
                      "--dur": `${p.durationMs}ms`,
                      "--size": `${p.sizePx}px`,
                      "--color": p.color,
                    } as CSSProperties
                  }
                />
              ))}
            <p className="racing-finish-text absolute inset-0 grid place-items-center px-3 text-center font-display font-black">{finishShout}</p>
          </div>
        )}
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => {
            setCelebrationSoundMuted(!muted);
            if (muted) unlockCelebrationSound();
          }}
          aria-pressed={!muted}
          aria-label={muted ? words.celebration.unmute : words.celebration.mute}
          className="absolute end-2 top-2 grid h-11 w-11 place-items-center rounded-full bg-black/55 text-white"
        >
          {muted ? <VolumeX size={18} aria-hidden="true" /> : <Volume2 size={18} aria-hidden="true" />}
        </button>
        {(phase === "idle" || phase === "done") && !disabled && (
          <div className="absolute inset-x-0 bottom-3 grid place-items-center">
            <button type="button" onClick={start} className="racing-start inline-flex min-h-12 items-center rounded-full px-6 text-base font-bold shadow-[var(--shadow-sm)]">
              {phase === "done" ? t.raceAgain : t.start}
            </button>
          </div>
        )}
      </div>
      {kind === "2d" && <p className="text-xs text-foreground-soft">{t.flatNotice}</p>}

      <div dir="ltr" data-no-tab-swipe="" className="racing-controls grid grid-cols-4 gap-2">
        <button type="button" aria-label={t.steerLeft} disabled={!running || Boolean(assist)} {...holdProps("left")} className="racing-key grid min-h-14 place-items-center rounded-2xl border border-line bg-surface disabled:opacity-40">
          <ChevronLeft size={26} aria-hidden="true" />
        </button>
        <button type="button" aria-label={t.steerRight} disabled={!running || Boolean(assist)} {...holdProps("right")} className="racing-key grid min-h-14 place-items-center rounded-2xl border border-line bg-surface disabled:opacity-40">
          <ChevronRight size={26} aria-hidden="true" />
        </button>
        <button type="button" disabled={!running} {...holdProps("brake")} className="racing-key min-h-14 rounded-2xl border border-line bg-surface px-1 text-sm font-semibold disabled:opacity-40">
          {t.brake}
        </button>
        {autoThrottle || assist ? (
          <span className="grid min-h-14 place-items-center rounded-2xl border border-dashed border-line px-1 text-center text-xs text-foreground-soft">{t.autoOn}</span>
        ) : (
          <button type="button" disabled={!running} {...holdProps("gas")} className="racing-key min-h-14 rounded-2xl border border-line bg-surface px-1 text-sm font-semibold disabled:opacity-40">
            {t.accelerate}
          </button>
        )}
      </div>
      <p id={hintId} className="text-xs text-foreground-soft">
        {assist ? t.assistedKeys : t.keyboardHint}
      </p>
      {running && (
        <button type="button" onClick={abandon} className="inline-flex min-h-11 items-center rounded-full border border-line px-4 text-sm font-medium hover:border-accent hover:text-accent">
          {t.stopRace}
        </button>
      )}
    </div>
  );
}
