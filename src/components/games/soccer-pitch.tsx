"use client";

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { Volume2, VolumeX } from "lucide-react";
import { useGamesText } from "@/components/games/games-text";
import { createFlatRenderer } from "@/components/games/soccer-flat";
import type { KitLook, SoccerRenderer } from "@/components/games/soccer-renderer";
import { format } from "@/lib/i18n/locales";
import { soccerConfetti } from "@/lib/games/soccer/confetti";
import { playCelebrationSound, setCelebrationSoundMuted, unlockCelebrationSound, useCelebrationSoundMuted } from "@/lib/celebration-sound";
import { renderGoalSound, renderGroanSound } from "@/lib/goal-sound";
import { SOCCER_CELEBRATION_MS } from "@/lib/games/soccer/palette";
import {
  AIM_COLS,
  AIM_ROWS,
  AIM_X_CM,
  AIM_Y_CM,
  CURL_MAX,
  KEEPER_COLS,
  KEEPER_ROWS,
  KEEPER_ZONE_X_CM,
  KEEPER_ZONE_Y_CM,
  POWER_MAX,
  POWER_MIN,
  type Dive,
  type Kick,
  type KickResult,
} from "@/lib/games/soccer/resolver";
import { diveKey } from "@/components/games/soccer-text";

// The Penalty Shootout pitch (Games hub Phase 7): the 3D view (soccer-three.ts, loaded with a dynamic import only here
// and only when WebGL works, so three.js stays out of every other route's bundle) or the flat canvas (soccer-flat.ts: no
// WebGL, the 3D code failed to load, or the WebGL context was lost), and every way to make a choice:
// - kicking: tap or drag on the goal mouth to aim (the nearest of the 7 x 3 aim cells), or the aim grid below
//   (role="grid", one roving tab stop, arrow keys, Home/End; Enter takes the kick), Power and Curl as native range
//   inputs (arrow keys; Enter in them takes the kick too);
// - in goal: tap the goal or the 2 x 3 dive grid (same keys; Enter dives), then Dive;
// - left and right are always as seen from the penalty spot (the grids are dir="ltr" in every language);
// - every control is at least 44px; the stage has `touch-action: none` (CSS .soccer-stage) and data-no-tab-swipe.
// No clocks: nothing here times a choice. The kick or dive the parent gets is small integers only (resolver.ts).
// The goal celebration (big "GOOOOAL!" text, a kit-coloured flash and confetti that falls through the stage's own
// measured height, soccer/confetti.ts, transform/opacity tweens only, the confetti
// is dropped under reduced motion, where the text simply shows) and the quieter beat after a save or a miss; the synthesized crowd
// sound (goal-sound.ts) plays under reduced motion too, unless muted (the celebration's own per-device mute).

export type SoccerPlayback = { key: number; kick: Kick; result: KickResult };
export type SoccerCelebration = { key: number; kind: "goal" | "saved" | "miss"; flash: string; club: string; seed: number };

type Props = {
  kicker: KitLook;
  keeper: KitLook;
  /** "Comets number 9" / "Kites number 13", for the pitch's label. */
  kickerLabel: string;
  keeperLabel: string;
  /** What the controls do now; null hides them (the computer's turn, a playback, the end). */
  role: "kick" | "dive" | null;
  /** Changes on every new choice, so the controls start fresh. */
  turnKey: string;
  playback: SoccerPlayback | null;
  /** The last kick, shown at rest. */
  rest: KickResult | null;
  onPlaybackDone: (key: number) => void;
  onKick: (kick: Kick) => void;
  onDive: (dive: Dive) => void;
  celebration: SoccerCelebration | null;
};

/** Only decorative flourishes (the confetti) read this: the kick and the keeper's dive always play, and the sound too. */
function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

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

const ROW_KEYS = ["bottom", "middle", "top"] as const;
const COL_KEYS = ["c0", "c1", "c2", "c3", "c4", "c5", "c6"] as const;

function nearestCell(x: number, y: number): { col: number; row: number } {
  let best = { col: 3, row: 1, d: Infinity };
  for (let col = 0; col < AIM_COLS; col++)
    for (let row = 0; row < AIM_ROWS; row++) {
      const d = (AIM_X_CM[col] - x) ** 2 + (AIM_Y_CM[row] - y) ** 2;
      if (d < best.d) best = { col, row, d };
    }
  return { col: best.col, row: best.row };
}

function nearestZone(x: number, y: number): Dive {
  let best = { col: 1, row: 0, d: Infinity };
  for (let col = 0; col < KEEPER_COLS; col++)
    for (let row = 0; row < KEEPER_ROWS; row++) {
      const d = (KEEPER_ZONE_X_CM[col] - x) ** 2 + (KEEPER_ZONE_Y_CM[row] - y) ** 2;
      if (d < best.d) best = { col, row, d };
    }
  return { col: best.col, row: best.row };
}

export function SoccerPitch(props: Props) {
  const { kicker, keeper, kickerLabel, keeperLabel, role, turnKey, playback, rest, onPlaybackDone, onKick, onDive, celebration } = props;
  const { t: words } = useGamesText();
  const t = words.soccer;
  const host = useRef<HTMLDivElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const renderer = useRef<SoccerRenderer | null>(null);
  const [kind, setKind] = useState<"3d" | "2d" | null>(null);
  /** The stage's height in px: the goal confetti falls exactly through it (soccer/confetti.ts). */
  const [stageHeight, setStageHeight] = useState(240);
  const [aim, setAim] = useState({ col: 1, row: 0 });
  const [power, setPower] = useState(5);
  const [curl, setCurl] = useState(0);
  const [dive, setDive] = useState<Dive>({ col: 1, row: 0 });
  const [seenTurn, setSeenTurn] = useState(turnKey);
  const dragging = useRef(false);
  const playingKey = useRef<number | null>(null);
  const ids = { aim: useId(), dive: useId(), power: useId(), curl: useId() };
  const muted = useCelebrationSoundMuted();

  // A new choice starts fresh (aim low left at middling power, dive staying in the middle).
  if (seenTurn !== turnKey) {
    setSeenTurn(turnKey);
    setAim({ col: 1, row: 0 });
    setPower(5);
    setCurl(0);
    setDive({ col: 1, row: 0 });
  }

  // Pick and start a renderer: 3D when WebGL works and the module loads, else the flat canvas.
  useEffect(() => {
    let cancelled = false;
    const goFlat = () => {
      if (cancelled || !canvas.current) return;
      renderer.current?.dispose();
      renderer.current = createFlatRenderer(canvas.current);
      setKind("2d");
    };
    if (!hasWebGL()) goFlat();
    else {
      import("@/components/games/soccer-three")
        .then((mod) => {
          if (cancelled || !host.current) return;
          try {
            renderer.current = mod.createThreeRenderer(host.current, () => {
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
  }, []);

  useEffect(() => {
    const el = host.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      renderer.current?.resize();
      setStageHeight(el.clientHeight);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Keep the renderer's scene in step (not while a kick plays back).
  useEffect(() => {
    const r = renderer.current;
    if (!r || playback) return;
    r.setScene({
      kicker,
      keeper,
      aim: role === "kick" ? { x: AIM_X_CM[aim.col], y: AIM_Y_CM[aim.row] } : null,
      dive: role === "dive" ? dive : null,
      result: role ? null : rest,
    });
  }, [kind, kicker, keeper, role, aim, dive, rest, playback]);

  // Play a kick back; the parent learns when it's done.
  useEffect(() => {
    const r = renderer.current;
    if (!playback || !r || playingKey.current === playback.key) return;
    playingKey.current = playback.key;
    r.setScene({ kicker, keeper, aim: null, dive: null, result: null });
    r.play(playback.kick, playback.result, () => onPlaybackDone(playback.key));
  }, [playback, kind, kicker, keeper, onPlaybackDone]);
  useEffect(() => () => renderer.current?.stop(), []);

  // The celebration: shown for a moment (a cosmetic timer, never a game clock), with its sound.
  const [shown, setShown] = useState<SoccerCelebration | null>(null);
  const [seenCelebration, setSeenCelebration] = useState<number | null>(null);
  if (celebration && celebration.key !== seenCelebration) {
    setSeenCelebration(celebration.key);
    setShown(celebration);
  }
  useEffect(() => {
    if (!shown) return;
    if (shown.kind === "goal") playCelebrationSound(shown.seed, renderGoalSound);
    else playCelebrationSound(shown.seed, renderGroanSound);
    const timer = window.setTimeout(() => setShown(null), SOCCER_CELEBRATION_MS);
    return () => window.clearTimeout(timer);
  }, [shown]);
  const pieces = useMemo(() => (shown && shown.kind === "goal" ? soccerConfetti(shown.seed, stageHeight, shown.flash) : []), [shown, stageHeight]);

  const kick = () => {
    if (role !== "kick") return;
    unlockCelebrationSound();
    onKick({ col: aim.col, row: aim.row, power, curl });
  };
  const commitDive = () => {
    if (role !== "dive") return;
    unlockCelebrationSound();
    onDive(dive);
  };

  // ---------- Pointer on the goal ----------

  const pick = (clientX: number, clientY: number) => {
    const p = renderer.current?.toGoal(clientX, clientY);
    if (!p) return;
    if (role === "kick") setAim(nearestCell(p.x, p.y));
    else if (role === "dive") setDive(nearestZone(p.x, p.y));
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!role || playback) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragging.current = true;
    pick(e.clientX, e.clientY);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (dragging.current) pick(e.clientX, e.clientY);
  };
  const onPointerUp = () => {
    dragging.current = false;
  };

  // ---------- Keyboard on the grids ----------

  const gridKey = (e: KeyboardEvent<HTMLDivElement>, cols: number, rows: number, at: { col: number; row: number }, set: (v: { col: number; row: number }) => void, commit: () => void) => {
    let { col, row } = at;
    if (e.key === "ArrowLeft") col = Math.max(0, col - 1);
    else if (e.key === "ArrowRight") col = Math.min(cols - 1, col + 1);
    else if (e.key === "ArrowUp") row = Math.min(rows - 1, row + 1);
    else if (e.key === "ArrowDown") row = Math.max(0, row - 1);
    else if (e.key === "Home") col = 0;
    else if (e.key === "End") col = cols - 1;
    else if (e.key === "Enter") {
      e.preventDefault();
      commit();
      return;
    } else return;
    e.preventDefault();
    set({ col, row });
    const next = e.currentTarget.querySelector<HTMLElement>(`[data-cell="${col}-${row}"]`);
    next?.focus();
  };

  const aimText = (col: number, row: number) => format(t.aimCell, { row: t.aimRows[ROW_KEYS[row]], col: t.aimCols[COL_KEYS[col]] });
  const curlText = curl === 0 ? t.curlNone : format(curl < 0 ? t.curlLeft : t.curlRight, { n: String(Math.abs(curl)) });
  const flashStyle = shown ? ({ "--flash": shown.flash } as CSSProperties) : undefined;

  return (
    <div className="space-y-4">
      <div
        ref={host}
        role="img"
        aria-label={format(t.pitchLabel, { kicker: kickerLabel, keeper: keeperLabel })}
        data-no-tab-swipe=""
        className="soccer-stage relative aspect-[16/10] w-full overflow-hidden rounded-2xl bg-[#0b1d33]"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <canvas ref={canvas} aria-hidden="true" className={kind === "2d" ? "block h-full w-full" : "hidden"} />
        {kind === null && <p className="absolute inset-0 grid place-items-center text-sm text-white">{t.loadingPitch}</p>}
        {shown && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={flashStyle} data-kind={shown.kind}>
            {shown.kind === "goal" ? (
              <>
                <div className="soccer-flash absolute inset-0" />
                {!prefersReducedMotion() &&
                  pieces.map((p, i) => (
                    <span
                      key={`${shown.key}-${i}`}
                      data-shape={p.shape}
                      className="soccer-confetti"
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
                <p className="soccer-goal-text absolute inset-0 grid place-items-center px-2 text-center font-display font-black">{t.goalShout}</p>
              </>
            ) : (
              <p className="soccer-beat absolute inset-x-0 bottom-3 mx-auto w-fit rounded-full px-4 py-1.5 text-center text-lg font-bold">
                {shown.kind === "saved" ? t.savedShout : t.missShout}
              </p>
            )}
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
      </div>
      {kind === "2d" && <p className="text-xs text-foreground-soft">{t.flatNotice}</p>}

      {role === "kick" && (
        <div className="space-y-3">
          <p className="text-xs text-foreground-soft">{t.pointerHint}</p>
          <div>
            <span id={ids.aim} className="mb-1 block text-sm font-medium">
              {t.aimLabel}
            </span>
            <div
              role="grid"
              aria-labelledby={ids.aim}
              dir="ltr"
              data-no-tab-swipe=""
              className="soccer-grid grid gap-1 rounded-xl border border-line bg-surface p-1"
              onKeyDown={(e) => gridKey(e, AIM_COLS, AIM_ROWS, aim, setAim, kick)}
            >
              {[2, 1, 0].map((row) => (
                <div role="row" key={row} className="grid grid-cols-7 gap-1">
                  {Array.from({ length: AIM_COLS }, (_, col) => {
                    const on = aim.col === col && aim.row === row;
                    return (
                      <div
                        role="gridcell"
                        key={col}
                        data-cell={`${col}-${row}`}
                        tabIndex={on ? 0 : -1}
                        aria-selected={on}
                        aria-label={aimText(col, row)}
                        onClick={() => setAim({ col, row })}
                        className={`soccer-cell grid min-h-11 cursor-pointer place-items-center rounded-lg border text-xs font-bold ${
                          on ? "border-accent bg-accent text-accent-ink" : "border-line"
                        }`}
                      >
                        <span aria-hidden="true">{on ? "◎" : "·"}</span>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2" onKeyDown={(e) => {
            if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
              e.preventDefault();
              kick();
            }
          }}>
            <label htmlFor={ids.power} className="space-y-1 text-sm font-medium">
              <span className="block">
                {t.powerLabel}: {format(t.powerValue, { n: String(power) })}
              </span>
              <input
                id={ids.power}
                type="range"
                min={POWER_MIN}
                max={POWER_MAX}
                value={power}
                aria-valuetext={format(t.powerValue, { n: String(power) })}
                onChange={(e) => setPower(Number(e.target.value))}
                className="min-h-11 w-full"
              />
              <span className="block text-xs font-normal text-foreground-soft">{t.powerHint}</span>
            </label>
            <label htmlFor={ids.curl} className="space-y-1 text-sm font-medium">
              <span className="block">
                {t.curlLabel}: {curlText}
              </span>
              <input
                id={ids.curl}
                type="range"
                dir="ltr"
                min={-CURL_MAX}
                max={CURL_MAX}
                value={curl}
                aria-valuetext={curlText}
                onChange={(e) => setCurl(Number(e.target.value))}
                className="min-h-11 w-full"
              />
            </label>
          </div>
          <button type="button" onClick={kick} className="inline-flex min-h-11 items-center justify-center rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink">
            {t.kick}
          </button>
          <p className="text-xs text-foreground-soft">{t.kickKeyboardHint}</p>
        </div>
      )}

      {role === "dive" && (
        <div className="space-y-3">
          <p className="text-sm">{t.diveHint}</p>
          <div>
            <span id={ids.dive} className="mb-1 block text-sm font-medium">
              {t.diveLabel}
            </span>
            <div
              role="grid"
              aria-labelledby={ids.dive}
              dir="ltr"
              data-no-tab-swipe=""
              className="soccer-grid grid gap-1 rounded-xl border border-line bg-surface p-1"
              onKeyDown={(e) => gridKey(e, KEEPER_COLS, KEEPER_ROWS, dive, setDive, commitDive)}
            >
              {[1, 0].map((row) => (
                <div role="row" key={row} className="grid grid-cols-3 gap-1">
                  {Array.from({ length: KEEPER_COLS }, (_, col) => {
                    const on = dive.col === col && dive.row === row;
                    const label = t.diveZones[diveKey({ col, row })];
                    return (
                      <div
                        role="gridcell"
                        key={col}
                        data-cell={`${col}-${row}`}
                        tabIndex={on ? 0 : -1}
                        aria-selected={on}
                        aria-label={label}
                        onClick={() => setDive({ col, row })}
                        className={`soccer-cell grid min-h-12 cursor-pointer place-items-center rounded-lg border px-1 text-center text-xs font-semibold ${
                          on ? "border-accent bg-accent text-accent-ink" : "border-line"
                        }`}
                      >
                        <span aria-hidden="true">{label}</span>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
          <button type="button" onClick={commitDive} className="inline-flex min-h-11 items-center justify-center rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink">
            {t.dive}
          </button>
          <p className="text-xs text-foreground-soft">{t.diveKeyboardHint}</p>
        </div>
      )}
    </div>
  );
}
