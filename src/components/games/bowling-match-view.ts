// Bowling online (part 2), pure: what the match screen (bowling-matches.tsx) makes of the server's view
// (MatchView.bowling, bowling/match.ts). No React, no clocks, no randomness, and nothing from the server: every throw
// here is one the server already released (aimed + its secret wobble), so the lane plays back exactly where the ball
// really went with the same physics (bowling-playback.ts runs simulateRoll(before, released, true)).
// - throwsToReplay: which throws are new since the screen last showed this game. The first look at a game shows where it
//   stands without replaying its history; later copies (a move's answer, a realtime refresh) hand only the throws not
//   yet shown to the lane, several at once when they arrive together; an older copy arriving late is ignored.
// - the scoresheet's rows in player order (player 1 = the match's first mover), its counts while throws still play back,
//   and the frame being bowled; in a Quick game (MatchView.bowlingFormat "quick") the throw being made (1 to 3), each
//   throw's pins and the running totals instead of frames.
// Tests: bowling-match-view.test.ts.

import { FULL_RACK, countPins } from "@/lib/games/bowling/physics";
import { nextBall } from "@/lib/games/bowling/rules";
import { BOWLING_QUICK_THROWS } from "@/lib/games/bowling/format";
import { BALL_COLORS } from "@/lib/games/bowling/palette";
import { describeThrow } from "@/components/games/bowling-text";
import type { BowlingThrow } from "@/lib/games/bowling/game";
import type { BowlingMatchThrow, BowlingMatchView } from "@/lib/games/bowling/match";
import type { QueuedThrow } from "@/components/games/bowling-playback";
import type { gamesEn } from "@/lib/i18n/en/games";

type BowlingWords = (typeof gamesEn)["bowling"];

/** The open game as the lane last showed it: which match, and how many of its throws were handed to the lane. */
export type ShownThrows = { matchId: string; count: number } | null;

export type Replay = { shown: ShownThrows; fresh: BowlingMatchThrow[]; older: boolean };

/**
 * The throws of `throws` (a fresh copy of match `matchId`) to play back now. A different match (or nothing shown yet)
 * is a first look: nothing replays. A copy with fewer throws than already shown is older than what's on screen
 * (`older`: keep showing what's there).
 */
export function throwsToReplay(shown: ShownThrows, matchId: string, throws: readonly BowlingMatchThrow[]): Replay {
  if (!shown || shown.matchId !== matchId) return { shown: { matchId, count: throws.length }, fresh: [], older: false };
  if (throws.length < shown.count) return { shown, fresh: [], older: true };
  return { shown: { matchId, count: throws.length }, fresh: throws.slice(shown.count), older: false };
}

/** A view's throw as the playback takes it (game.ts BowlingThrow: player 0 is the match's player 1). */
export function laneThrow(t: BowlingMatchThrow): BowlingThrow {
  return { player: t.player - 1, aimed: { ...t.aimed }, released: { ...t.released }, before: t.before, down: t.down, gutter: t.gutter };
}

/** The ball colour of a match player (1 or 2), as solo and one-device play colour players 1 and 2. */
export function ballColorOf(player: 1 | 2): string {
  return BALL_COLORS[player - 1];
}

/** The scoresheet's row names in player order: player 1 (the first mover) first. */
export function sheetNames(you: 1 | 2, youName: string, themName: string): [string, string] {
  return you === 1 ? [youName, themName] : [themName, youName];
}

/** Each player's pin counts after the first `shown` throws (the scoresheet waits for a throw's playback). */
export function countsShown(throws: readonly BowlingMatchThrow[], shown: number): [number[], number[]] {
  const counts: [number[], number[]] = [[], []];
  for (const t of throws.slice(0, Math.max(0, shown))) counts[t.player - 1].push(countPins(t.down));
  return counts;
}

/** The frame (1-10) the player whose turn it is bowls now; null once the game is over. */
export function frameNow(view: BowlingMatchView): number | null {
  if (view.turn === null) return null;
  const next = nextBall(view.sheets[view.turn - 1].counts);
  return next ? next.frame + 1 : null;
}

/** A Quick game: the throw (1 to BOWLING_QUICK_THROWS) the player whose turn it is makes now; null once the game is over. */
export function throwNow(view: BowlingMatchView): number | null {
  if (view.turn === null) return null;
  const made = view.sheets[view.turn - 1].counts.length;
  return made < BOWLING_QUICK_THROWS ? made + 1 : null;
}

/** A Quick game's row: each of the player's throws as the pins it knocked down, or null for a throw not shown yet. */
export function quickCells(counts: readonly number[]): (number | null)[] {
  return Array.from({ length: BOWLING_QUICK_THROWS }, (_, i) => counts[i] ?? null);
}

/** A Quick game's running total: the pins of the throws shown so far, added up. */
export function pinsTotal(counts: readonly number[]): number {
  return counts.reduce((sum, n) => sum + n, 0);
}

/** This game's totals from one player's side. */
export function totalsFor(view: BowlingMatchView, you: 1 | 2): { you: number; them: number } {
  return { you: view.sheets[you - 1].total, them: view.sheets[you === 1 ? 1 : 0].total };
}

/**
 * The lane's queue for new throws `fresh` (the last ones of `view.throws`): each throw's sentence, then whose turn it is
 * when the turn passes to the other player, and after the last throw of a game just over its result (`result`), so
 * nothing is said before the ball that decided it has rolled.
 */
export function replayQueue(
  t: BowlingWords,
  view: BowlingMatchView,
  fresh: readonly BowlingMatchThrow[],
  names: { you: 1 | 2; youName: string; themName: string; yourTurn: string; theirTurn: string; result: string | null },
): QueuedThrow[] {
  const start = view.throws.length - fresh.length;
  return fresh.map((thrown, i) => {
    const index = start + i;
    const who = thrown.player === names.you ? names.youName : names.themName;
    let text = describeThrow(t, who, laneThrow(thrown), thrown.before === FULL_RACK);
    const last = index === view.throws.length - 1;
    const after = last ? view.turn : view.throws[index + 1].player;
    if (after !== null && after !== thrown.player) text = `${text} ${after === names.you ? names.yourTurn : names.theirTurn}`;
    if (last && view.over && names.result) text = `${text} ${names.result}`;
    return { thrown: laneThrow(thrown), ballColor: ballColorOf(thrown.player), text };
  });
}
