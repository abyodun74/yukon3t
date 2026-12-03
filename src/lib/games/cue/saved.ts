// An unfinished solo Pool or Snooker game kept on this device (one per level, per signed-in person and game), so a
// reload or a closed app is harmless. It holds only the deal's id, its ticket (opaque, deal-ticket.ts), when this
// device received it, the version of the computer that played it (CUE_BOT_VERSION), every shot so far (tokens,
// cue/shot.ts) and who took each ("y" you / "c" the computer). Restoring replays them with the rules only
// (solo.ts restoreSoloCue: the physics, no computer search); anything that doesn't replay, a game of another computer
// version and a game whose ticket could no longer check it (isTicketUsable: about a week) are dropped. The server never
// trusts the stored computer shots: a clear is checked by replaying the player's shots against its own computer.
// Cleared on a verified clear, when the game ends any other way, and on sign-out (device-save.ts).
// Tests: solo.test.ts ("saved solo cue games").

import { createDeviceStore, parseLevelSaves, withLevel, type LevelSaves, type StorageLike } from "@/lib/games/device-save";
import { DEAL_TICKET_MAX_LENGTH, dealView, isTicketUsable } from "@/lib/games/deals";
import { CUE_BOT_VERSION } from "@/lib/games/cue/bot";
import { CUE_MATCH_MAX_SHOTS } from "@/lib/games/cue/rules";
import { SHOT_TOKEN_MAX_LENGTH, parseShotList } from "@/lib/games/cue/shot";
import { restoreSoloCue, soloOutcome, type SoloGame } from "@/lib/games/cue/solo";
import type { CueGameKey } from "@/lib/games/cue/table";
import type { GameDifficulty } from "@/lib/games/progress";

export const CUE_SAVE_VERSION = 1;

export type SavedCueGame = { dealId: string; ticket: string; receivedAt: number; bot: number; shots: string; by: string };
export type SavedCueGames = LevelSaves<SavedCueGame>;

/**
 * One level's saved game with the game it leads to; null unless it replays legally and is still going, or ended with
 * the player taking it (kept until the server has checked it: a check that never got through is sent again).
 */
export function restoreCueGame(
  game: CueGameKey,
  value: unknown,
  difficulty: GameDifficulty,
  now: number = Date.now(),
): { saved: SavedCueGame; solo: SoloGame } | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.dealId !== "string") return null;
  const deal = dealView(game, difficulty, v.dealId);
  if (!deal) return null;
  if (typeof v.ticket !== "string" || v.ticket.length === 0 || v.ticket.length > DEAL_TICKET_MAX_LENGTH) return null;
  if (typeof v.receivedAt !== "number" || !isTicketUsable(v.receivedAt, now)) return null;
  if (v.bot !== CUE_BOT_VERSION) return null;
  if (typeof v.shots !== "string" || v.shots.length > CUE_MATCH_MAX_SHOTS * (SHOT_TOKEN_MAX_LENGTH + 1)) return null;
  if (typeof v.by !== "string" || !/^[yc]+$/.test(v.by)) return null;
  const shots = parseShotList(v.shots);
  if (!shots || shots.length === 0 || shots.length !== v.by.length) return null;
  const by = v.by;
  const solo = restoreSoloCue(
    game,
    deal.seed,
    shots.map((shot, i) => ({ shot, by: by[i] === "y" ? ("you" as const) : ("computer" as const) })),
  );
  if (!solo) return null;
  const outcome = soloOutcome(solo);
  if (outcome !== "playing" && outcome !== "cleared") return null;
  return {
    saved: { dealId: v.dealId, ticket: v.ticket, receivedAt: v.receivedAt, bot: CUE_BOT_VERSION, shots: v.shots, by: v.by },
    solo,
  };
}

export function createCueSaveStore(game: CueGameKey, storage: () => StorageLike | null) {
  return createDeviceStore(storage, (raw) =>
    parseLevelSaves(raw, CUE_SAVE_VERSION, (value, difficulty) => {
      // Parsing here checks the shape only (cheap); the full replay happens when a level is actually restored.
      if (!value || typeof value !== "object") return null;
      const v = value as Record<string, unknown>;
      if (typeof v.dealId !== "string" || !dealView(game, difficulty, v.dealId)) return null;
      if (typeof v.ticket !== "string" || typeof v.receivedAt !== "number" || v.bot !== CUE_BOT_VERSION) return null;
      if (typeof v.shots !== "string" || typeof v.by !== "string") return null;
      if (!isTicketUsable(v.receivedAt, Date.now())) return null;
      return { dealId: v.dealId, ticket: v.ticket, receivedAt: v.receivedAt, bot: CUE_BOT_VERSION, shots: v.shots, by: v.by };
    }),
  );
}

export function withCueGame(saved: SavedCueGames | null, difficulty: GameDifficulty, game: SavedCueGame | null): SavedCueGames {
  return withLevel(saved, CUE_SAVE_VERSION, difficulty, game);
}
