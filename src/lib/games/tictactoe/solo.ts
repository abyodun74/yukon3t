// A solo Tic-Tac-Toe game against the built-in computer (Games hub Phase 9), pure and client-safe. The player is X and
// moves first, on the level's own board (TTT_VARIANTS: 3 x 3 / 4 x 4 three in a row / 5 x 5 four in a row); after each
// of their moves that doesn't end the game the computer (ai.ts, the level's strength) answers as O. The computer is
// deterministic for a deal's seed and move number, so a whole game is just the player's squares: the board replays
// them, and the server replays them to check a claimed clear (submitTicTacToeGame in actions/games.ts). A deal is
// cleared when the player makes a line. Tests: solo.test.ts.

import type { GameDifficulty } from "@/lib/games/progress";
import { computerCell } from "@/lib/games/tictactoe/ai";
import { TTT_VARIANTS, cellCount, newTttState, playCell, type TttState } from "@/lib/games/tictactoe/rules";

/** The player's mark in a solo game (X), and the computer's (O). */
export const TTT_SOLO_PLAYER = 1 as const;
export const TTT_SOLO_COMPUTER = 2 as const;

/** Most squares a solo game can have from the player: they move first, so at most half the board, rounded up (13). */
export function tttSoloMaxPlayerMoves(level: GameDifficulty): number {
  return Math.ceil(cellCount(TTT_VARIANTS[level]) / 2);
}
export const TTT_SOLO_MAX_PLAYER_MOVES = 13;

export type TttSoloOutcome = "playing" | "cleared" | "computer" | "draw";

export type TttSoloGame = { state: TttState; outcome: TttSoloOutcome };

function outcomeOf(state: TttState): TttSoloOutcome {
  if (!state.over) return "playing";
  if (state.draw) return "draw";
  return state.winner === TTT_SOLO_PLAYER ? "cleared" : "computer";
}

export function newTttSoloGame(level: GameDifficulty): TttSoloGame {
  return { state: newTttState(TTT_VARIANTS[level]), outcome: "playing" };
}

/** The player's mark alone (the board shows it before the computer answers). Null when it isn't legal now. */
export function tttSoloPlayerStep(game: TttSoloGame, cell: number): TttSoloGame | null {
  if (game.outcome !== "playing" || game.state.toMove !== TTT_SOLO_PLAYER) return null;
  const state = playCell(game.state, cell);
  return state ? { state, outcome: outcomeOf(state) } : null;
}

/** The computer's answer on its turn (its square comes from the deal's seed and the move number). */
export function tttSoloComputerStep(game: TttSoloGame, level: GameDifficulty, seed: number): TttSoloGame | null {
  if (game.outcome !== "playing" || game.state.toMove !== TTT_SOLO_COMPUTER) return null;
  const answer = computerCell(level, game.state.variant, game.state.board, TTT_SOLO_COMPUTER, seed, game.state.moves.length);
  const state = playCell(game.state, answer);
  return state ? { state, outcome: outcomeOf(state) } : null;
}

/** The player's move and the computer's answer (if the game goes on). Null when the move isn't legal now. */
export function playTttSoloMove(game: TttSoloGame, cell: number, level: GameDifficulty, seed: number): TttSoloGame | null {
  const afterPlayer = tttSoloPlayerStep(game, cell);
  if (!afterPlayer) return null;
  if (afterPlayer.outcome !== "playing") return afterPlayer;
  return tttSoloComputerStep(afterPlayer, level, seed);
}

/** The player's own squares in a solo game (every other move, from the first): what a clear is checked with. */
export function tttSoloPlayerCells(state: TttState): number[] {
  return state.moves.filter((_, i) => i % 2 === 0);
}

/** Replays the player's squares against the computer; null when any of them is illegal (incl. a move after the end). */
export function replayTttSoloGame(level: GameDifficulty, seed: number, playerCells: readonly number[]): TttSoloGame | null {
  if (playerCells.length > tttSoloMaxPlayerMoves(level)) return null;
  let game = newTttSoloGame(level);
  for (const cell of playerCells) {
    const next = playTttSoloMove(game, cell, level, seed);
    if (!next) return null;
    game = next;
  }
  return game;
}

/** Whether these player squares are a legal game of that deal that the player cleared with their last move. */
export function isClearedTicTacToeGame(level: GameDifficulty, seed: number, playerCells: readonly number[]): boolean {
  return replayTttSoloGame(level, seed, playerCells)?.outcome === "cleared";
}
