// A solo chess game against the built-in computer (Games hub Phase 4), pure and client-safe. The player always has
// White and moves first; after each of their moves that doesn't end the game the computer (bot.ts, the level's
// strength) answers. Because the computer is deterministic for a deal's seed, the position and the move number, a whole
// game is just the player's moves: the board replays them, and the server replays them to check a claimed clear
// (submitChessGame in actions/games.ts), exactly like solo Four in a Row. A deal is cleared when the player
// checkmates the computer; a draw (stalemate, repetition, fifty moves, too little material) or the computer's
// checkmate clears nothing. Tests: solo.test.ts.

import { chooseBotMove, type ChessBotLevel } from "@/lib/games/chess/bot";
import { moveToUci } from "@/lib/games/chess/engine";
import { CHESS_SOLO_MAX_PLAYER_MOVES, newChessGame, playUci, type ChessGame } from "@/lib/games/chess/rules";
import type { GameDifficulty } from "@/lib/games/progress";

export { CHESS_SOLO_MAX_PLAYER_MOVES };

export type ChessSoloOutcome = "playing" | "cleared" | "computer" | "draw";

export function soloOutcome(game: ChessGame): ChessSoloOutcome {
  const status = game.status;
  // The player's move limit reached with no checkmate: a draw (the board says "longest length"), never a clear.
  if (!status.over) return soloPlayerMoves(game).length >= CHESS_SOLO_MAX_PLAYER_MOVES && game.position.turn === 0 ? "draw" : "playing";
  if (status.end !== "checkmate") return "draw";
  return status.winner === 0 ? "cleared" : "computer";
}

/** The player's move alone (the board shows it before the computer answers). False when it isn't legal now. */
export function soloPlayerMove(game: ChessGame, uci: string): boolean {
  if (game.position.turn !== 0 || soloPlayerMoves(game).length >= CHESS_SOLO_MAX_PLAYER_MOVES) return false;
  return playUci(game, uci) !== null;
}

/** The computer's answer on its turn, in place; its move as UCI, or null when it isn't its turn / the game is over. */
export function soloComputerMove(game: ChessGame, level: GameDifficulty, seed: number): string | null {
  if (game.status.over || game.position.turn !== 1) return null;
  const choice = chooseBotMove(game.position, level as ChessBotLevel, seed, game.moves.length);
  if (!choice) return null;
  const uci = moveToUci(choice.move);
  return playUci(game, uci) ? uci : null;
}

/** The player's own moves (every other move, from the first): what a clear is checked with. */
export function soloPlayerMoves(game: ChessGame): string[] {
  return game.moves.filter((_, i) => i % 2 === 0).map((m) => m.uci);
}

/**
 * Replays the player's moves against the computer; null when any of them is illegal (a move after the end included)
 * or there are too many. The computer's answers are computed, never taken from the caller.
 */
export function replaySoloChess(level: GameDifficulty, seed: number, playerMoves: readonly string[]): ChessGame | null {
  if (playerMoves.length > CHESS_SOLO_MAX_PLAYER_MOVES) return null;
  const game = newChessGame();
  for (const uci of playerMoves) {
    if (!soloPlayerMove(game, uci)) return null;
    if (!game.status.over && soloComputerMove(game, level, seed) === null) return null;
  }
  return game;
}

/** Whether these player moves are a legal game of that deal in which the player checkmated the computer. */
export function isClearedChessGame(level: GameDifficulty, seed: number, playerMoves: readonly string[]): boolean {
  const game = replaySoloChess(level, seed, playerMoves);
  return game !== null && soloOutcome(game) === "cleared";
}

/**
 * Replays a FULL move list of a saved solo game (player and computer moves) by the rules only, without searching:
 * restoring on this device stays instant. The computer's moves in it are what this device's computer played (saved
 * with its version; saved.ts drops another version's), and the server never trusts them: a clear is re-checked by
 * replaying the player's moves against its own computer. Null when the list isn't a legal game.
 */
export function restoreSoloChess(allMoves: readonly string[]): ChessGame | null {
  const game = newChessGame();
  for (let i = 0; i < allMoves.length; i++) {
    if (i % 2 === 0 && soloPlayerMoves(game).length >= CHESS_SOLO_MAX_PLAYER_MOVES) return null;
    if (!playUci(game, allMoves[i])) return null;
  }
  return game;
}
