// Ghost Racing sentences (Games hub Phase 8), from the `games.racing` wording. TIME IS SHOWN ONLY HERE, inside one race,
// to say how that one race ended, in plain language: "You finished 2.4 seconds ahead of the ghost." Nothing keeps,
// lists, totals or compares times across races (no lap times, no best times, no tables).

import { format } from "@/lib/i18n/locales";
import type { gamesEn } from "@/lib/i18n/en/games";
import { TICKS_PER_SECOND } from "@/lib/games/racing/fixed";
import type { RaceOutcome } from "@/lib/games/racing/solo";

type RacingWords = (typeof gamesEn)["racing"];

/** A tick difference as seconds in the reader's language: one decimal, or two under a second ("0.35"). */
export function secondsText(ticks: number, locale: string): string {
  const seconds = Math.abs(ticks) / TICKS_PER_SECOND;
  const digits = seconds < 1 ? 2 : 1;
  try {
    return new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(seconds);
  } catch {
    return seconds.toFixed(digits);
  }
}

/** How one race ended, as a sentence. */
export function raceSentence(t: RacingWords, outcome: RaceOutcome, finishTicks: number | null, ghostTicks: number | null, locale: string): string {
  if (outcome === "unfinished" || finishTicks === null) return t.stoppedResult;
  if (ghostTicks === null) return t.aloneResult;
  if (outcome === "level") return t.levelResult;
  const seconds = secondsText(ghostTicks - finishTicks, locale);
  return format(outcome === "ahead" ? t.aheadResult : t.behindResult, { seconds });
}

/** The short title over a race's result. */
export function raceTitle(t: RacingWords, outcome: RaceOutcome): string {
  return outcome === "ahead" ? t.aheadTitle : outcome === "behind" ? t.behindTitle : outcome === "level" ? t.levelTitle : t.stoppedTitle;
}
