// An unfinished Memory Pairs game kept on this device (one per level, per signed-in person), so a reload is
// harmless. It holds only the deal's id, its ticket (opaque, deal-ticket.ts) and when this device received it, and the
// flips made so far: the board is rebuilt by replaying them from the deal's seed with the same rules the server uses
// (rules.ts), so anything tampered with that doesn't replay is simply dropped, and so is a game whose ticket could no
// longer check it (isTicketUsable: about a week). A finished game stays only until the server has checked it (a check that never got through, offline, is
// sent again when the game is restored). Cleared on a verified clear and on sign-out (device-save.ts).
// Tests: device-save.test.ts.

import { createDeviceStore, parseLevelSaves, withLevel, type LevelSaves, type StorageLike } from "@/lib/games/device-save";
import { DEAL_TICKET_MAX_LENGTH, dealSeed, dealView, isTicketUsable } from "@/lib/games/deals";
import { MEMORY_MAX_FLIPS, memoryDeck, replayMemory } from "@/lib/games/memory/rules";
import type { GameDifficulty } from "@/lib/games/progress";

export const MEMORY_SAVE_VERSION = 1;

export type SavedMemoryGame = { dealId: string; ticket: string; receivedAt: number; flips: number[] };
export type SavedMemoryGames = LevelSaves<SavedMemoryGame>;

/** One level's saved game: a deal of that level, a ticket that can still check it and flips that replay legally. */
export function parseSavedMemoryGame(value: unknown, difficulty: GameDifficulty, now: number = Date.now()): SavedMemoryGame | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.dealId !== "string" || !dealView("memory", difficulty, v.dealId)) return null;
  if (typeof v.ticket !== "string" || v.ticket.length === 0 || v.ticket.length > DEAL_TICKET_MAX_LENGTH) return null;
  if (typeof v.receivedAt !== "number" || !isTicketUsable(v.receivedAt, now)) return null;
  if (!Array.isArray(v.flips) || v.flips.length > MEMORY_MAX_FLIPS) return null;
  if (!v.flips.every((f) => Number.isInteger(f))) return null;
  const flips = v.flips as number[];
  const replay = replayMemory(memoryDeck(difficulty, dealSeed("memory", v.dealId)), flips);
  if (!replay.ok) return null;
  return { dealId: v.dealId, ticket: v.ticket, receivedAt: v.receivedAt, flips: [...flips] };
}

export function parseSavedMemoryGames(raw: string | null): SavedMemoryGames | null {
  return parseLevelSaves(raw, MEMORY_SAVE_VERSION, parseSavedMemoryGame);
}

export function createMemorySaveStore(storage: () => StorageLike | null) {
  return createDeviceStore(storage, parseSavedMemoryGames);
}

export function withMemoryGame(
  saved: SavedMemoryGames | null,
  difficulty: GameDifficulty,
  game: SavedMemoryGame | null,
): SavedMemoryGames {
  return withLevel(saved, MEMORY_SAVE_VERSION, difficulty, game);
}
