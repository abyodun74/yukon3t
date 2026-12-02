// An unfinished Merge game kept on this device (one per level, per signed-in person), so a reload is harmless. It
// holds only the deal's id, its ticket (opaque, deal-ticket.ts) and when this device received it, and the moves made
// so far (one letter each): the board is rebuilt by replaying them from the deal's seed with the same rules the server
// uses (rules.ts), so anything tampered with that doesn't replay is simply dropped, and so is a game whose ticket could
// no longer check it (isTicketUsable: about a week). Cleared on a verified clear and on sign-out (device-save.ts). Tests: device-save.test.ts.

import { createDeviceStore, parseLevelSaves, withLevel, type LevelSaves, type StorageLike } from "@/lib/games/device-save";
import { DEAL_TICKET_MAX_LENGTH, dealSeed, dealView, isTicketUsable } from "@/lib/games/deals";
import { MERGE_MAX_MOVES, parseMoves, replayMerge, type MergeBoard } from "@/lib/games/merge/rules";
import type { GameDifficulty } from "@/lib/games/progress";

export const MERGE_SAVE_VERSION = 1;

export type SavedMergeGame = { dealId: string; ticket: string; receivedAt: number; moves: string };
export type SavedMergeGames = LevelSaves<SavedMergeGame>;

/** One level's saved game, with the board its moves lead to; null unless it replays legally. */
export function restoreMergeGame(
  value: unknown,
  difficulty: GameDifficulty,
  now: number = Date.now(),
): { game: SavedMergeGame; board: MergeBoard; reachedTargetAt: number | null } | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.dealId !== "string" || !dealView("merge", difficulty, v.dealId)) return null;
  if (typeof v.ticket !== "string" || v.ticket.length === 0 || v.ticket.length > DEAL_TICKET_MAX_LENGTH) return null;
  if (typeof v.receivedAt !== "number" || !isTicketUsable(v.receivedAt, now)) return null;
  if (typeof v.moves !== "string" || v.moves.length > MERGE_MAX_MOVES) return null;
  const moves = parseMoves(v.moves);
  if (!moves) return null;
  const replay = replayMerge(difficulty, dealSeed("merge", v.dealId), moves);
  if (!replay.ok) return null;
  return {
    game: { dealId: v.dealId, ticket: v.ticket, receivedAt: v.receivedAt, moves: v.moves },
    board: replay.board,
    reachedTargetAt: replay.reachedTargetAt,
  };
}

export function parseSavedMergeGame(value: unknown, difficulty: GameDifficulty, now: number = Date.now()): SavedMergeGame | null {
  return restoreMergeGame(value, difficulty, now)?.game ?? null;
}

export function parseSavedMergeGames(raw: string | null): SavedMergeGames | null {
  return parseLevelSaves(raw, MERGE_SAVE_VERSION, parseSavedMergeGame);
}

export function createMergeSaveStore(storage: () => StorageLike | null) {
  return createDeviceStore(storage, parseSavedMergeGames);
}

export function withMergeGame(
  saved: SavedMergeGames | null,
  difficulty: GameDifficulty,
  game: SavedMergeGame | null,
): SavedMergeGames {
  return withLevel(saved, MERGE_SAVE_VERSION, difficulty, game);
}
