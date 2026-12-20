// Bowling as a shared match between two people (Bowling online, part 1), pure and client-safe: the adapter the referee
// (matches.ts MATCH_RULES, called from the server only) plays a stored game through, and the view both players get.
// - A move is ONE aimed throw (roll.ts token `x..a..p..h..`). GameMatch.moves stores the AIMED tokens only.
// - The server releases each throw with a wobble drawn from the match's server-only secret (match-random.ts, label
//   "release:<player>:<throw index>", given here as `services.wobble`), then runs the same deterministic physics as
//   solo play (game.ts playThrow -> physics.ts simulateRoll). The server's pins are the game; a browser never knows a
//   release before it happens (the HMAC stream can't be predicted from earlier releases).
// - Turns are game.ts's: frame by frame, each player bowls their whole frame (both balls, and the tenth frame's bonus
//   balls), so one player can make several moves in a row. Player 1 (the match's first mover) is game player 0.
// - The game ends once both players finished all ten frames: the higher total takes THIS game (FINAL_TALLY), equal
//   totals are a draw (no roll-off). Nothing is added up across games.
// The view (bowlingMatchView) carries every throw as aimed AND released, the pins standing before it and the pins it
// knocked down, so a browser can animate exactly the server's throw with simulateRoll(before, released); never the
// secret. Tests: match.test.ts, matches.test.ts, actions/game-matches.test.ts ("bowling matches").

import { isOver, newBowlingGame, playThrow, totals, type BowlingGame, type WobbleSource } from "@/lib/games/bowling/game";
import { MAX_BALLS, scoreSheet, type FrameView } from "@/lib/games/bowling/rules";
import { ROLL_TOKEN_PATTERN, formatRoll, parseRoll, parseRolls, type Roll } from "@/lib/games/bowling/roll";

export const BOWLING_MATCH_PLAYERS = 2;
/** Most throws a stored match game may hold: 21 per player. */
export const BOWLING_MATCH_MAX_THROWS = BOWLING_MATCH_PLAYERS * MAX_BALLS;

/** What the server hands the referee: the match's secret-keyed wobble numbers per (player, throw index). */
export type BowlingMatchServices = { wobble: WobbleSource };

/** The seed field of a match game: never used for its wobble (the services give it), fixed so it means nothing. */
const MATCH_GAME_SEED = 0;

/**
 * A short replay cache: one action reads the same stored game more than once (the state, the move, the view), and a
 * replay runs the physics once per throw. The replay is a pure function of (secret, moves); `cacheKey` is the match id
 * with a one-way tag of its secret (matches-data.ts), so nothing is shared between matches. Server memory only.
 */
const cache = new Map<string, BowlingGame | null>();
const CACHE_SIZE = 32;

function remember(key: string, game: BowlingGame | null): void {
  cache.delete(key);
  cache.set(key, game);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
}

export function replayBowlingMatch(moves: string, services: BowlingMatchServices, cacheKey: string): BowlingGame | null {
  const key = `${cacheKey}|${moves}`;
  if (cache.has(key)) {
    const hit = cache.get(key)!;
    remember(key, hit);
    return hit;
  }
  const rolls = parseRolls(moves, BOWLING_MATCH_MAX_THROWS);
  let game: BowlingGame | null = rolls ? newBowlingGame(BOWLING_MATCH_PLAYERS, MATCH_GAME_SEED) : null;
  for (const roll of rolls ?? []) {
    const step = playThrow(game!, roll, false, services.wobble);
    if (!step) {
      game = null;
      break;
    }
    game = step.game;
  }
  remember(key, game);
  return game;
}

export type BowlingMatchPlay = { ok: true; moves: string; game: BowlingGame } | { ok: false; reason: "bad_token" | "game_over" };

/** The stored list after one more aimed throw by whoever's turn it is, or why it can't be played. */
export function playBowlingMatch(moves: string, token: string, services: BowlingMatchServices, cacheKey: string): BowlingMatchPlay {
  const aimed = typeof token === "string" && ROLL_TOKEN_PATTERN.test(token) ? parseRoll(token) : null;
  if (!aimed) return { ok: false, reason: "bad_token" };
  const before = replayBowlingMatch(moves, services, cacheKey);
  const step = before ? playThrow(before, aimed, false, services.wobble) : null;
  if (!step) return { ok: false, reason: "game_over" };
  const next = moves === "" ? formatRoll(aimed) : `${moves} ${formatRoll(aimed)}`;
  remember(`${cacheKey}|${next}`, step.game);
  return { ok: true, moves: next, game: step.game };
}

/** Where a match game stands: over, and who took it (0 / 1 = game player, the first mover being 0), or null (draw, or not over). */
export function bowlingMatchOutcome(game: BowlingGame): { over: boolean; winner: 0 | 1 | null } {
  if (!isOver(game)) return { over: false, winner: null };
  const [first, second] = totals(game);
  return { over: true, winner: first === second ? null : first > second ? 0 : 1 };
}

/** One throw as both players see it. `player` 1 = the match's first mover (MatchView.you). */
export type BowlingMatchThrow = {
  player: 1 | 2;
  /** The throw as aimed (the stored token) and as really released (aimed + the server's wobble). */
  aimed: Roll;
  released: Roll;
  /** Pins standing before the throw and pins it knocked down (bit i = pin i + 1, physics.ts FULL_RACK). */
  before: number;
  down: number;
  /** The ball went into the gutter before reaching the pins. */
  gutter: boolean;
};

/** One player's scoresheet (rules.ts scoreSheet): the frames with their marks and running totals, the total so far. */
export type BowlingMatchSheet = { counts: number[]; frames: FrameView[]; total: number; complete: boolean };

/**
 * A match game as both players see it (nothing in it is hidden: the wobble is applied before a throw is stored, and only
 * the throws already made are shown). `sheets[0]` is player 1's (the first mover). `turn`: whose throw is next, null
 * once over; `standing`: the pins standing for that throw.
 */
export type BowlingMatchView = {
  throws: BowlingMatchThrow[];
  sheets: [BowlingMatchSheet, BowlingMatchSheet];
  turn: 1 | 2 | null;
  standing: number;
  over: boolean;
};

export function bowlingMatchView(game: BowlingGame): BowlingMatchView {
  const sheet = (p: number): BowlingMatchSheet => ({ counts: [...game.counts[p]], ...scoreSheet(game.counts[p]) });
  return {
    throws: game.throws.map((t) => ({
      player: t.player === 0 ? 1 : 2,
      aimed: { ...t.aimed },
      released: { ...t.released },
      before: t.before,
      down: t.down,
      gutter: t.gutter,
    })),
    sheets: [sheet(0), sheet(1)],
    turn: game.turn === null ? null : game.turn === 0 ? 1 : 2,
    standing: game.standing,
    over: isOver(game),
  };
}
