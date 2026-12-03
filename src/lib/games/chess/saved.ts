// An unfinished solo chess game kept on this device (one per level, per signed-in person), so a reload or a closed app
// is harmless. It holds only the deal's id, its ticket (opaque, deal-ticket.ts) and when this device received it, the
// version of the computer that played it (CHESS_BOT_VERSION) and every move so far (UCI, the player's and the
// computer's, space-separated). Restoring replays them with the rules (solo.ts restoreSoloChess: instant, no search);
// anything that doesn't replay, a game of another computer version and a game whose ticket could no longer check it
// (isTicketUsable: about a week) are dropped. The server never trusts the stored computer moves: a clear is checked by
// replaying the player's moves against its own computer. Cleared on a verified clear, when the game ends any other way, and on
// sign-out (device-save.ts). Tests: solo.test.ts ("saved solo chess games").

import { createDeviceStore, parseLevelSaves, withLevel, type LevelSaves, type StorageLike } from "@/lib/games/device-save";
import { DEAL_TICKET_MAX_LENGTH, dealView, isTicketUsable } from "@/lib/games/deals";
import { CHESS_BOT_VERSION } from "@/lib/games/chess/bot";
import { CHESS_MAX_PLIES, parseUciList, type ChessGame } from "@/lib/games/chess/rules";
import { restoreSoloChess, soloOutcome } from "@/lib/games/chess/solo";
import type { GameDifficulty } from "@/lib/games/progress";

export const CHESS_SAVE_VERSION = 1;

export type SavedChessGame = { dealId: string; ticket: string; receivedAt: number; bot: number; moves: string };
export type SavedChessGames = LevelSaves<SavedChessGame>;

/**
 * One level's saved game with the game its moves lead to; null unless it replays legally and is still going, or ended
 * with the player's checkmate (kept until the server has checked it: a check that never got through, offline, is sent
 * again when the game is restored).
 */
export function restoreChessGame(
  value: unknown,
  difficulty: GameDifficulty,
  now: number = Date.now(),
): { saved: SavedChessGame; game: ChessGame } | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.dealId !== "string" || !dealView("chess", difficulty, v.dealId)) return null;
  if (typeof v.ticket !== "string" || v.ticket.length === 0 || v.ticket.length > DEAL_TICKET_MAX_LENGTH) return null;
  if (typeof v.receivedAt !== "number" || !isTicketUsable(v.receivedAt, now)) return null;
  if (v.bot !== CHESS_BOT_VERSION) return null;
  if (typeof v.moves !== "string" || v.moves.length > CHESS_MAX_PLIES * 6) return null;
  const moves = parseUciList(v.moves);
  if (!moves || moves.length === 0) return null;
  const game = restoreSoloChess(moves);
  if (!game || (game.status.over && soloOutcome(game) !== "cleared")) return null;
  return {
    saved: { dealId: v.dealId, ticket: v.ticket, receivedAt: v.receivedAt, bot: CHESS_BOT_VERSION, moves: v.moves },
    game,
  };
}

export function parseSavedChessGame(value: unknown, difficulty: GameDifficulty, now: number = Date.now()): SavedChessGame | null {
  return restoreChessGame(value, difficulty, now)?.saved ?? null;
}

export function parseSavedChessGames(raw: string | null): SavedChessGames | null {
  return parseLevelSaves(raw, CHESS_SAVE_VERSION, parseSavedChessGame);
}

export function createChessSaveStore(storage: () => StorageLike | null) {
  return createDeviceStore(storage, parseSavedChessGames);
}

export function withChessGame(
  saved: SavedChessGames | null,
  difficulty: GameDifficulty,
  game: SavedChessGame | null,
): SavedChessGames {
  return withLevel(saved, CHESS_SAVE_VERSION, difficulty, game);
}
