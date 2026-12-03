// Sentences for the Penalty Shootout's live region and labels (Games hub Phase 7), from the `games.soccer` wording:
// "Kick 3: Comets number 9 (Arlo Brannock) scores, top left corner." Every kick is announced, by number, club and
// shirt number (never by colour), with where the ball went or how the keeper saved it.

import { format } from "@/lib/i18n/locales";
import type { gamesEn } from "@/lib/i18n/en/games";
import type { Dive, KickResult, Spot } from "@/lib/games/soccer/resolver";
import type { ClubPlayer } from "@/lib/games/soccer/teams";

type Words = typeof gamesEn;
type SoccerWords = Words["soccer"];

export function spotWords(t: SoccerWords, spot: Spot): string {
  const key = `${spot.v}${spot.h[0].toUpperCase()}${spot.h.slice(1)}` as keyof SoccerWords["spots"];
  return t.spots[key];
}

export function diveKey(dive: Dive): keyof SoccerWords["diveWords"] {
  const h = dive.col === 0 ? "Left" : dive.col === 1 ? "Centre" : "Right";
  return `${dive.row === 0 ? "low" : "high"}${h}` as keyof SoccerWords["diveWords"];
}

/** "Kick 3: Comets number 9 (Arlo Brannock) scores, top left corner." */
export function describeKick(t: SoccerWords, n: number, club: string, taker: ClubPlayer, result: KickResult): string {
  const head = format(t.kickLine, { n: String(n), club, number: String(taker.number), name: taker.name });
  const tail =
    result.outcome === "goal"
      ? format(t.results.goal, { spot: spotWords(t, result.spot) })
      : result.outcome === "saved"
        ? format(t.results.saved, { dive: t.diveWords[diveKey(result.dive)] })
        : t.results[result.outcome];
  return `${head} ${tail}`;
}
