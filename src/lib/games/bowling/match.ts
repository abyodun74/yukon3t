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
// - Quick game (the inviter's other format, GameMatch.level = BOWLING_QUICK_LEVEL; NULL = the full game above): ONE game
//   board, the two players throw alternately (player 1, the first mover, then player 2, three times each), EVERY throw at
//   a fresh full rack of ten (no frames, spares or bonus balls); the pins each player knocked down over their three
//   throws are added up, the higher total takes THIS game (FINAL_TALLY), equal totals are a draw (no roll-off). Same
//   aimed tokens, same server wobble (label "release:<player>:<that player's throw index 0..2>"), same physics. Always a
//   single game (never a best of three).
// The view (bowlingMatchView) carries every throw as aimed AND released, the pins standing before it and the pins it
// knocked down, so a browser can animate exactly the server's throw with simulateRoll(before, released); never the
// secret. Tests: match.test.ts, matches.test.ts, actions/game-matches.test.ts ("bowling matches").

import { isOver, newBowlingGame, playThrow, releaseWith, totals, type BowlingGame, type WobbleSource } from "@/lib/games/bowling/game";
import { FULL_RACK, countPins, simulateRoll } from "@/lib/games/bowling/physics";
import { MAX_BALLS, scoreSheet, type FrameView } from "@/lib/games/bowling/rules";
import { ROLL_TOKEN_PATTERN, formatRoll, parseRoll, parseRolls, type Roll } from "@/lib/games/bowling/roll";
import { BOWLING_QUICK_THROWS, type BowlingMatchFormat } from "@/lib/games/bowling/format";

export const BOWLING_MATCH_PLAYERS = 2;
/** Most throws a stored match game may hold: 21 per player. */
export const BOWLING_MATCH_MAX_THROWS = BOWLING_MATCH_PLAYERS * MAX_BALLS;

/** The most throws a stored Quick game may hold (format.ts: three each). */
export const BOWLING_QUICK_MAX_THROWS = BOWLING_MATCH_PLAYERS * BOWLING_QUICK_THROWS;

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

/**
 * One Quick-game throw by whoever's turn it is: released with the server's wobble for that player's throw index, played
 * at a full rack, its pins added to that player's list; the turn then passes to the other player (A, B, A, B, A, B),
 * null after the sixth throw. Null when the game is over.
 */
function playQuickThrow(game: BowlingGame, aimed: Roll, wobble: WobbleSource): BowlingGame | null {
  const player = game.turn;
  if (player === null) return null;
  const index = game.counts[player].length;
  if (index >= BOWLING_QUICK_THROWS) return null;
  const released = releaseWith(aimed, wobble(player, index));
  const result = simulateRoll(FULL_RACK, released, false);
  const counts = game.counts.map((c, p) => (p === player ? [...c, countPins(result.down)] : c));
  const throws = [...game.throws, { player, aimed, released, before: FULL_RACK, down: result.down, gutter: result.gutter }];
  const turn = throws.length >= BOWLING_QUICK_MAX_THROWS ? null : throws.length % BOWLING_MATCH_PLAYERS;
  return { ...game, counts, throws, turn, standing: FULL_RACK };
}

/** Whether a match game is over: the full game's ten frames each, or a Quick game's three throws each. */
function matchGameOver(game: BowlingGame, format: BowlingMatchFormat): boolean {
  if (format === "quick") return game.turn === null && game.throws.length === BOWLING_QUICK_MAX_THROWS;
  return isOver(game);
}

/** Each player's total so far: the full game's scoresheet totals, or a Quick game's pins added up. */
function matchTotals(game: BowlingGame, format: BowlingMatchFormat): number[] {
  if (format === "quick") return game.counts.map((c) => c.reduce((sum, n) => sum + n, 0));
  return totals(game);
}

export function replayBowlingMatch(
  moves: string,
  services: BowlingMatchServices,
  cacheKey: string,
  format: BowlingMatchFormat = "full",
): BowlingGame | null {
  const key = `${cacheKey}|${format}|${moves}`;
  if (cache.has(key)) {
    const hit = cache.get(key)!;
    remember(key, hit);
    return hit;
  }
  const rolls = parseRolls(moves, format === "quick" ? BOWLING_QUICK_MAX_THROWS : BOWLING_MATCH_MAX_THROWS);
  let game: BowlingGame | null = rolls ? newBowlingGame(BOWLING_MATCH_PLAYERS, MATCH_GAME_SEED) : null;
  for (const roll of rolls ?? []) {
    game = format === "quick" ? playQuickThrow(game!, roll, services.wobble) : (playThrow(game!, roll, false, services.wobble)?.game ?? null);
    if (!game) break;
  }
  remember(key, game);
  return game;
}

export type BowlingMatchPlay = { ok: true; moves: string; game: BowlingGame } | { ok: false; reason: "bad_token" | "game_over" };

/** The stored list after one more aimed throw by whoever's turn it is, or why it can't be played. */
export function playBowlingMatch(
  moves: string,
  token: string,
  services: BowlingMatchServices,
  cacheKey: string,
  format: BowlingMatchFormat = "full",
): BowlingMatchPlay {
  const aimed = typeof token === "string" && ROLL_TOKEN_PATTERN.test(token) ? parseRoll(token) : null;
  if (!aimed) return { ok: false, reason: "bad_token" };
  const before = replayBowlingMatch(moves, services, cacheKey, format);
  const game = !before
    ? null
    : format === "quick"
      ? playQuickThrow(before, aimed, services.wobble)
      : (playThrow(before, aimed, false, services.wobble)?.game ?? null);
  if (!game) return { ok: false, reason: "game_over" };
  const next = moves === "" ? formatRoll(aimed) : `${moves} ${formatRoll(aimed)}`;
  remember(`${cacheKey}|${format}|${next}`, game);
  return { ok: true, moves: next, game };
}

/** Where a match game stands: over, and who took it (0 / 1 = game player, the first mover being 0), or null (draw, or not over). */
export function bowlingMatchOutcome(game: BowlingGame, format: BowlingMatchFormat = "full"): { over: boolean; winner: 0 | 1 | null } {
  if (!matchGameOver(game, format)) return { over: false, winner: null };
  const [first, second] = matchTotals(game, format);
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

/**
 * One player's scoresheet (rules.ts scoreSheet): the frames with their marks and running totals, the total so far. A
 * Quick game has no frames (`frames` empty): `counts` are the pins of each of their throws, `total` their sum, and
 * `complete` once all three are thrown.
 */
export type BowlingMatchSheet = { counts: number[]; frames: FrameView[]; total: number; complete: boolean };

/**
 * A match game as both players see it (nothing in it is hidden: the wobble is applied before a throw is stored, and only
 * the throws already made are shown). `sheets[0]` is player 1's (the first mover). `turn`: whose throw is next, null
 * once over; `standing`: the pins standing for that throw (always the full rack in a Quick game). The format itself is
 * MatchView.bowlingFormat.
 */
export type BowlingMatchView = {
  throws: BowlingMatchThrow[];
  sheets: [BowlingMatchSheet, BowlingMatchSheet];
  turn: 1 | 2 | null;
  standing: number;
  over: boolean;
};

export function bowlingMatchView(game: BowlingGame, format: BowlingMatchFormat = "full"): BowlingMatchView {
  const sheet = (p: number): BowlingMatchSheet =>
    format === "quick"
      ? {
          counts: [...game.counts[p]],
          frames: [],
          total: game.counts[p].reduce((sum, n) => sum + n, 0),
          complete: game.counts[p].length === BOWLING_QUICK_THROWS,
        }
      : { counts: [...game.counts[p]], ...scoreSheet(game.counts[p]) };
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
    over: matchGameOver(game, format),
  };
}
