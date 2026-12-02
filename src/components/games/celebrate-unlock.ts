"use client";

import { celebrationSeenKey } from "@/lib/level-celebration";
import { celebrateLevel } from "@/lib/level-celebration-store";
import { format } from "@/lib/i18n/locales";
import { difficultyLevelNumber, type GameDifficulty } from "@/lib/games/progress";
import type { GameKey } from "@/lib/games/registry";
import type { gamesEn } from "@/lib/i18n/en/games";

/**
 * A level a verified clear just opened (the server says which): "Congratulations! You've unlocked Intermediate." through
 * the shared level celebration (confetti and synthesized applause, src/components/level-celebration.tsx), once per
 * person, game and level (celebrationSeenKey("games", viewer, game, level)). Shared by every Games hub board.
 */
export function celebrateGameUnlock(input: {
  viewerId: string;
  game: GameKey;
  level: GameDifficulty;
  words: typeof gamesEn;
  locale: string;
  dir: "ltr" | "rtl";
}): void {
  const { viewerId, game, level, words, locale, dir } = input;
  celebrateLevel({
    key: celebrationSeenKey("games", viewerId, game, { kind: "unlocked", level: difficultyLevelNumber(level) }),
    locale,
    dir,
    title: words.celebration.title,
    message: format(words.celebration.unlocked, { level: words.difficulties[level] }),
    closeLabel: words.celebration.close,
    muteLabel: words.celebration.mute,
    unmuteLabel: words.celebration.unmute,
  });
}
