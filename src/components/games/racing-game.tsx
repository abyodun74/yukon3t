"use client";

import { useCallback, useId, useRef, useState, useSyncExternalStore } from "react";
import { useGamesText } from "@/components/games/games-text";
import { RacingSolo } from "@/components/games/racing-solo";
import { RacingShared } from "@/components/games/racing-shared";
import type { DealInitial } from "@/components/games/memory-game";
import { format } from "@/lib/i18n/locales";
import { RACING_CARS } from "@/lib/games/racing/palette";

// Ghost Racing in the Games hub (Phase 8): "Against the computer" (RacingSolo: a time trial against the level's computer
// ghost, three levels and tracks, unlocks, checked on the server) or "Ghosts from your connections, Circles and Collabs"
// (RacingShared: race a run a connection or another member shared; asynchronous, nothing live, never opens a level). The car (colour and
// number) is chosen here for both. One polite live region for the whole game: laps, the 3-2-1-GO, corners in an assisted
// run, and how a race ended.

const noSubscription = () => () => {};
function useReducedMotion(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );
}

export function RacingGame({ viewerId, initial }: { viewerId: string; initial: DealInitial }) {
  const { t: words } = useGamesText();
  const t = words.racing;
  const [mode, setMode] = useState<"solo" | "shared">("solo");
  const [carId, setCarId] = useState(RACING_CARS[0].id);
  const [announcement, setAnnouncement] = useState("");
  const flip = useRef(false);
  const reducedMotion = useReducedMotion();
  const carSelect = useId();
  const car = RACING_CARS.find((c) => c.id === carId) ?? RACING_CARS[0];

  const announce = useCallback((text: string) => {
    flip.current = !flip.current;
    setAnnouncement(flip.current ? text : `${text} `);
  }, []);

  return (
    <div className="space-y-5">
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t.modeLabel}</legend>
        <div className="grid grid-cols-2 gap-1 rounded-2xl border border-line bg-surface p-1">
          {(["solo", "shared"] as const).map((value) => (
            <label
              key={value}
              className={`flex min-h-11 cursor-pointer items-center justify-center rounded-xl px-2 py-2 text-center text-sm font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${
                mode === value ? "bg-accent text-accent-ink shadow-[var(--shadow-sm)]" : "text-foreground hover:bg-accent-soft"
              }`}
            >
              <input type="radio" name="racing-mode" value={value} className="sr-only" checked={mode === value} onChange={() => setMode(value)} />
              {t.modes[value]}
            </label>
          ))}
        </div>
      </fieldset>

      <label htmlFor={carSelect} className="block space-y-1 text-sm font-medium">
        <span className="block">{t.carLabel}</span>
        <select id={carSelect} value={car.id} onChange={(e) => setCarId(e.target.value)} className="min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-base">
          {RACING_CARS.map((c) => (
            <option key={c.id} value={c.id}>
              {format(t.carName, { number: String(c.number), colour: t.carColors[c.id as keyof typeof t.carColors] })}
            </option>
          ))}
        </select>
      </label>

      {mode === "solo" ? (
        <RacingSolo viewerId={viewerId} initial={initial} car={car} reducedMotion={reducedMotion} announce={announce} />
      ) : (
        <RacingShared car={car} reducedMotion={reducedMotion} announce={announce} />
      )}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
