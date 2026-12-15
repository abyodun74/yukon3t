// Numbered seeded deals for the Games hub's games that are dealt from a seed rather than taken from a stored bank
// (Memory Pairs, Merge, solo Four in a Row, solo Chess, solo Pool and solo Snooker, whose computer opponents play from
// the deal's seed; Pool's rack order too), pure and client-safe. Each level has DEALS_PER_LEVEL deals, named like Sudoku's puzzles
// ("b01".."b99", "i01".., "e01".., src/lib/games/progress.ts), so progress, unlocks and the once-only clear work
// exactly as for Sudoku and need no schema change: GameProgress keeps one row per person and game, so "b07" of Memory
// and "b07" of Merge are different rows. A deal's seed comes from its name alone (dealSeed), so the server can replay
// any deal it handed out from its id, and the browser plays the same deal from the same seed. The seed is not a
// secret: it has to reach the browser for local play (see the honesty note in actions/games.ts). What a browser does
// not get is a deal's ticket in readable form: the server signs and encrypts it (deal-ticket.ts, server-only) and only
// the plausibility-floor numbers below are shared, so a board can wait them out instead of being refused.
// Tests: deals.test.ts.

import { hashString } from "@/lib/games/seeded";
import { isPuzzleId, puzzleIdFor, type GameDifficulty } from "@/lib/games/progress";

/** Deals per level and game. Two-digit ids, so at most 99. */
export const DEALS_PER_LEVEL = 99;

/** The games dealt from seeds (Sudoku uses its stored bank). */
export type DealtGame = "memory" | "merge" | "fourInARow" | "chess" | "pool" | "snooker" | "wordTiles" | "soccer" | "racing" | "ticTacToe" | "jigsaw" | "blackjack" | "bowling";

/** A deal as a browser gets it: its id, level and seed. */
export type DealView = { id: string; difficulty: GameDifficulty; seed: number };

/** A deal as a loader hands it out: with its ticket (deal-ticket.ts, opaque to the browser, sent back with the game). */
export type IssuedDeal = DealView & { ticket: string };

/** A deal on the board: when this device received it (its own clock), so it knows how long to wait before a check. */
export type PlayDeal = IssuedDeal & { receivedAt: number };

/** How long a deal's ticket can check a game: a week, so a game saved on this device can be finished days later. */
export const DEAL_TICKET_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** A device forgets a saved game this long before its ticket runs out (it could no longer be checked). */
export const DEAL_TICKET_DEVICE_MARGIN_MS = 60 * 60 * 1000;

/** Longest ticket accepted (Zod, saved games): far above the few hundred characters a real one has. */
export const DEAL_TICKET_MAX_LENGTH = 2048;

/**
 * The plausibility floor (see actions/games.ts): a constant minimum plus a per-flip (Memory), per-move (Merge) or
 * per-disc (solo Four in a Row: the player's own drops, each answered by the computer's) or per-move (solo Chess: the
 * player's own moves, each answered by the computer's) or per-shot (solo Pool and Snooker: the player's own shots; a
 * shot is aimed, then rolls for seconds on the board) or per-turn (solo Word Tiles: the player's own turns, each a word to
 * find and lay down) or per-kick (solo Penalty Shootout: the player's own choice on every kick, a kick aimed or a dive
 * chosen, each followed by the kick playing out on the board) or per-tick (Ghost Racing: a run IS its tick count, 60 ticks a
 * second of real driving, so a run of T ticks took at least T / 60 seconds; RACING_MS_PER_TICK is 16 ms, just under the
 * 16.67 ms a tick really lasts, as slack for clocks; the 3-2-1-GO before the start adds 3 s on top that the floor ignores)
 * or per-mark (solo Tic-Tac-Toe: the player's own marks, each answered by the computer's) or per-placement (Jigsaw: every
 * piece put on the board, fitting or not, each one picked from the tray and dragged or tapped into a space) or per-decision
 * (Blackjack: every Hit, Stand or Double, each answered by a card dealt on the table) or per-throw (solo Bowling: the
 * person's own throws, each aimed, then rolled down the lane on the board, with the computer's frames in between) time.
 */
export const DEAL_MIN_PLAY_MS = 3000;
export const DEAL_MS_PER_STEP: Readonly<Record<DealtGame, number>> = {
  memory: 250,
  merge: 150,
  fourInARow: 400,
  chess: 800,
  pool: 1500,
  snooker: 1500,
  wordTiles: 2000,
  soccer: 1500,
  racing: 16,
  ticTacToe: 400,
  jigsaw: 300,
  blackjack: 700,
  bowling: 2000,
};

/** The least time a game of `steps` flips or moves can have taken since its deal was handed out. */
export function minPlayMs(game: DealtGame, steps: number): number {
  return DEAL_MIN_PLAY_MS + steps * DEAL_MS_PER_STEP[game];
}

/**
 * How long a board waits before sending a finished game, so an honest game is never refused as too quick: the floor
 * minus the time since this device received the deal (it receives it after the server issued it, so this is never
 * shorter than the server's own count, give or take the clocks of different servers, which the server allows for).
 */
export function waitBeforeCheckMs(game: DealtGame, steps: number, receivedAt: number, now: number): number {
  const floor = minPlayMs(game, steps);
  return Math.min(floor, Math.max(0, floor - (now - receivedAt)));
}

/** Whether a saved game's ticket can still check it (received on this device, not in the future, not near its end). */
export function isTicketUsable(receivedAt: number, now: number): boolean {
  return (
    Number.isFinite(receivedAt) &&
    receivedAt <= now + 60_000 &&
    now - receivedAt < DEAL_TICKET_MAX_AGE_MS - DEAL_TICKET_DEVICE_MARGIN_MS
  );
}

/** The deal number in an id ("b07" -> 7), or null for anything that isn't a deal id. */
export function dealNumber(id: string): number | null {
  if (!isPuzzleId(id)) return null;
  const n = Number(id.slice(1));
  return n >= 1 && n <= DEALS_PER_LEVEL ? n : null;
}

/** The seed of deal `id` of `game` (an unsigned 32-bit number), the same everywhere. */
export function dealSeed(game: DealtGame, id: string): number {
  return hashString(`yukon3t.games.${game}.deal:${id}`);
}

/** The deal `id` of `game` at `difficulty`, as a browser gets it; null for an id that isn't a deal of that level. */
export function dealView(game: DealtGame, difficulty: GameDifficulty, id: string): DealView | null {
  if (dealNumber(id) === null || id[0] !== difficulty[0]) return null;
  return { id, difficulty, seed: dealSeed(game, id) };
}

/**
 * The next deal to offer at `difficulty`: the first one in number order after `afterId` (wrapping round) that this
 * person hasn't cleared; once every deal of the level is cleared, simply the next one (a replay, which counts
 * nothing). `afterId` of another level, unknown or absent: from the start of the level.
 */
export function nextDeal(
  game: DealtGame,
  difficulty: GameDifficulty,
  clearedIds: readonly string[],
  afterId?: string | null,
): DealView {
  const ids = Array.from({ length: DEALS_PER_LEVEL }, (_, i) => puzzleIdFor(difficulty, i + 1));
  const cleared = new Set(clearedIds);
  const start = afterId ? ids.indexOf(afterId) + 1 : 0;
  const ordered = [...ids.slice(start), ...ids.slice(0, start)];
  const id = ordered.find((candidate) => !cleared.has(candidate)) ?? ordered[0];
  return { id, difficulty, seed: dealSeed(game, id) };
}
