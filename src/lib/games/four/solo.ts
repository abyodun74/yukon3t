// A solo Four in a Row game against the built-in computer (Games hub Phase 3), pure and client-safe. The player always
// has the first disc (player 1) and moves first; after each of their moves that doesn't end the game the computer
// (ai.ts, the level's strength) answers. Because the computer is deterministic for a deal's seed and move number, a
// whole game is just the player's columns: the board replays them (solo-board state) and the server replays them to
// check a claimed clear (submitFourGame in actions/games.ts). A deal is cleared when the player makes four in a row.
// Tests: solo.test.ts.

import type { GameDifficulty } from "@/lib/games/progress";
import { computerColumn } from "@/lib/games/four/ai";
import { newFourState, playColumn, type FourState } from "@/lib/games/four/rules";

/** The player's disc in a solo game. */
export const SOLO_PLAYER = 1 as const;
export const SOLO_COMPUTER = 2 as const;

/** Most columns a solo game can have from the player: they move first, so at most 21 of the 42. */
export const FOUR_SOLO_MAX_PLAYER_MOVES = 21;

export type SoloOutcome = "playing" | "cleared" | "computer" | "draw";

export type SoloGame = { state: FourState; outcome: SoloOutcome };

function outcomeOf(state: FourState): SoloOutcome {
  if (!state.over) return "playing";
  if (state.draw) return "draw";
  return state.winner === SOLO_PLAYER ? "cleared" : "computer";
}

/** The player's disc alone (the board shows it land before the computer answers). Null when it isn't legal now. */
export function soloPlayerStep(game: SoloGame, column: number): SoloGame | null {
  if (game.outcome !== "playing" || game.state.toMove !== SOLO_PLAYER) return null;
  const state = playColumn(game.state, column);
  return state ? { state, outcome: outcomeOf(state) } : null;
}

/** The computer's answer on its turn (its column comes from the deal's seed and the move number). */
export function soloComputerStep(game: SoloGame, level: GameDifficulty, seed: number): SoloGame | null {
  if (game.outcome !== "playing" || game.state.toMove !== SOLO_COMPUTER) return null;
  const answer = computerColumn(level, game.state.board, SOLO_COMPUTER, seed, game.state.moves.length);
  const state = playColumn(game.state, answer);
  return state ? { state, outcome: outcomeOf(state) } : null;
}

/** The player's move and the computer's answer (if the game goes on). Null when the move isn't legal now. */
export function playSoloMove(game: SoloGame, column: number, level: GameDifficulty, seed: number): SoloGame | null {
  const afterPlayer = soloPlayerStep(game, column);
  if (!afterPlayer) return null;
  if (afterPlayer.outcome !== "playing") return afterPlayer;
  return soloComputerStep(afterPlayer, level, seed);
}

/** The player's own columns in a solo game (every other move, from the first): what a clear is checked with. */
export function soloPlayerColumns(state: FourState): number[] {
  return state.moves.filter((_, i) => i % 2 === 0);
}

export function newSoloGame(): SoloGame {
  return { state: newFourState(), outcome: "playing" };
}

/** Replays the player's columns against the computer; null when any of them is illegal (incl. a move after the end). */
export function replaySoloGame(level: GameDifficulty, seed: number, playerColumns: readonly number[]): SoloGame | null {
  if (playerColumns.length > FOUR_SOLO_MAX_PLAYER_MOVES) return null;
  let game = newSoloGame();
  for (const column of playerColumns) {
    const next = playSoloMove(game, column, level, seed);
    if (!next) return null;
    game = next;
  }
  return game;
}

/** Whether these player columns are a legal game of that deal that the player cleared with their last move. */
export function isClearedFourGame(level: GameDifficulty, seed: number, playerColumns: readonly number[]): boolean {
  return replaySoloGame(level, seed, playerColumns)?.outcome === "cleared";
}
