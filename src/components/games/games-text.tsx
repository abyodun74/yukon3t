"use client";

import { createAreaText } from "@/components/ui-text";
import { gamesEn } from "@/lib/i18n/en/games";

const games = createAreaText(gamesEn);

/** Mounted by the /games layout: the Games hub and its boards. */
export const GamesTextProvider = games.Provider;
export const useGamesText = games.useText;
