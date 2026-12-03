"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Crosshair, Move } from "lucide-react";
import { useGamesText } from "@/components/games/games-text";
import { createCanvasRenderer } from "@/components/games/cue-canvas";
import type { CueRenderer, CueView } from "@/components/games/cue-renderer";
import { format } from "@/lib/i18n/locales";
import { aimGuide } from "@/lib/games/cue/aim";
import { suggestedAngle } from "@/lib/games/cue/bot";
import { ANGLE_UNITS, wrapUnits } from "@/lib/games/cue/det-math";
import type { ShotFrames } from "@/lib/games/cue/physics";
import { canPlaceCueBall, type CueState } from "@/lib/games/cue/rules";
import { SHOT_POWER_MAX, SHOT_POWER_MIN, SHOT_SPIN_MAX, type Shot } from "@/lib/games/cue/shot";
import { defaultPlacement, tableFor, type CueGameKey, type Point } from "@/lib/games/cue/table";

// The cue table (Pool and Snooker, Games hub Phase 5): the 3D view (cue-three.ts, loaded with a dynamic import only
// here and only when WebGL works, so three.js stays out of every other route's bundle) or the 2D top-down canvas
// (cue-canvas.ts: no WebGL, the 3D code failed to load, or the WebGL context was lost), and every way to take a shot:
// - pointer / touch on the table: seen from above, a press or drag aims at that point; from behind the cue ball, a
//   sideways drag turns the aim; with the cue ball in hand, a press or drag places it (inside the allowed area);
// - keyboard: the Aim slider (arrows turn 0.1 degree, Shift 2 degrees, Page Up/Down 10 degrees), Strength and the two
//   spin sliders (native range inputs: arrows), and Enter in any of them shoots; with the cue ball in hand the
//   position control moves it with the arrows (Shift: further) and Enter puts it down;
// - every control is at least 44px tall, the table has `touch-action: none` (CSS .cue-stage) and data-no-tab-swipe so a
//   drag never scrolls the page or switches tabs.
// No clocks: nothing here times the player. The shot the parent gets is integers only (cue/shot.ts).

export type CuePlayback = { key: number; frames: ShotFrames; ids: number[] };

type Props = {
  game: CueGameKey;
  state: CueState;
  /** It's this person's shot and nothing is playing or being checked. */
  canShoot: boolean;
  playback: CuePlayback | null;
  onPlaybackDone: (key: number) => void;
  onShoot: (shot: Shot) => void;
  /** A ball's spoken name ("the 3, solid", "the pink (5)"). */
  ballName: (id: number) => string;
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

const AIM_STEP = 10;
const AIM_STEP_FAST = 200;
const AIM_STEP_PAGE = 1000;
const PLACE_STEP = 10;
const PLACE_STEP_FAST = 60;

function cueFrom(state: CueState): Point | null {
  const cue = state.balls.find((b) => b.id === 0);
  return cue && cue.on ? { x: cue.x, y: cue.y } : null;
}

export function CueTable({ game, state, canShoot, playback, onPlaybackDone, onShoot, ballName }: Props) {
  const { t: words, locale } = useGamesText();
  const t = words.cue;
  const spec = tableFor(game);
  const host = useRef<HTMLDivElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const renderer = useRef<CueRenderer | null>(null);
  const [kind, setKind] = useState<"3d" | "2d" | null>(null);
  const [view, setView] = useState<CueView>("behind");
  const inHand = canShoot ? state.inHand : null;
  const [place, setPlace] = useState<Point | null>(null);
  const [placed, setPlaced] = useState(false);
  const [angle, setAngle] = useState(0);
  const [power, setPower] = useState(45);
  const [side, setSide] = useState(0);
  const [follow, setFollow] = useState(0);
  const drag = useRef<{ x: number; mode: "aim-turn" | "aim-point" | "place" } | null>(null);
  const ids = { aim: useId(), power: useId(), side: useId(), follow: useId(), view: useId() };
  const playingKey = useRef<number | null>(null);

  // A new turn: aim at the nearest ball that's on; in hand: the cue ball starts at the area's usual spot.
  const turnKey = `${state.shots}:${canShoot}`;
  const [seenTurn, setSeenTurn] = useState<string | null>(null);
  if (seenTurn !== turnKey) {
    setSeenTurn(turnKey);
    if (canShoot) {
      const start = state.inHand ? defaultPlacement(spec, state.inHand) : cueFrom(state);
      setPlace(state.inHand ? start : null);
      setPlaced(false);
      setSide(0);
      setFollow(0);
      if (start) setAngle(suggestedAngle(state, start));
    }
  }

  const placing = !!inHand && !placed;
  const from: Point | null = inHand ? place : cueFrom(state);
  const placeValid = !!inHand && !!place && canPlaceCueBall(state, Math.round(place.x), Math.round(place.y));

  const guide = useMemo(
    () => (from && canShoot && !placing ? aimGuide(spec, state.balls, from, angle) : null),
    [from, canShoot, placing, spec, state.balls, angle],
  );

  // Pick and start a renderer: 3D when WebGL works and the module loads, else the flat canvas.
  useEffect(() => {
    let cancelled = false;
    const goFlat = () => {
      if (cancelled || !canvas.current) return;
      renderer.current?.dispose();
      renderer.current = createCanvasRenderer(canvas.current);
      setKind("2d");
      setView("above");
    };
    if (!hasWebGL()) goFlat();
    else {
      import("@/components/games/cue-three")
        .then((mod) => {
          if (cancelled || !host.current) return;
          try {
            renderer.current = mod.createThreeRenderer(host.current, game, () => {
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
  }, [game]);

  useEffect(() => {
    const el = host.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => renderer.current?.resize());
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Keep the renderer's scene and view in step.
  useEffect(() => {
    const r = renderer.current;
    if (!r || playback) return;
    r.setView(placing ? "above" : view);
    r.setScene({
      game,
      balls: state.balls,
      hideCue: !!inHand,
      aim: from && guide ? { from, angle, guide } : null,
      place: placing && place ? { x: place.x, y: place.y, valid: placeValid } : inHand && place ? { x: place.x, y: place.y, valid: true } : null,
    });
  }, [kind, game, state.balls, inHand, from, guide, angle, place, placing, placeValid, view, playback]);

  // Play a shot back; the parent learns when it's done.
  useEffect(() => {
    const r = renderer.current;
    if (!playback || !r) return;
    if (playingKey.current === playback.key) return;
    playingKey.current = playback.key;
    r.play(playback.frames, playback.ids, () => onPlaybackDone(playback.key));
  }, [playback, kind, onPlaybackDone]);
  useEffect(() => () => renderer.current?.stop(), []);

  const shoot = useCallback(() => {
    if (!canShoot || placing || !from) return;
    const shot: Shot = { angle, power, side, follow };
    if (inHand) {
      if (!placeValid || !place) return;
      shot.place = { x: Math.round(place.x), y: Math.round(place.y) };
    }
    onShoot(shot);
  }, [canShoot, placing, from, angle, power, side, follow, inHand, placeValid, place, onShoot]);

  const putDown = () => {
    if (placeValid) setPlaced(true);
  };

  // ---------- Pointer ----------

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!canShoot || playback || !renderer.current) return;
    const p = renderer.current.toTable(e.clientX, e.clientY);
    if (!p) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    if (placing) {
      drag.current = { x: e.clientX, mode: "place" };
      setPlace(p);
      return;
    }
    const above = kind === "2d" || view === "above";
    drag.current = { x: e.clientX, mode: above ? "aim-point" : "aim-turn" };
    if (above && from) aimAt(p);
  };

  const aimAt = (p: Point) => {
    if (!from) return;
    const dx = p.x - from.x;
    const dy = p.y - from.y;
    if (dx * dx + dy * dy < 4) return;
    // Display-side input only: rounded to whole units, the shot is integers either way.
    setAngle(wrapUnits(Math.round((Math.atan2(dy, dx) * ANGLE_UNITS) / (2 * Math.PI))));
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || !renderer.current) return;
    if (d.mode === "aim-turn") {
      const dx = e.clientX - d.x;
      d.x = e.clientX;
      setAngle((a) => wrapUnits(a + Math.round(dx * 12)));
      return;
    }
    const p = renderer.current.toTable(e.clientX, e.clientY);
    if (!p) return;
    if (d.mode === "place") setPlace(p);
    else aimAt(p);
  };

  const onPointerUp = () => {
    drag.current = null;
  };

  // ---------- Keyboard ----------

  const enterShoots = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      shoot();
    }
  };

  const onAimKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? AIM_STEP_FAST : AIM_STEP;
    let delta = 0;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") delta = step;
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") delta = -step;
    else if (e.key === "PageUp") delta = AIM_STEP_PAGE;
    else if (e.key === "PageDown") delta = -AIM_STEP_PAGE;
    else return enterShoots(e);
    e.preventDefault();
    setAngle((a) => wrapUnits(a + delta));
  };

  const onPlaceKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      putDown();
      return;
    }
    const step = e.shiftKey ? PLACE_STEP_FAST : PLACE_STEP;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const m = moves[e.key];
    if (!m || !place) return;
    e.preventDefault();
    setPlace({ x: place.x + m[0], y: place.y + m[1] });
  };

  const degrees = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(angle / 100);
  const aimText = guide?.targetId != null ? format(t.aimTowards, { degrees, ball: ballName(guide.targetId) }) : format(t.aimValue, { degrees });
  const spinText = (value: number, neg: string, pos: string) =>
    value === 0 ? t.spinNone : format(value < 0 ? neg : pos, { n: String(Math.abs(value)) });
  const placeText = place
    ? format(placeValid ? t.placeAt : t.placeAtInvalid, {
        across: String(Math.round((place.x / spec.width) * 100)),
        down: String(Math.round((place.y / spec.height) * 100)),
      })
    : "";

  const control = "min-h-11 w-full";
  const button =
    "inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold disabled:opacity-50";

  return (
    <div className="space-y-4">
      <div
        ref={host}
        role="img"
        aria-label={format(t.tableLabel, { game: words.names[game] })}
        data-no-tab-swipe=""
        className="cue-stage relative aspect-[16/10] w-full overflow-hidden rounded-2xl bg-[#10151a]"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <canvas ref={canvas} aria-hidden="true" className={kind === "2d" ? "block h-full w-full" : "hidden"} />
        {kind === null && <p className="absolute inset-0 grid place-items-center text-sm text-white">{t.loadingTable}</p>}
      </div>
      {kind === "2d" && <p className="text-xs text-foreground-soft">{t.flatNotice}</p>}

      <div className="flex flex-wrap items-center gap-2">
        {kind === "3d" && (
          <fieldset className="flex flex-wrap items-center gap-1" disabled={placing}>
            <legend className="sr-only">{t.view.label}</legend>
            {(["behind", "above"] as const).map((v) => (
              <label
                key={v}
                className={`inline-flex min-h-11 cursor-pointer items-center rounded-full border px-3 text-sm font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${
                  view === v ? "border-accent bg-accent text-accent-ink" : "border-line"
                }`}
              >
                <input type="radio" name={ids.view} className="sr-only" checked={view === v} onChange={() => setView(v)} />
                {t.view[v]}
              </label>
            ))}
          </fieldset>
        )}
      </div>

      {placing ? (
        <div className="space-y-3 rounded-xl border border-line bg-surface p-3">
          <p className="text-sm">{format(t.placeHint, { where: t.placeAreas[inHand!] })}</p>
          <div
            role="application"
            tabIndex={0}
            aria-label={t.placeLabel}
            aria-describedby={`${ids.aim}-place`}
            onKeyDown={onPlaceKey}
            className="flex min-h-11 items-center gap-2 rounded-xl border border-line px-3 text-sm focus:border-accent focus:outline-none"
          >
            <Move size={16} aria-hidden="true" />
            <span id={`${ids.aim}-place`} aria-live="polite">
              {placeText}
            </span>
          </div>
          <button
            type="button"
            onClick={putDown}
            disabled={!placeValid}
            className={`${button} bg-accent text-accent-ink`}
          >
            {t.placeConfirm}
          </button>
          {!placeValid && <p className="text-sm">{t.placeInvalid}</p>}
        </div>
      ) : (
        <div className="space-y-3" onKeyDown={(e) => e.target instanceof HTMLInputElement && enterShoots(e)}>
          <div className="space-y-1">
            <span id={ids.aim} className="block text-sm font-medium">
              {t.aimLabel}
            </span>
            <div
              role="slider"
              tabIndex={canShoot ? 0 : -1}
              aria-labelledby={ids.aim}
              aria-valuemin={0}
              aria-valuemax={359.99}
              aria-valuenow={angle / 100}
              aria-valuetext={aimText}
              aria-disabled={!canShoot}
              onKeyDown={onAimKey}
              className="flex min-h-11 items-center gap-2 rounded-xl border border-line bg-surface px-3 text-sm focus:border-accent focus:outline-none"
            >
              <Crosshair size={16} aria-hidden="true" />
              <span>{aimText}</span>
            </div>
            <p className="text-xs text-foreground-soft">{kind === "3d" && view === "behind" ? t.dragTurnHint : t.dragPointHint}</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <label htmlFor={ids.power} className="space-y-1 text-sm font-medium">
              <span className="block">
                {t.powerLabel}: {power}
              </span>
              <input
                id={ids.power}
                type="range"
                min={SHOT_POWER_MIN}
                max={SHOT_POWER_MAX}
                value={power}
                disabled={!canShoot}
                onChange={(e) => setPower(Number(e.target.value))}
                className={control}
              />
            </label>
            <label htmlFor={ids.side} className="space-y-1 text-sm font-medium">
              <span className="block">
                {t.sideLabel}: {spinText(side, t.spinLeft, t.spinRight)}
              </span>
              <input
                id={ids.side}
                type="range"
                min={-SHOT_SPIN_MAX}
                max={SHOT_SPIN_MAX}
                value={side}
                aria-valuetext={spinText(side, t.spinLeft, t.spinRight)}
                disabled={!canShoot}
                onChange={(e) => setSide(Number(e.target.value))}
                className={control}
              />
            </label>
            <label htmlFor={ids.follow} className="space-y-1 text-sm font-medium">
              <span className="block">
                {t.followLabel}: {spinText(follow, t.spinBack, t.spinTop)}
              </span>
              <input
                id={ids.follow}
                type="range"
                min={-SHOT_SPIN_MAX}
                max={SHOT_SPIN_MAX}
                value={follow}
                aria-valuetext={spinText(follow, t.spinBack, t.spinTop)}
                disabled={!canShoot}
                onChange={(e) => setFollow(Number(e.target.value))}
                className={control}
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <svg viewBox="-10 -10 20 20" className="h-11 w-11 shrink-0" aria-hidden="true">
              <circle r="9" fill="#f7f5ee" stroke="#5c5a52" strokeWidth="1" />
              <circle cx={(side / SHOT_SPIN_MAX) * 6} cy={(-follow / SHOT_SPIN_MAX) * 6} r="2" fill="#b3261e" />
            </svg>
            <button type="button" onClick={shoot} disabled={!canShoot} className={`${button} bg-accent text-accent-ink`}>
              {t.shoot}
            </button>
            {inHand && (
              <button
                type="button"
                onClick={() => setPlaced(false)}
                className={`${button} border border-line hover:border-accent hover:text-accent`}
              >
                {t.placeAgain}
              </button>
            )}
          </div>
          <p className="text-xs text-foreground-soft">{t.keyboardHint}</p>
        </div>
      )}
    </div>
  );
}
