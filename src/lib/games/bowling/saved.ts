// What solo Bowling keeps on this device (Games hub Phase 10), per signed-in person, under ONE key
// (yukon3t.games.bowling.v1:<userId>, device-save.ts), so sign-out removes all of it (clearSavedGamesForUser):
// - an unfinished game per level: the deal's id, its ticket (opaque, deal-ticket.ts), when this device received it, the
//   computer's version (BOWLING_BOT_VERSION) and the person's aimed throws so far. Restoring replays them with the
//   computer (a few milliseconds); anything that doesn't replay, another computer version and a game whose ticket can no
//   longer be checked (isTicketUsable: about a week) are dropped. A finished game the person took is kept until the
//   server has checked it;
// - the person's own highest total per level (owner decision): shown only to them, on their own Bowling screen; it is
//   never sent anywhere, never shown to anyone else, and never compared with anyone.
// Two players or more on one device save nothing. Tests: saved.test.ts.

import { createDeviceStore, parseLevelSaves, withLevel, type LevelSaves, type StorageLike } from "@/lib/games/device-save";
import { DEAL_TICKET_MAX_LENGTH, dealView, isTicketUsable } from "@/lib/games/deals";
import { BOWLING_BOT_VERSION } from "@/lib/games/bowling/bot";
import { ROLL_TOKEN_MAX_LENGTH, parseRolls } from "@/lib/games/bowling/roll";
import { BOWLING_SOLO_MAX_ROLLS, replayBowlingSolo, soloOutcome } from "@/lib/games/bowling/solo";
import type { BowlingGame } from "@/lib/games/bowling/game";
import { GAME_DIFFICULTIES, type GameDifficulty } from "@/lib/games/progress";

export const BOWLING_SAVE_VERSION = 1;
/** The highest total a game can have. */
export const PERFECT_GAME = 300;

export type SavedBowlingGame = { dealId: string; ticket: string; receivedAt: number; bot: number; rolls: string };
export type SavedBowling = LevelSaves<SavedBowlingGame> & { best: Partial<Record<GameDifficulty, number>> };

function shape(value: unknown, difficulty: GameDifficulty, now: number): SavedBowlingGame | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.dealId !== "string" || !dealView("bowling", difficulty, v.dealId)) return null;
  if (typeof v.ticket !== "string" || v.ticket.length === 0 || v.ticket.length > DEAL_TICKET_MAX_LENGTH) return null;
  if (typeof v.receivedAt !== "number" || !isTicketUsable(v.receivedAt, now)) return null;
  if (v.bot !== BOWLING_BOT_VERSION) return null;
  if (typeof v.rolls !== "string" || v.rolls.length > BOWLING_SOLO_MAX_ROLLS * (ROLL_TOKEN_MAX_LENGTH + 1)) return null;
  return { dealId: v.dealId, ticket: v.ticket, receivedAt: v.receivedAt, bot: BOWLING_BOT_VERSION, rolls: v.rolls };
}

function parseBest(raw: string | null): SavedBowling["best"] {
  const best: SavedBowling["best"] = {};
  if (!raw) return best;
  try {
    const value = JSON.parse(raw) as { best?: Record<string, unknown> };
    const b = value && typeof value === "object" && value.best && typeof value.best === "object" ? value.best : {};
    for (const d of GAME_DIFFICULTIES) {
      const n = b[d];
      if (typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= PERFECT_GAME) best[d] = n;
    }
  } catch {
    // Nothing kept.
  }
  return best;
}

/** One level's saved game with the game it leads to; null unless it replays and is still going, or the person took it. */
export function restoreBowlingGame(
  value: unknown,
  difficulty: GameDifficulty,
  now: number = Date.now(),
): { saved: SavedBowlingGame; game: BowlingGame } | null {
  const saved = shape(value, difficulty, now);
  if (!saved) return null;
  const rolls = parseRolls(saved.rolls, BOWLING_SOLO_MAX_ROLLS);
  if (!rolls || rolls.length === 0) return null;
  const deal = dealView("bowling", difficulty, saved.dealId)!;
  const game = replayBowlingSolo(difficulty, deal.seed, rolls);
  if (!game) return null;
  const outcome = soloOutcome(game);
  if (outcome !== "playing" && outcome !== "cleared") return null;
  return { saved, game };
}

export function createBowlingSaveStore(storage: () => StorageLike | null) {
  return createDeviceStore<SavedBowling>(storage, (raw) => {
    const levels = parseLevelSaves(raw, BOWLING_SAVE_VERSION, (value, difficulty) => shape(value, difficulty, Date.now()));
    if (!levels) return null;
    return { ...levels, best: parseBest(raw) };
  });
}

export function withBowlingGame(saved: SavedBowling | null, difficulty: GameDifficulty, game: SavedBowlingGame | null): SavedBowling {
  return { ...withLevel(saved, BOWLING_SAVE_VERSION, difficulty, game), best: { ...(saved?.best ?? {}) } };
}

/** `saved` with `total` kept as the level's highest if it is higher than what was there (and a whole number 0-300). */
export function withBest(saved: SavedBowling | null, difficulty: GameDifficulty, total: number): SavedBowling {
  const base = saved ?? { v: BOWLING_SAVE_VERSION, difficulty, levels: {}, best: {} };
  const best = { ...base.best };
  if (Number.isInteger(total) && total >= 0 && total <= PERFECT_GAME && (best[difficulty] ?? -1) < total) best[difficulty] = total;
  return { ...base, best };
}
