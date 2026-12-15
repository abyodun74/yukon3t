"use client";

import { useState } from "react";
import { useGamesText } from "@/components/games/games-text";
import { BowlingSolo } from "@/components/games/bowling-solo";
import { BowlingPass } from "@/components/games/bowling-pass";
import type { DealInitial } from "@/components/games/memory-game";

// Bowling in the Games hub (Phase 10): "Against the computer" (BowlingSolo: three levels, unlocks, a game and the
// person's own highest total per level saved on this device, clears checked on the server) or "Two to four players, one
// device" (BowlingPass: client-only, nothing sent or saved, never opens a level). Online games between members are not
// built.

export function BowlingGame({ viewerId, initial }: { viewerId: string; initial: DealInitial }) {
  const { t: words } = useGamesText();
  const t = words.bowling;
  const [mode, setMode] = useState<"solo" | "pass">("solo");

  return (
    <div className="space-y-5">
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t.modeLabel}</legend>
        <div className="grid grid-cols-2 gap-1 rounded-2xl border border-line bg-surface p-1">
          {(["solo", "pass"] as const).map((value) => (
            <label
              key={value}
              className={`flex min-h-11 cursor-pointer items-center justify-center rounded-xl px-2 py-2 text-center text-sm font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${
                mode === value ? "bg-accent text-accent-ink shadow-[var(--shadow-sm)]" : "text-foreground hover:bg-accent-soft"
              }`}
            >
              <input type="radio" name="bowling-mode" value={value} className="sr-only" checked={mode === value} onChange={() => setMode(value)} />
              {t.modes[value]}
            </label>
          ))}
        </div>
      </fieldset>
      {mode === "solo" ? <BowlingSolo viewerId={viewerId} initial={initial} /> : <BowlingPass />}
    </div>
  );
}
