// An unfinished solo Word Tiles game kept on this device (one per level, per signed-in person), so a reload or a closed
// app is harmless: the deal's id, its ticket (opaque, deal-ticket.ts) and when this device received it, the version of
// the computer that played it (WT_BOT_VERSION) and every turn so far (tokens, the player's and the computer's, in order).
// Restoring replays them by the rules only (solo.ts restoreSoloWordTiles: instant, no dictionary, no search); anything
// that doesn't replay, a game of another computer version and a game whose ticket could no longer check it
// (isTicketUsable: about a week) are dropped. The server never trusts the stored computer turns: a clear is checked by
// replaying the player's turns against its own computer. A game the player took stays until the server has checked it;
// lost and drawn games are dropped. Cleared on sign-out (device-save.ts). Tests: solo.test.ts ("saved games").

import { createDeviceStore, parseLevelSaves, withLevel, type LevelSaves, type StorageLike } from "@/lib/games/device-save";
import { DEAL_TICKET_MAX_LENGTH, dealView, isTicketUsable } from "@/lib/games/deals";
import { WT_BOT_VERSION } from "@/lib/games/word-tiles/bot";
import { WT_TOKEN_MAX_LENGTH, parseMoveList, type WordTilesState } from "@/lib/games/word-tiles/rules";
import { WT_SOLO_MAX_PLAYER_TURNS, restoreSoloWordTiles, soloOutcome } from "@/lib/games/word-tiles/solo";
import type { GameDifficulty } from "@/lib/games/progress";

export const WORD_TILES_SAVE_VERSION = 1;

export type SavedWordTilesGame = { dealId: string; ticket: string; receivedAt: number; bot: number; moves: string };
export type SavedWordTilesGames = LevelSaves<SavedWordTilesGame>;

/** One level's saved game with the state its turns lead to; null unless it replays and is going or was taken by the player. */
export function restoreWordTilesGame(
  value: unknown,
  difficulty: GameDifficulty,
  now: number = Date.now(),
): { saved: SavedWordTilesGame; state: WordTilesState } | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.dealId !== "string") return null;
  const deal = dealView("wordTiles", difficulty, v.dealId);
  if (!deal) return null;
  if (typeof v.ticket !== "string" || v.ticket.length === 0 || v.ticket.length > DEAL_TICKET_MAX_LENGTH) return null;
  if (typeof v.receivedAt !== "number" || !isTicketUsable(v.receivedAt, now)) return null;
  if (v.bot !== WT_BOT_VERSION) return null;
  if (typeof v.moves !== "string" || v.moves.length > WT_SOLO_MAX_PLAYER_TURNS * 2 * (WT_TOKEN_MAX_LENGTH + 1)) return null;
  const moves = parseMoveList(v.moves);
  if (!moves || moves.length === 0) return null;
  const state = restoreSoloWordTiles(deal.seed, moves);
  if (!state || (state.over && soloOutcome(state) !== "cleared")) return null;
  return { saved: { dealId: v.dealId, ticket: v.ticket, receivedAt: v.receivedAt, bot: WT_BOT_VERSION, moves: v.moves }, state };
}

export function parseSavedWordTilesGames(raw: string | null): SavedWordTilesGames | null {
  return parseLevelSaves(raw, WORD_TILES_SAVE_VERSION, (value, difficulty) => restoreWordTilesGame(value, difficulty)?.saved ?? null);
}

export function createWordTilesSaveStore(storage: () => StorageLike | null) {
  return createDeviceStore(storage, parseSavedWordTilesGames);
}

export function withWordTilesGame(
  saved: SavedWordTilesGames | null,
  difficulty: GameDifficulty,
  game: SavedWordTilesGame | null,
): SavedWordTilesGames {
  return withLevel(saved, WORD_TILES_SAVE_VERSION, difficulty, game);
}
