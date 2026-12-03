"use client";

import { useState } from "react";
import { useGamesText } from "@/components/games/games-text";
import { SoccerSolo } from "@/components/games/soccer-solo";
import { SoccerPass } from "@/components/games/soccer-pass";
import type { DealInitial } from "@/components/games/memory-game";

// The Penalty Shootout in the Games hub (Phase 7): "Against the computer" (SoccerSolo: three levels, unlocks, a game
// saved on this device, checked on the server) or "Two players, one device" (SoccerPass: client-only, nothing sent or
// saved, never opens a level). Online head-to-head between two members is a documented follow-up, not built.

export function SoccerGame({ viewerId, initial }: { viewerId: string; initial: DealInitial }) {
  const { t: words } = useGamesText();
  const t = words.soccer;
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
              <input type="radio" name="soccer-mode" value={value} className="sr-only" checked={mode === value} onChange={() => setMode(value)} />
              {t.modes[value]}
            </label>
          ))}
        </div>
      </fieldset>
      {mode === "solo" ? <SoccerSolo viewerId={viewerId} initial={initial} /> : <SoccerPass />}
    </div>
  );
}
