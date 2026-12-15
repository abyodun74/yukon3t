"use client";

import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from "react";
import { Capacitor } from "@capacitor/core";
import { Volume2, VolumeX } from "lucide-react";
import { useGamesText } from "@/components/games/games-text";
import { createFlatRenderer } from "@/components/games/bowling-flat";
import { createPlaybackTracker, type BowlingRenderer, type PlaybackItem } from "@/components/games/bowling-renderer";
import { bowlingSoundDiagnostics, playBowlingThrow, releaseBowlingSound, setBowlingSoundOff, unlockBowlingSound, useBowlingSoundOff } from "@/components/games/bowling-sound";
import { aimText, curveText, positionText } from "@/components/games/bowling-text";
import { format } from "@/lib/i18n/locales";
import {
  ROLL_ANGLE_MAX,
  ROLL_ANGLE_MIN,
  ROLL_HOOK_MAX,
  ROLL_POWER_MAX,
  ROLL_POWER_MIN,
  ROLL_X_MAX,
  ROLL_X_MIN,
  type Roll,
} from "@/lib/games/bowling/roll";

// The Bowling lane (Games hub Phase 10): the 3D view (bowling-three.ts, loaded with a dynamic import only here and only
// when WebGL works, so three.js stays out of every other route's bundle) or the flat canvas (bowling-flat.ts: no WebGL,
// the 3D code failed to load, or the WebGL context was lost), and every way to aim a throw:
// - tap or drag on the lane to point the throw at that spot (the aim follows the finger);
// - four native range inputs: where to stand across the lane, the aim, the power and the curve (arrow keys work, and
//   Enter in any of them rolls the ball); the Roll button is at least 44px;
// - left and right are always as seen by the bowler (the ranges are dir="ltr" in every language);
// - the stage has `touch-action: pan-y` (CSS .bowling-stage: a vertical swipe on it still scrolls the page, a sideways
//   drag aims) and data-no-tab-swipe; a touch aims only once it moves sideways or lifts as a tap, so a scroll that
//   starts on the lane (the browser cancels the pointer) never changes the aim.
// No clocks: nothing here times a choice; a throw is four small integers (roll.ts). Playback of a throw already
// simulated is cosmetic only.

export type BowlingPlayback = PlaybackItem;

type Props = {
  /** Pins standing (bits). */
  standing: number;
  ballColor: string;
  /** "Player 2 to bowl" etc., for the lane's label. */
  who: string;
  /** Whether the controls show (the person's turn); hidden during the computer's turn, playbacks and the end. */
  canRoll: boolean;
  /** Changes on every new throw, so the aim starts fresh only when a new player steps up. */
  turnKey: string;
  playback: BowlingPlayback | null;
  onPlaybackDone: (key: number) => void;
  onRoll: (roll: Roll) => void;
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

// TEMP-DIAG (remove with <TempDiagnostics/> below): why the lane chose its renderer, and how long that took.
const laneDiag: { chosen: string; reason: string; chosenMs: number | null; importMs: number | null; createMs: number | null } = {
  chosen: "null",
  reason: "(not chosen yet)",
  chosenMs: null,
  importMs: null,
  createMs: null,
};

function probeWebGL(type: "webgl2" | "webgl", strict: boolean): string {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext(type, { failIfMajorPerformanceCaveat: strict }) as WebGLRenderingContext | null;
    if (!gl) return "false";
    let out = "true";
    try {
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      if (ext) out += ` renderer=${String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL))} vendor=${String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL))}`;
      else out += " (no WEBGL_debug_renderer_info)";
      out += ` maxTex=${String(gl.getParameter(gl.MAX_TEXTURE_SIZE))}`;
    } catch (e) {
      out += ` (details failed: ${String(e)})`;
    }
    try {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      // Released best effort.
    }
    return out;
  } catch (e) {
    return `threw: ${String(e)}`.slice(0, 160);
  }
}

function collectDiagnostics(): string {
  const lines: string[] = [];
  try {
    lines.push("-- renderer --");
    lines.push(`chosen: ${laneDiag.chosen}`, `reason: ${laneDiag.reason}`);
    lines.push(`ms mount->chosen: ${laneDiag.chosenMs ?? "n/a"}`, `ms import(): ${laneDiag.importMs ?? "n/a"}`, `ms createThreeRenderer: ${laneDiag.createMs ?? "n/a"}`);
    lines.push("-- webgl probes (uncached) --");
    for (const type of ["webgl2", "webgl"] as const) {
      for (const strict of [true, false]) lines.push(`${type} failIfMajorPerformanceCaveat=${strict}: ${probeWebGL(type, strict)}`);
    }
    lines.push("-- audio --");
    for (const [k, v] of Object.entries(bowlingSoundDiagnostics())) lines.push(`${k}: ${typeof v === "object" && v !== null ? JSON.stringify(v) : String(v)}`);
    lines.push("-- environment --");
    lines.push(`userAgent: ${navigator.userAgent}`);
    lines.push(`window: ${window.innerWidth}x${window.innerHeight} dpr=${window.devicePixelRatio}`);
    let native = "unknown";
    try {
      native = String(Capacitor.isNativePlatform());
    } catch {
      // Unknown.
    }
    lines.push(`capacitorNative: ${native}`);
    let reduced = "unknown";
    try {
      reduced = String(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    } catch {
      // Unknown.
    }
    lines.push(`prefersReducedMotion: ${reduced}`);
  } catch (e) {
    lines.push(`diagnostics failed: ${String(e)}`);
  }
  return lines.join("\n");
}

/** TEMP-DIAG: collapsed panel; computes only when opened, on Refresh, and on each throw while open. Reads only, sends nothing. */
function TempDiagnostics({ version }: { version: number }) {
  const [open, setOpen] = useState(false);
  const [n, setN] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- n and version are refresh triggers only
  const text = useMemo(() => (open ? collectDiagnostics() : ""), [open, n, version]);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)} className="text-xs">
      <summary className="cursor-pointer font-mono">Diagnostics (temporary)</summary>
      {open && (
        <div className="mt-2 space-y-2">
          <button type="button" onClick={() => setN((v) => v + 1)} className="min-h-11 rounded-full border border-line px-4 font-mono">
            Refresh
          </button>
          <pre className="whitespace-pre-wrap break-all font-mono text-[11px] leading-snug" dir="ltr">
            {text}
          </pre>
        </div>
      )}
    </details>
  );
}

/** Where a new bowler starts: the middle of the lane, straight, medium power, no curve (no line is suggested). */
const START: Roll = { x: 0, a: 0, p: 60, h: 0 };
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function BowlingLane(props: Props) {
  const { standing, ballColor, who, canRoll, turnKey, playback, onPlaybackDone, onRoll } = props;
  const { t: words } = useGamesText();
  const t = words.bowling;
  const host = useRef<HTMLDivElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const renderer = useRef<BowlingRenderer | null>(null);
  const [kind, setKind] = useState<"3d" | "2d" | null>(null);
  const [roll, setRoll] = useState<Roll>(START);
  const [seenTurn, setSeenTurn] = useState(turnKey);
  const dragging = useRef<{ touch: boolean; startX: number; aiming: boolean } | null>(null);
  // Which throw the current renderer was given (a renderer swap mid-throw replays it on the new one).
  const [tracker] = useState(createPlaybackTracker);
  const soundOff = useBowlingSoundOff();
  const ids = { x: useId(), a: useId(), p: useId(), h: useId() };

  // A new player stepping up starts from the usual line; the same player's next ball keeps their last settings.
  if (seenTurn !== turnKey) {
    setSeenTurn(turnKey);
    setRoll(START);
  }

  // Pick and start a renderer: 3D when WebGL works and the module loads, else the flat canvas.
  useEffect(() => {
    let cancelled = false;
    const t0 = Date.now(); // TEMP-DIAG
    const goFlat = () => {
      if (cancelled || !canvas.current) return;
      laneDiag.chosen = "2d"; // TEMP-DIAG
      laneDiag.chosenMs = Math.round(Date.now() - t0); // TEMP-DIAG
      renderer.current?.dispose();
      renderer.current = createFlatRenderer(canvas.current);
      setKind("2d");
    };
    laneDiag.reason = "probe-false"; // TEMP-DIAG
    if (!hasWebGL()) goFlat();
    else {
      const tImport = Date.now(); // TEMP-DIAG
      import("@/components/games/bowling-three")
        .then((mod) => {
          laneDiag.importMs = Math.round(Date.now() - tImport); // TEMP-DIAG
          if (cancelled || !host.current) return;
          const tCreate = Date.now(); // TEMP-DIAG
          try {
            renderer.current = mod.createThreeRenderer(host.current, () => {
              laneDiag.reason = "context-lost"; // TEMP-DIAG
              webglKnown = false;
              goFlat();
            });
            laneDiag.createMs = Math.round(Date.now() - tCreate); // TEMP-DIAG
            laneDiag.chosen = "3d"; // TEMP-DIAG
            laneDiag.reason = "ok"; // TEMP-DIAG
            laneDiag.chosenMs = Math.round(Date.now() - t0); // TEMP-DIAG
            setKind("3d");
          } catch (e) {
            laneDiag.createMs = Math.round(Date.now() - tCreate); // TEMP-DIAG
            laneDiag.reason = `create-threw:${e instanceof Error ? e.message : String(e)}`.slice(0, 200); // TEMP-DIAG
            goFlat();
          }
        })
        .catch((e) => {
          laneDiag.importMs = Math.round(Date.now() - tImport); // TEMP-DIAG
          laneDiag.reason = `import-failed:${e instanceof Error ? e.message : String(e)}`.slice(0, 200); // TEMP-DIAG
          goFlat();
        });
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
    const ro = new ResizeObserver(() => renderer.current?.resize());
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Keep the renderer's scene in step (not while a throw plays back).
  useEffect(() => {
    const r = renderer.current;
    if (!r || playback) return;
    // A playback taken away before its end (Skip) stops at once.
    if (tracker.clear()) r.stop();
    r.setScene({ standing, aim: canRoll ? roll : null, ballColor });
  }, [kind, standing, canRoll, roll, ballColor, playback, tracker]);

  // Play a throw back; the parent learns when it's done. `kind` changes when the lane goes flat mid-throw (WebGL context
  // lost): the new renderer hasn't got the throw yet, so it plays it from the start and still reports it done.
  useEffect(() => {
    const r = renderer.current;
    if (!playback || !r) return;
    // The sound starts when the renderer draws the throw's first frame, and starts again if the renderer was swapped
    // mid-throw (the new one replays the throw from the start), so what you hear stays on what you see.
    const startSound = () => playBowlingThrow({ before: playback.before, frames: playback.frames, falls: playback.falls, hook: playback.hook, seed: playback.key });
    tracker.sync(r, playback, onPlaybackDone, startSound);
  }, [playback, kind, onPlaybackDone, tracker]);
  useEffect(
    () => () => {
      renderer.current?.stop();
      releaseBowlingSound();
    },
    [],
  );

  const set = (patch: Partial<Roll>) => setRoll((r) => ({ ...r, ...patch }));
  const go = () => {
    // Inside the tap, so the browser lets the throw's sound play.
    unlockBowlingSound();
    if (canRoll) onRoll(roll);
  };

  // A point on the lane: aim the throw at it from where the ball stands (whole hundredths of a degree).
  const pick = (clientX: number, clientY: number) => {
    const p = renderer.current?.toLane(clientX, clientY);
    if (!p || p.y < 1500) return;
    const deg = (Math.atan2(p.x - roll.x, p.y) * 180) / Math.PI;
    set({ a: clamp(Math.round(deg * 10) * 10, ROLL_ANGLE_MIN, ROLL_ANGLE_MAX) });
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!canRoll || playback) return;
    if ((e.target as HTMLElement).closest("button")) return;
    const touch = e.pointerType === "touch";
    dragging.current = { touch, startX: e.clientX, aiming: !touch };
    // A mouse or pen aims at once; a finger waits: it may be the start of a page scroll (pan-y).
    if (!touch) {
      e.currentTarget.setPointerCapture?.(e.pointerId);
      pick(e.clientX, e.clientY);
    }
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = dragging.current;
    if (!d) return;
    if (!d.aiming && Math.abs(e.clientX - d.startX) >= 8) {
      d.aiming = true;
      e.currentTarget.setPointerCapture?.(e.pointerId);
    }
    if (d.aiming) pick(e.clientX, e.clientY);
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = dragging.current;
    dragging.current = null;
    // A finger lifted without the page scrolling: a tap (or the end of a sideways drag) aims there.
    if (d?.touch) pick(e.clientX, e.clientY);
  };
  const onPointerCancel = () => {
    // The browser took the gesture for a page scroll: the aim stays as it was.
    dragging.current = null;
  };

  const pos = positionText(t, roll.x);
  const aim = aimText(t, roll.a);
  const curve = curveText(t, roll.h);
  const power = format(t.controls.powerValue, { n: roll.p });

  return (
    <div className="space-y-4">
      <div
        ref={host}
        role="img"
        aria-label={format(t.laneLabel, { who })}
        data-no-tab-swipe=""
        className="bowling-stage relative aspect-[16/10] w-full overflow-hidden rounded-2xl bg-[#111827]"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        <canvas ref={canvas} aria-hidden="true" className={kind === "2d" ? "block h-full w-full" : "hidden"} />
        {kind === null && <p className="absolute inset-0 grid place-items-center text-sm text-white">{t.loadingLane}</p>}
      </div>
      <button
        type="button"
        aria-pressed={!soundOff}
        title={soundOff ? t.sound.off : t.sound.on}
        onClick={() => {
          setBowlingSoundOff(!soundOff);
          if (soundOff) unlockBowlingSound();
        }}
        className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-medium hover:border-accent hover:text-accent"
      >
        {soundOff ? <VolumeX size={16} aria-hidden="true" /> : <Volume2 size={16} aria-hidden="true" />}
        {t.sound.label}
      </button>
      {kind === "2d" && <p className="text-xs text-foreground-soft">{t.flatNotice}</p>}
      <TempDiagnostics version={playback?.key ?? 0} />

      {canRoll && !playback && (
        <div className="space-y-3">
          <p className="text-xs text-foreground-soft">{t.controls.pointerHint}</p>
          <div
            className="grid gap-3 sm:grid-cols-2"
            onKeyDown={(e) => {
              if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
                e.preventDefault();
                go();
              }
            }}
          >
            <label htmlFor={ids.x} className="space-y-1 text-sm font-medium">
              <span className="block">
                {t.controls.positionLabel}: {pos}
              </span>
              <input
                id={ids.x}
                type="range"
                dir="ltr"
                min={ROLL_X_MIN}
                max={ROLL_X_MAX}
                step={10}
                value={roll.x}
                aria-valuetext={pos}
                onChange={(e) => set({ x: Number(e.target.value) })}
                className="min-h-11 w-full"
              />
            </label>
            <label htmlFor={ids.a} className="space-y-1 text-sm font-medium">
              <span className="block">
                {t.controls.aimLabel}: {aim}
              </span>
              <input
                id={ids.a}
                type="range"
                dir="ltr"
                min={ROLL_ANGLE_MIN}
                max={ROLL_ANGLE_MAX}
                step={10}
                value={roll.a}
                aria-valuetext={aim}
                onChange={(e) => set({ a: Number(e.target.value) })}
                className="min-h-11 w-full"
              />
            </label>
            <label htmlFor={ids.p} className="space-y-1 text-sm font-medium">
              <span className="block">
                {t.controls.powerLabel}: {power}
              </span>
              <input
                id={ids.p}
                type="range"
                min={ROLL_POWER_MIN}
                max={ROLL_POWER_MAX}
                value={roll.p}
                aria-valuetext={power}
                onChange={(e) => set({ p: Number(e.target.value) })}
                className="min-h-11 w-full"
              />
              <span className="block text-xs font-normal text-foreground-soft">{t.controls.powerHint}</span>
            </label>
            <label htmlFor={ids.h} className="space-y-1 text-sm font-medium">
              <span className="block">
                {t.controls.curveLabel}: {curve}
              </span>
              <input
                id={ids.h}
                type="range"
                dir="ltr"
                min={-ROLL_HOOK_MAX}
                max={ROLL_HOOK_MAX}
                value={roll.h}
                aria-valuetext={curve}
                onChange={(e) => set({ h: Number(e.target.value) })}
                className="min-h-11 w-full"
              />
            </label>
          </div>
          <button type="button" onClick={go} className="inline-flex min-h-11 items-center justify-center rounded-full bg-accent px-6 text-sm font-semibold text-accent-ink">
            {t.controls.roll}
          </button>
          <p className="text-xs text-foreground-soft">{t.controls.keyboardHint}</p>
        </div>
      )}
    </div>
  );
}
