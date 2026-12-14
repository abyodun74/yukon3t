// An unfinished Jigsaw kept on this device (one per level, per signed-in person), so a reload is harmless. It holds
// only the deal's id, its ticket (opaque, deal-ticket.ts) and when this device received it, and the placements made so
// far (two characters each, rules.ts): the board is rebuilt by replaying them from the deal's seed with the same rules
// the server uses, so anything tampered with that doesn't replay is simply dropped, and so is a game whose ticket could
// no longer check it (isTicketUsable: about a week). A finished picture stays until its check went through, so a check
// that didn't (offline) is sent again on the next visit. Cleared on a verified finish and on sign-out (device-save.ts).
// Tests: saved.test.ts.

import { createDeviceStore, parseLevelSaves, withLevel, type LevelSaves, type StorageLike } from "@/lib/games/device-save";
import { DEAL_TICKET_MAX_LENGTH, dealSeed, dealView, isTicketUsable } from "@/lib/games/deals";
import { JIGSAW_MAX_PLACEMENTS, jigsawDeal, parsePlacements, replayJigsaw, type JigsawState } from "@/lib/games/jigsaw/rules";
import type { GameDifficulty } from "@/lib/games/progress";

export const JIGSAW_SAVE_VERSION = 1;

export type SavedJigsawGame = { dealId: string; ticket: string; receivedAt: number; placements: string };
export type SavedJigsawGames = LevelSaves<SavedJigsawGame>;

/**
 * One level's saved game, with the board its placements lead to; null unless it replays legally. A finished picture is
 * kept too until the server has checked it (its check may not have got through), so the board can send it again.
 */
export function restoreJigsawGame(
  value: unknown,
  difficulty: GameDifficulty,
  now: number = Date.now(),
): { game: SavedJigsawGame; state: JigsawState } | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.dealId !== "string" || !dealView("jigsaw", difficulty, v.dealId)) return null;
  if (typeof v.ticket !== "string" || v.ticket.length === 0 || v.ticket.length > DEAL_TICKET_MAX_LENGTH) return null;
  if (typeof v.receivedAt !== "number" || !isTicketUsable(v.receivedAt, now)) return null;
  if (typeof v.placements !== "string" || v.placements.length > JIGSAW_MAX_PLACEMENTS * 2) return null;
  const placements = parsePlacements(v.placements);
  if (!placements) return null;
  const state = replayJigsaw(jigsawDeal(difficulty, dealSeed("jigsaw", v.dealId)), placements);
  if (!state) return null;
  return { game: { dealId: v.dealId, ticket: v.ticket, receivedAt: v.receivedAt, placements: v.placements }, state };
}

export function parseSavedJigsawGame(value: unknown, difficulty: GameDifficulty, now: number = Date.now()): SavedJigsawGame | null {
  return restoreJigsawGame(value, difficulty, now)?.game ?? null;
}

export function parseSavedJigsawGames(raw: string | null): SavedJigsawGames | null {
  return parseLevelSaves(raw, JIGSAW_SAVE_VERSION, parseSavedJigsawGame);
}

export function createJigsawSaveStore(storage: () => StorageLike | null) {
  return createDeviceStore(storage, parseSavedJigsawGames);
}

export function withJigsawGame(
  saved: SavedJigsawGames | null,
  difficulty: GameDifficulty,
  game: SavedJigsawGame | null,
): SavedJigsawGames {
  return withLevel(saved, JIGSAW_SAVE_VERSION, difficulty, game);
}
