// A solo Penalty Shootout against the built-in computer (Games hub Phase 7), pure and client-safe. The player is side 0
// and kicks first; kicks alternate, so on every even kick the player kicks (a "K" token) against the computer keeper,
// and on every odd kick the computer kicks against the player in goal (a "D" token). The computer's half of each kick
// (bot.ts) is a function of the level, the deal's seed, the kick number and the player's EARLIER choices only. So a
// whole game is just the player's own tokens, one per kick: the board plays them, and the server replays them
// (submitSoccerGame in actions/games.ts) working out every computer choice itself, exactly like solo Chess and Pool.
// Cleared = the player takes the shootout (more goals); the computer taking it or a draw after the sudden-death cap
// clears nothing. Tests: solo.test.ts.

import { chooseBotDive, chooseBotKick, type PlayerHistory } from "@/lib/games/soccer/bot";
import { parseDive, parseKick, playKick, newShootout, SHOOTOUT_MAX_KICKS, type ShootoutState } from "@/lib/games/soccer/shootout";
import type { Dive, Kick } from "@/lib/games/soccer/resolver";
import type { GameDifficulty } from "@/lib/games/progress";

/** One token per kick, the player's: never more than the shootout's cap. */
export const SOCCER_SOLO_MAX_PLAYER_CHOICES = SHOOTOUT_MAX_KICKS;

export type SoccerSoloOutcome = "playing" | "cleared" | "computer" | "draw";

export type SoccerSolo = { level: GameDifficulty; seed: number; state: ShootoutState; tokens: string[] };

export function newSoccerSolo(level: GameDifficulty, seed: number): SoccerSolo {
  return { level, seed, state: newShootout(), tokens: [] };
}

/** What the player does on the next kick: kick (side 0's turn) or dive; null once it's over. */
export function playerRole(solo: SoccerSolo): "kick" | "dive" | null {
  if (solo.state.over) return null;
  return solo.state.kicks.length % 2 === 0 ? "kick" : "dive";
}

export function soccerSoloOutcome(solo: SoccerSolo): SoccerSoloOutcome {
  const s = solo.state;
  if (!s.over) return "playing";
  if (s.winner === 0) return "cleared";
  if (s.winner === 1) return "computer";
  return "draw";
}

/** The player's earlier kicks and dives (what the computer may know before kick `solo.state.kicks.length`). */
export function playerHistory(solo: SoccerSolo): PlayerHistory {
  const kicks: Kick[] = [];
  const dives: Dive[] = [];
  for (const k of solo.state.kicks) {
    if (k.kicker === 0) kicks.push(k.kick);
    else dives.push(k.dive);
  }
  return { kicks, dives };
}

/** The computer's half of the next kick: its dive when the player kicks, its kick when the player dives. */
export function computerChoice(solo: SoccerSolo): { kick: Kick } | { dive: Dive } | null {
  const role = playerRole(solo);
  if (!role) return null;
  const kickNo = solo.state.kicks.length;
  const history = playerHistory(solo);
  return role === "kick"
    ? { dive: chooseBotDive(solo.level, solo.seed, kickNo, history) }
    : { kick: chooseBotKick(solo.level, solo.seed, kickNo, history) };
}

/** The player's token for the next kick, in place. False (nothing changed) when it isn't allowed now. */
export function soloChoice(solo: SoccerSolo, token: string): boolean {
  const role = playerRole(solo);
  if (!role || solo.tokens.length >= SOCCER_SOLO_MAX_PLAYER_CHOICES) return false;
  const computer = computerChoice(solo);
  if (!computer) return false;
  let next: ShootoutState | null = null;
  if (role === "kick") {
    const kick = parseKick(token);
    if (!kick || !("dive" in computer)) return false;
    next = playKick(solo.state, solo.seed, kick, computer.dive);
  } else {
    const dive = parseDive(token);
    if (!dive || !("kick" in computer)) return false;
    next = playKick(solo.state, solo.seed, computer.kick, dive);
  }
  if (!next) return false;
  solo.state = next;
  solo.tokens.push(token);
  return true;
}

/** Replays the player's tokens against the computer; null when any token isn't allowed when it comes. */
export function replaySoccerSolo(level: GameDifficulty, seed: number, tokens: readonly string[]): SoccerSolo | null {
  if (tokens.length > SOCCER_SOLO_MAX_PLAYER_CHOICES) return null;
  const solo = newSoccerSolo(level, seed);
  for (const token of tokens) if (!soloChoice(solo, token)) return null;
  return solo;
}

/** Whether these tokens are a legal, finished shootout of that deal that the player took. */
export function isClearedSoccerGame(level: GameDifficulty, seed: number, tokens: readonly string[]): boolean {
  if (tokens.length === 0) return false;
  const solo = replaySoccerSolo(level, seed, tokens);
  return solo !== null && soccerSoloOutcome(solo) === "cleared";
}
