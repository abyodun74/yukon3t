// The shootout's rules (Penalty Shootout, Games hub Phase 7), pure and client-safe: two sides take turns, side 0 first
// (A, B, A, B...). Each kick is a kicker's Kick against a keeper's Dive, resolved by resolver.ts.
// - Five kicks each. The shootout ends EARLY as soon as one side can't catch up: its goals plus the kicks it has left in
//   the five are fewer than the other side's goals.
// - Level after five each: sudden death, one round (a kick each) at a time; the first round that leaves the sides
//   apart ends it.
// - Cap: at most SHOOTOUT_SUDDEN_DEATH_MAX_ROUNDS rounds of sudden death (SHOOTOUT_MAX_KICKS_PER_SIDE kicks per side in
//   all). Still level after that: the documented tie-break is a DRAW (no coin toss, nothing random decides it).
// Goals decide one shootout only: nothing here adds up across games. Tokens (what a game is sent as): a kick is
// "K" + aim column 0-6 + aim row 0-2 + power 1-9 + curl as a letter a-g (-3..3, "d" = none), e.g. "K527d"; a dive is
// "D" + zone column 0-2 + zone row 0-1, e.g. "D21". One canonical spelling each. Tests: shootout.test.ts.

import { CURL_MAX, isDive, isKick, resolveKick, type Dive, type Kick, type KickResult } from "@/lib/games/soccer/resolver";

export const SHOOTOUT_REGULATION_KICKS = 5;
export const SHOOTOUT_SUDDEN_DEATH_MAX_ROUNDS = 5;
export const SHOOTOUT_MAX_KICKS_PER_SIDE = SHOOTOUT_REGULATION_KICKS + SHOOTOUT_SUDDEN_DEATH_MAX_ROUNDS;
export const SHOOTOUT_MAX_KICKS = 2 * SHOOTOUT_MAX_KICKS_PER_SIDE;

export type Side = 0 | 1;

export type KickRecord = { kicker: Side; kick: Kick; dive: Dive; result: KickResult };

export type ShootoutEnd = "early" | "five" | "sudden_death" | "draw";

export type ShootoutState = {
  kicks: KickRecord[];
  goals: [number, number];
  taken: [number, number];
  over: boolean;
  /** The side that took THIS shootout, null while playing or for a draw. */
  winner: Side | null;
  end: ShootoutEnd | null;
};

export function newShootout(): ShootoutState {
  return { kicks: [], goals: [0, 0], taken: [0, 0], over: false, winner: null, end: null };
}

/** Whose kick is next (side 0 takes the even kicks). */
export function nextKicker(state: ShootoutState): Side {
  return (state.kicks.length % 2) as Side;
}

/** Whether the next kick is in sudden death. */
export function inSuddenDeath(state: ShootoutState): boolean {
  return state.kicks.length >= 2 * SHOOTOUT_REGULATION_KICKS;
}

/** The end decided after a kick, from the counts alone. */
export function decide(goals: readonly [number, number], taken: readonly [number, number]): { winner: Side | null; end: ShootoutEnd | null } {
  const [ga, gb] = goals;
  const [ta, tb] = taken;
  if (ta <= SHOOTOUT_REGULATION_KICKS && tb <= SHOOTOUT_REGULATION_KICKS) {
    const leftA = SHOOTOUT_REGULATION_KICKS - ta;
    const leftB = SHOOTOUT_REGULATION_KICKS - tb;
    if (ga > gb + leftB) return { winner: 0, end: ta === SHOOTOUT_REGULATION_KICKS && tb === SHOOTOUT_REGULATION_KICKS ? "five" : "early" };
    if (gb > ga + leftA) return { winner: 1, end: ta === SHOOTOUT_REGULATION_KICKS && tb === SHOOTOUT_REGULATION_KICKS ? "five" : "early" };
    return { winner: null, end: null };
  }
  // Sudden death: decided only once both sides have kicked the same number of times.
  if (ta !== tb) return { winner: null, end: null };
  if (ga !== gb) return { winner: ga > gb ? 0 : 1, end: "sudden_death" };
  if (ta >= SHOOTOUT_MAX_KICKS_PER_SIDE) return { winner: null, end: "draw" };
  return { winner: null, end: null };
}

/**
 * The next kick (taken by nextKicker), resolved with the deal's seed: a new state, or null when the shootout is over or
 * an input isn't a Kick / Dive. `seed` is the deal's (solo) or the device game's (pass-and-play) seed.
 */
export function playKick(state: ShootoutState, seed: number, kick: Kick, dive: Dive): ShootoutState | null {
  if (state.over || !isKick(kick) || !isDive(dive)) return null;
  const kicker = nextKicker(state);
  const result = resolveKick(seed, state.kicks.length, kick, dive);
  const goals: [number, number] = [state.goals[0], state.goals[1]];
  const taken: [number, number] = [state.taken[0], state.taken[1]];
  taken[kicker] += 1;
  if (result.outcome === "goal") goals[kicker] += 1;
  const { winner, end } = decide(goals, taken);
  return { kicks: [...state.kicks, { kicker, kick, dive, result }], goals, taken, over: end !== null, winner, end };
}

// ---------- Tokens ----------

const CURL_LETTERS = "abcdefg";
export const KICK_TOKEN = /^K[0-6][0-2][1-9][a-g]$/;
export const DIVE_TOKEN = /^D[0-2][01]$/;
export const CHOICE_TOKEN = /^(K[0-6][0-2][1-9][a-g]|D[0-2][01])$/;

export function formatKick(k: Kick): string {
  return `K${k.col}${k.row}${k.power}${CURL_LETTERS[k.curl + CURL_MAX]}`;
}

export function formatDive(d: Dive): string {
  return `D${d.col}${d.row}`;
}

export function parseKick(token: string): Kick | null {
  if (!KICK_TOKEN.test(token)) return null;
  return { col: Number(token[1]), row: Number(token[2]), power: Number(token[3]), curl: CURL_LETTERS.indexOf(token[4]) - CURL_MAX };
}

export function parseDive(token: string): Dive | null {
  if (!DIVE_TOKEN.test(token)) return null;
  return { col: Number(token[1]), row: Number(token[2]) };
}

/** A space-separated list of choice tokens; null for anything else (an empty string is an empty list). */
export function parseChoiceList(text: string): string[] | null {
  if (text === "") return [];
  const tokens = text.split(" ");
  return tokens.every((t) => CHOICE_TOKEN.test(t)) ? tokens : null;
}
