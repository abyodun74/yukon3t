"use client";

import { useState } from "react";
import { useGamesText } from "@/components/games/games-text";
import { ChessSolo } from "@/components/games/chess-solo";
import { ChessMatches } from "@/components/games/chess-matches";
import type { DealInitial } from "@/components/games/memory-game";

// Chess in the Games hub (Phase 4): "Against the computer" (ChessSolo: three levels, unlocks, a game saved on this
// device) or "With someone" (ChessMatches: shared matches in a Circle or Collab, which never affect levels). A
// notification about a chess match opens the hub on Chess with that match (`/games?match=<id>`), in "With someone".

export function ChessGame({
  viewerId,
  initial,
  openMatchId,
}: {
  viewerId: string;
  initial: DealInitial;
  openMatchId: string | null;
}) {
  const { t: words } = useGamesText();
  const t = words.chess;
  const [mode, setMode] = useState<"solo" | "together">(openMatchId ? "together" : "solo");

  return (
    <div className="space-y-5">
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t.modeLabel}</legend>
        <div className="grid grid-cols-2 gap-1 rounded-2xl border border-line bg-surface p-1">
          {(["solo", "together"] as const).map((value) => (
            <label
              key={value}
              className={`flex min-h-11 cursor-pointer items-center justify-center rounded-xl px-2 py-2 text-center text-sm font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${
                mode === value ? "bg-accent text-accent-ink shadow-[var(--shadow-sm)]" : "text-foreground hover:bg-accent-soft"
              }`}
            >
              <input
                type="radio"
                name="chess-mode"
                value={value}
                className="sr-only"
                checked={mode === value}
                onChange={() => setMode(value)}
              />
              {t.modes[value]}
            </label>
          ))}
        </div>
      </fieldset>
      {mode === "solo" ? (
        <ChessSolo viewerId={viewerId} initial={initial} />
      ) : (
        <ChessMatches viewerId={viewerId} openMatchId={openMatchId} />
      )}
    </div>
  );
}
