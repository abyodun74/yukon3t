"use client";

import { useEffect, useState, useSyncExternalStore, type CSSProperties } from "react";
import { PartyPopper, Volume2, VolumeX, X } from "lucide-react";
import { OverlayPortal, useOverlayZ } from "@/components/overlay-root";
import { useCelebrationSoundMuted } from "@/lib/celebration-sound";
import { isLowEndDevice } from "@/lib/heart-burst";
import {
  LEVEL_CELEBRATION_CONFETTI,
  LEVEL_CELEBRATION_CONFETTI_LOW_END,
  LEVEL_CELEBRATION_SHOW_MS,
  confettiPlan,
} from "@/lib/level-celebration";
import { dismissLevelCelebration, toggleCelebrationSound, useLevelCelebration } from "@/lib/level-celebration-store";

// The level-unlock celebration (src/lib/level-celebration.ts): a short message at the top of the screen, confetti and
// applause. Mounted once in the root layout for members; a game shows it through celebrateLevel
// (level-celebration-store.ts).
// - Layer "toast" (overlay-layers.ts), through the root overlay host: above the game's sheet, never part of the layout
//   (no shift). The whole layer is pointer-events: none except its two buttons, so it never blocks a tap or typing.
// - The message is in a polite live region (role="status") that exists before any celebration, so screen readers
//   announce it. It goes by itself after LEVEL_CELEBRATION_SHOW_MS (paused while a button has focus or a pointer), or
//   with its 44px close button, or when the page is hidden; its other button mutes / unmutes the applause on this
//   device.
// - Reduced motion: no confetti and no entrance motion, the message only (the applause follows its own sound button).

function subscribeReducedMotion(onChange: () => void) {
  const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  query?.addEventListener?.("change", onChange);
  return () => query?.removeEventListener?.("change", onChange);
}

function readReducedMotion(): boolean {
  try {
    return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  } catch {
    return false;
  }
}

/** Server and first paint: reduced (nothing moves until the client knows). */
function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, readReducedMotion, () => true);
}

function Confetti({ seed }: { seed: number }) {
  const [pieces] = useState(() =>
    confettiPlan(
      seed,
      isLowEndDevice(typeof navigator === "undefined" ? undefined : navigator)
        ? LEVEL_CELEBRATION_CONFETTI_LOW_END
        : LEVEL_CELEBRATION_CONFETTI,
    ),
  );
  return (
    <div aria-hidden="true" className="absolute inset-0 overflow-hidden">
      {pieces.map((p, i) => (
        <span
          key={i}
          data-shape={p.shape}
          className="level-celebration-piece"
          style={
            {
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
    </div>
  );
}

export function LevelCelebrationLayer() {
  const shown = useLevelCelebration();
  const z = useOverlayZ("toast");
  const reduced = useReducedMotion();
  const muted = useCelebrationSoundMuted();
  const id = shown?.id ?? null;
  // Focus / a pointer on its buttons holds the timer, for this celebration only (a button removed by a close never
  // reports leaving, so the next celebration must not inherit it).
  const [held, setHeld] = useState<{ id: number | null; focus: boolean; pointer: boolean }>({ id: null, focus: false, pointer: false });
  const paused = held.id === id && (held.focus || held.pointer);
  const hold = (change: { focus?: boolean; pointer?: boolean }) =>
    setHeld((h) => ({ ...(h.id === id ? h : { focus: false, pointer: false }), ...change, id }));

  useEffect(() => {
    if (id === null || paused) return;
    const timer = setTimeout(() => dismissLevelCelebration(id), LEVEL_CELEBRATION_SHOW_MS);
    return () => clearTimeout(timer);
  }, [id, paused]);

  // Leaving the app ends it: it never waits on screen for the return (a hidden chat's cover comes back over the page
  // then, and this message sits above that cover).
  useEffect(() => {
    if (id === null) return;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") dismissLevelCelebration(id);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [id]);

  return (
    <OverlayPortal z={z}>
      <div className="pointer-events-none fixed inset-0" style={{ zIndex: z }}>
        {shown && !reduced && <Confetti key={shown.id} seed={shown.seed} />}
        <div className="absolute inset-x-0 top-0 flex justify-center pe-[max(1rem,env(safe-area-inset-right))] ps-[max(1rem,env(safe-area-inset-left))] pt-[calc(0.75rem+max(env(safe-area-inset-top),var(--status-bar-inset-top,0px)))]">
          <section
            lang={shown?.locale}
            dir={shown?.dir}
            className={
              shown
                ? "level-celebration-card flex w-full max-w-sm items-start gap-3 rounded-2xl bg-surface p-3 text-foreground shadow-lg ring-1 ring-line"
                : "sr-only"
            }
            onFocus={() => hold({ focus: true })}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hold({ focus: false });
            }}
            onPointerEnter={() => hold({ pointer: true })}
            onPointerLeave={() => hold({ pointer: false })}
          >
            {shown && (
              <span aria-hidden="true" className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
                <PartyPopper size={20} />
              </span>
            )}
            <div role="status" aria-live="polite" aria-atomic="true" className="min-w-0 flex-1 self-center">
              {shown && (
                <>
                  <p className="text-base font-semibold">{shown.title}</p>
                  <p className="text-sm">{shown.message}</p>
                </>
              )}
            </div>
            {shown && (
              <div className="pointer-events-auto -my-1 -me-1 flex shrink-0">
                <button
                  type="button"
                  onClick={toggleCelebrationSound}
                  aria-label={muted ? shown.unmuteLabel : shown.muteLabel}
                  title={muted ? shown.unmuteLabel : shown.muteLabel}
                  className="flex h-11 w-11 items-center justify-center rounded-full text-foreground-soft hover:text-foreground"
                >
                  {muted ? <VolumeX size={18} aria-hidden="true" /> : <Volume2 size={18} aria-hidden="true" />}
                </button>
                <button
                  type="button"
                  onClick={() => dismissLevelCelebration(shown.id)}
                  aria-label={shown.closeLabel}
                  title={shown.closeLabel}
                  className="flex h-11 w-11 items-center justify-center rounded-full text-foreground-soft hover:text-foreground"
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
            )}
          </section>
        </div>
      </div>
    </OverlayPortal>
  );
}
