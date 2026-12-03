// A solo Pool or Snooker game against the built-in computer (Games hub Phase 5), pure and client-safe. The player is
// side 0 and breaks; whenever it's the computer's turn it plays chooseCueBotShot (bot.ts), which is a function of the
// level, the state, the deal's seed and the shot number only. So a whole game is just the player's own shots: the
// board plays them, and the server replays them (submitPoolGame / submitSnookerGame in actions/games.ts) computing every
// computer shot itself, exactly like solo Chess. A deal is cleared when the player takes the game (pool: the 8 potted
// legally; snooker: the final black potted legally); the computer taking it, or the player's shot limit, clears nothing.
// The rack of a deal comes from its seed (pool; a snooker rack is always the same) and the computer's choices too.
// Tests: solo.test.ts.

import { chooseCueBotShot, type CueBotLevel } from "@/lib/games/cue/bot";
import { newCueGame, playCueShot, type CueState, type ShotOutcome } from "@/lib/games/cue/rules";
import type { Shot } from "@/lib/games/cue/shot";
import type { CueGameKey } from "@/lib/games/cue/table";
import type { GameDifficulty } from "@/lib/games/progress";

/** Most shots the player may take in one solo game (the computer's own shots don't count); then it's a draw. */
export const CUE_SOLO_MAX_PLAYER_SHOTS: Readonly<Record<CueGameKey, number>> = { pool: 60, snooker: 90 };
/** The computer can't take more than this many shots in a row in any reachable game (each needs a legal pot); a safety cap. */
const BOT_RUN_CAP = 40;

export type CueSoloOutcome = "playing" | "cleared" | "computer" | "draw";

export type SoloStep = { shot: Shot; by: "you" | "computer"; outcome: ShotOutcome };

export type SoloGame = {
  game: CueGameKey;
  state: CueState;
  /** Every shot of the game in order, the computer's included (what the board shows and saves). */
  steps: SoloStep[];
  playerShots: number;
};

export function newSoloGame(game: CueGameKey, seed: number): SoloGame {
  return { game, state: newCueGame(game, seed), steps: [], playerShots: 0 };
}

export function soloOutcome(solo: SoloGame): CueSoloOutcome {
  const s = solo.state;
  if (s.over) {
    if (s.winner === 0) return "cleared";
    if (s.winner === 1) return "computer";
    return "draw";
  }
  if (s.toMove === 0 && solo.playerShots >= CUE_SOLO_MAX_PLAYER_SHOTS[solo.game]) return "draw";
  return "playing";
}

/** The player's shot, in place. Null (nothing changed) when it isn't the player's turn or the shot isn't allowed. */
export function soloPlayerShot(solo: SoloGame, shot: Shot, record = false): ShotOutcome | null {
  if (soloOutcome(solo) !== "playing" || solo.state.toMove !== 0) return null;
  const out = playCueShot(solo.state, shot, record);
  if (!out) return null;
  solo.state = out.state;
  solo.steps.push({ shot, by: "you", outcome: out });
  solo.playerShots++;
  return out;
}

/** One computer shot, in place (it must be its turn). Null when it isn't, or the game is over. */
export function soloComputerShot(solo: SoloGame, level: GameDifficulty, seed: number, record = false): ShotOutcome | null {
  if (solo.state.over || solo.state.toMove !== 1) return null;
  const shot = chooseCueBotShot(solo.state, level as CueBotLevel, seed, solo.steps.length);
  const out = playCueShot(solo.state, shot, record);
  if (!out) return null;
  solo.state = out.state;
  solo.steps.push({ shot, by: "computer", outcome: out });
  return out;
}

/** The player's own shots (what a clear is checked with). */
export function soloPlayerShots(solo: SoloGame): Shot[] {
  return solo.steps.filter((s) => s.by === "you").map((s) => s.shot);
}

/**
 * Replays the player's shots against the computer; null when any shot isn't allowed, comes when it isn't the player's
 * turn, or there are too many. Every computer shot is computed here, never taken from the caller.
 */
export function replaySoloCue(game: CueGameKey, level: GameDifficulty, seed: number, playerShots: readonly Shot[]): SoloGame | null {
  if (playerShots.length > CUE_SOLO_MAX_PLAYER_SHOTS[game]) return null;
  const solo = newSoloGame(game, seed);
  for (const shot of playerShots) {
    if (!soloPlayerShot(solo, shot)) return null;
    for (let run = 0; !solo.state.over && solo.state.toMove === 1; run++) {
      if (run >= BOT_RUN_CAP || !soloComputerShot(solo, level, seed)) return null;
    }
  }
  return solo;
}

/** Whether these player shots are a legal game of that deal in which the player took the game. */
export function isClearedCueGame(game: CueGameKey, level: GameDifficulty, seed: number, playerShots: readonly Shot[]): boolean {
  if (playerShots.length === 0) return false;
  const solo = replaySoloCue(game, level, seed, playerShots);
  return solo !== null && soloOutcome(solo) === "cleared";
}

/**
 * Replays a FULL saved list (the player's and the computer's shots, in order, with who took each) by the rules only:
 * restoring on this device never runs the computer. The server never trusts the stored computer shots: a clear is
 * re-checked by replaying the player's shots against its own computer. Null when the list isn't a legal game in which
 * each shot was taken by the side whose turn it was.
 */
export function restoreSoloCue(game: CueGameKey, seed: number, all: readonly { shot: Shot; by: "you" | "computer" }[]): SoloGame | null {
  const solo = newSoloGame(game, seed);
  for (const step of all) {
    const side = step.by === "you" ? 0 : 1;
    if (solo.state.over || solo.state.toMove !== side) return null;
    if (side === 0 && solo.playerShots >= CUE_SOLO_MAX_PLAYER_SHOTS[game]) return null;
    const out = playCueShot(solo.state, step.shot);
    if (!out) return null;
    solo.state = out.state;
    solo.steps.push({ shot: step.shot, by: step.by, outcome: out });
    if (side === 0) solo.playerShots++;
  }
  return solo;
}
