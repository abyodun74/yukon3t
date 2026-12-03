// An unfinished solo Penalty Shootout kept on this device (one per level, per signed-in person), so a reload or a
// closed app is harmless. It holds only the deal's id, its ticket (opaque, deal-ticket.ts), when this device received
// it, the computer's version (SOCCER_BOT_VERSION), the player's club (visual only) and the player's tokens so far
// (shootout.ts). Restoring replays them against the computer (cheap: a few loops per kick); anything that doesn't
// replay, a game of another computer version and a game whose ticket could no longer check it (isTicketUsable: about a
// week) are dropped. A finished shootout the player took is kept until the server has checked it. Key
// yukon3t.games.soccer.v1:<userId>; cleared on a verified clear, when the game ends any other way, and on sign-out
// (device-save.ts clearSavedGamesForUser). Pass-and-play games are never saved. Tests: solo.test.ts.

import { createDeviceStore, parseLevelSaves, withLevel, type LevelSaves, type StorageLike } from "@/lib/games/device-save";
import { DEAL_TICKET_MAX_LENGTH, dealView, isTicketUsable } from "@/lib/games/deals";
import { SOCCER_BOT_VERSION } from "@/lib/games/soccer/bot";
import { parseChoiceList } from "@/lib/games/soccer/shootout";
import { replaySoccerSolo, soccerSoloOutcome, SOCCER_SOLO_MAX_PLAYER_CHOICES, type SoccerSolo } from "@/lib/games/soccer/solo";
import { isClubId } from "@/lib/games/soccer/teams";
import type { GameDifficulty } from "@/lib/games/progress";

export const SOCCER_SAVE_VERSION = 1;

export type SavedSoccerGame = { dealId: string; ticket: string; receivedAt: number; bot: number; club: string; tokens: string };
export type SavedSoccerGames = LevelSaves<SavedSoccerGame>;

function shape(value: unknown, difficulty: GameDifficulty, now: number): SavedSoccerGame | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.dealId !== "string" || !dealView("soccer", difficulty, v.dealId)) return null;
  if (typeof v.ticket !== "string" || v.ticket.length === 0 || v.ticket.length > DEAL_TICKET_MAX_LENGTH) return null;
  if (typeof v.receivedAt !== "number" || !isTicketUsable(v.receivedAt, now)) return null;
  if (v.bot !== SOCCER_BOT_VERSION || !isClubId(v.club)) return null;
  if (typeof v.tokens !== "string" || v.tokens.length > SOCCER_SOLO_MAX_PLAYER_CHOICES * 6) return null;
  return { dealId: v.dealId, ticket: v.ticket, receivedAt: v.receivedAt, bot: SOCCER_BOT_VERSION, club: v.club, tokens: v.tokens };
}

/**
 * One level's saved game with the shootout it leads to; null unless it replays legally and is still going, or ended
 * with the player taking it (kept until the server has checked it).
 */
export function restoreSoccerGame(
  value: unknown,
  difficulty: GameDifficulty,
  now: number = Date.now(),
): { saved: SavedSoccerGame; solo: SoccerSolo } | null {
  const saved = shape(value, difficulty, now);
  if (!saved) return null;
  const tokens = parseChoiceList(saved.tokens);
  if (!tokens || tokens.length === 0) return null;
  const deal = dealView("soccer", difficulty, saved.dealId)!;
  const solo = replaySoccerSolo(difficulty, deal.seed, tokens);
  if (!solo) return null;
  const outcome = soccerSoloOutcome(solo);
  if (outcome !== "playing" && outcome !== "cleared") return null;
  return { saved, solo };
}

export function createSoccerSaveStore(storage: () => StorageLike | null) {
  return createDeviceStore(storage, (raw) =>
    // Parsing checks the shape only (cheap); the replay happens when a level is actually restored.
    parseLevelSaves(raw, SOCCER_SAVE_VERSION, (value, difficulty) => shape(value, difficulty, Date.now())),
  );
}

export function withSoccerGame(saved: SavedSoccerGames | null, difficulty: GameDifficulty, game: SavedSoccerGame | null): SavedSoccerGames {
  return withLevel(saved, SOCCER_SAVE_VERSION, difficulty, game);
}
