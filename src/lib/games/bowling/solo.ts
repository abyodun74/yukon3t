// Solo Bowling against the computer (Games hub Phase 10), pure and client-safe. Player 1 is the person, player 2 the
// computer (bot.ts, the level's strength); they take frames in turn, the person first. A whole game is just the
// person's aimed throws: the computer's throws and everyone's release wobble come from the deal's seed, so the server
// replays the game from those throws (isClearedBowlingGame) and accepts a CLEAR only when, after ten frames each, the
// person's total is higher than the computer's (a tie clears nothing). Bounded: at most MAX_BALLS throws a side, each a
// capped simulation (physics.ts SIM_MAX_STEPS). Tests: solo.test.ts.

import { botRoll } from "@/lib/games/bowling/bot";
import { isOver, newBowlingGame, playThrow, throwsBy, totals, type BowlingGame } from "@/lib/games/bowling/game";
import { MAX_BALLS } from "@/lib/games/bowling/rules";
import { parseRolls, type Roll } from "@/lib/games/bowling/roll";
import type { GameDifficulty } from "@/lib/games/progress";

export const BOWLING_SOLO_PLAYER = 0;
export const BOWLING_SOLO_COMPUTER = 1;
/** Most throws the person can send (a full game). */
export const BOWLING_SOLO_MAX_ROLLS = MAX_BALLS;

export type BowlingSoloOutcome = "playing" | "cleared" | "computer" | "tie";

export function newBowlingSolo(seed: number): BowlingGame {
  return newBowlingGame(2, seed);
}

export function soloOutcome(game: BowlingGame): BowlingSoloOutcome {
  if (!isOver(game)) return "playing";
  const [you, computer] = totals(game);
  return you > computer ? "cleared" : you < computer ? "computer" : "tie";
}

/** The computer's next throw while it is its turn (aimed; playThrow releases it). */
export function computerAim(game: BowlingGame, level: GameDifficulty): Roll | null {
  if (game.turn !== BOWLING_SOLO_COMPUTER) return null;
  return botRoll(level, game.seed, throwsBy(game, BOWLING_SOLO_COMPUTER), game.standing);
}

/** The person's aimed throws so far, in order (the proof sent to the server). */
export function playerRolls(game: BowlingGame): Roll[] {
  return game.throws.filter((t) => t.player === BOWLING_SOLO_PLAYER).map((t) => t.aimed);
}

/**
 * A game replayed from the person's throws: the computer throws whenever it is its turn. Null if a throw comes when the
 * game is over, or the list is too long. A list that runs out mid-game gives the unfinished game.
 */
export function replayBowlingSolo(level: GameDifficulty, seed: number, rolls: readonly Roll[]): BowlingGame | null {
  if (rolls.length > BOWLING_SOLO_MAX_ROLLS) return null;
  let game = newBowlingSolo(seed);
  let next = 0;
  for (let guard = 0; guard < 2 * MAX_BALLS + 2; guard++) {
    if (game.turn === null) break;
    if (game.turn === BOWLING_SOLO_COMPUTER) {
      const step = playThrow(game, computerAim(game, level)!);
      if (!step) return null;
      game = step.game;
      continue;
    }
    if (next >= rolls.length) return game;
    const step = playThrow(game, rolls[next++]);
    if (!step) return null;
    game = step.game;
  }
  return next === rolls.length ? game : null;
}

/** The server's check: well-formed throws, all used, a finished game the person took. */
export function isClearedBowlingGame(level: GameDifficulty, seed: number, text: string): boolean {
  const rolls = parseRolls(text, BOWLING_SOLO_MAX_ROLLS);
  if (!rolls || rolls.length === 0) return false;
  const game = replayBowlingSolo(level, seed, rolls);
  return !!game && soloOutcome(game) === "cleared";
}
