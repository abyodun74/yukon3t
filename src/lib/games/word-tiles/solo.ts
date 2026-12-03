// A solo Word Tiles game against the built-in computer (Games hub Phase 6), pure and client-safe. The player moves
// first (player 0); after each of their turns that doesn't end the game the computer (bot.ts, the level's strength)
// takes its turn. The bag comes from the deal's seed (rules.ts seededWordTilesRandom) and the computer is deterministic
// for the seed, the position and the turn, so a whole game is just the player's turns (placements, swaps, passes): the
// board replays them, and the server replays them to check a claimed clear (submitWordTilesGame in actions/games.ts),
// like every other solo game. Cleared = the game ended by the rules with the player's total higher than the computer's;
// equal totals are a draw and clear nothing. Honest limit (like every solo game): the seed reaches the browser, so a
// modified client could work out the bag and the computer's rack; it would still have to play a legal game to the end
// and wait out the ticket's floor, and nothing is ranked or shown to anyone else. Tests: solo.test.ts.

import { chooseBotMove, type WordTilesBotLevel } from "@/lib/games/word-tiles/bot";
import type { Dawg } from "@/lib/games/word-tiles/dawg";
import {
  WORD_TILES_EN,
  WT_SOLO_MAX_PLAYER_TURNS,
  newWordTilesGame,
  playWordTilesMove,
  seededWordTilesRandom,
  type PlayResult,
  type WordChecker,
  type WordTilesMove,
  type WordTilesState,
} from "@/lib/games/word-tiles/rules";

export { WORD_TILES_EN };

/** Most player turns one solo game may take (a real game ends well before: every tile placed brings the end closer). */
export { WT_SOLO_MAX_PLAYER_TURNS };

export type WordTilesSoloOutcome = "playing" | "cleared" | "computer" | "draw";

export function soloOutcome(state: WordTilesState): WordTilesSoloOutcome {
  if (!state.over) return "playing";
  return state.winner === 0 ? "cleared" : state.winner === 1 ? "computer" : "draw";
}

export function playerTurnCount(state: WordTilesState): number {
  return state.log.filter((t) => t.player === 0).length;
}

export function newSoloGame(seed: number): WordTilesState {
  return newWordTilesGame(WORD_TILES_EN, seededWordTilesRandom(seed));
}

/** The player's turn alone (the board shows it before the computer answers). */
export function soloPlayerTurn(state: WordTilesState, move: WordTilesMove, dict: WordChecker, seed: number): PlayResult {
  if (state.toMove !== 0) return { ok: false, error: "game_over" };
  if (playerTurnCount(state) >= WT_SOLO_MAX_PLAYER_TURNS) return { ok: false, error: "game_over" };
  return playWordTilesMove(WORD_TILES_EN, state, move, dict, seededWordTilesRandom(seed));
}

/** The computer's turn (state.toMove === 1): its move and the state after it, or null when it isn't its turn. */
export function soloComputerTurn(
  state: WordTilesState,
  dawg: Dawg,
  level: WordTilesBotLevel,
  seed: number,
): { move: WordTilesMove; state: WordTilesState } | null {
  if (state.over || state.toMove !== 1) return null;
  const move = chooseBotMove(WORD_TILES_EN, state, dawg, level, seed);
  const out = playWordTilesMove(WORD_TILES_EN, state, move, dawg, seededWordTilesRandom(seed));
  return out.ok ? { move, state: out.state } : null;
}

/**
 * Replays the player's turns against the computer; null when any of them isn't legal (a word not in the dictionary, a
 * turn after the end) or there are too many. The computer's turns are worked out here, never taken from the caller.
 */
export function replaySoloWordTiles(
  level: WordTilesBotLevel,
  seed: number,
  playerMoves: readonly WordTilesMove[],
  dawg: Dawg,
): WordTilesState | null {
  if (playerMoves.length > WT_SOLO_MAX_PLAYER_TURNS) return null;
  let state = newSoloGame(seed);
  for (const move of playerMoves) {
    if (state.over) return null;
    const mine = soloPlayerTurn(state, move, dawg, seed);
    if (!mine.ok) return null;
    state = mine.state;
    if (!state.over) {
      const theirs = soloComputerTurn(state, dawg, level, seed);
      if (!theirs) return null;
      state = theirs.state;
    }
  }
  return state;
}

/** Whether these player turns are a legal, finished game of that deal that the player took on points. */
export function isClearedWordTilesGame(level: WordTilesBotLevel, seed: number, playerMoves: readonly WordTilesMove[], dawg: Dawg): boolean {
  const state = replaySoloWordTiles(level, seed, playerMoves, dawg);
  return state !== null && soloOutcome(state) === "cleared";
}

/**
 * Replays a FULL saved turn list (the player's and the computer's, in order) by the rules only, without the dictionary
 * or a search, so restoring on this device is instant. The server never trusts the computer's turns in it: a clear is
 * re-checked by replaying the player's turns against its own computer. Null when the list isn't a legal game.
 */
export function restoreSoloWordTiles(seed: number, allMoves: readonly WordTilesMove[]): WordTilesState | null {
  let state = newSoloGame(seed);
  const random = seededWordTilesRandom(seed);
  for (const move of allMoves) {
    if (state.toMove === 0 && playerTurnCount(state) >= WT_SOLO_MAX_PLAYER_TURNS) return null;
    const out = playWordTilesMove(WORD_TILES_EN, state, move, null, random);
    if (!out.ok) return null;
    state = out.state;
  }
  return state;
}

/** The player's own turns of a game (what a clear is checked with). */
export function soloPlayerMoves(allMoves: readonly WordTilesMove[]): WordTilesMove[] {
  return allMoves.filter((_, i) => i % 2 === 0);
}
