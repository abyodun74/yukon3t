"use client";

import { useState } from "react";
import { useGamesText } from "@/components/games/games-text";
import { WordTilesSolo } from "@/components/games/word-tiles-solo";
import { WordTilesMatches } from "@/components/games/word-tiles-matches";
import type { DealInitial } from "@/components/games/memory-game";

// Word Tiles in the Games hub (Phase 6): "Against the computer" (WordTilesSolo: three levels, unlocks, a game saved on
// this device) or "With someone" (WordTilesMatches: shared matches in a Circle or Collab, which never affect levels). A
// notification about a Word Tiles match opens the hub on Word Tiles with that match (`/games?match=<id>`), in "With
// someone". English words only for now (owner decision; both screens say so).

export function WordTilesGame({
  viewerId,
  initial,
  openMatchId,
}: {
  viewerId: string;
  initial: DealInitial;
  openMatchId: string | null;
}) {
  const { t: words } = useGamesText();
  const t = words.wordTiles;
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
                name="word-tiles-mode"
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
        <WordTilesSolo viewerId={viewerId} initial={initial} />
      ) : (
        <WordTilesMatches viewerId={viewerId} openMatchId={openMatchId} />
      )}
    </div>
  );
}
