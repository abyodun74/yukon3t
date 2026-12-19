// Best of three (Games hub Phase D), pure and client-safe: the rules a two-player series of games is decided with.
// Tests: match-series.test.ts. Server half: matches-data.ts (seriesStatesOf), actions: actions/game-matches.ts
// (inviteToMatch with bestOf 3, playAgain as "Next game").
//
// A series is a chain of ordinary matches between the same two people, same game, venue and level. Its first game has
// seriesGame 1 and no seriesId; every later game has seriesGame 2..5 and seriesId = the first game's id (a CHECK and the
// unique (seriesId, seriesGame) in the database keep that consistent). Nothing is counted in a column: the tally is
// worked out here from the series' own games every time it is shown (at most SERIES_MAX_GAMES rows).
// - A game FINISHED with a real result that names a player (a line, a checkmate, a final ball, a final tally, or a
//   resignation, which names the other player) is a game taken by that player. A DRAW counts for nobody.
// - The series is over when someone has taken SERIES_WINS_NEEDED games (the series is theirs), or after
//   SERIES_MAX_GAMES games with a real result without that (it ends level), or when it ends early: a game ended
//   ABANDONED or ENDED (or a first invite that was never accepted), or no next game was started within
//   MATCH_IDLE_TTL_MS after the last game finished. An early end has no result, but the tally stays shown.
// - The first move alternates game after game: the next game's first mover is whoever did not move first in the last.

import { MATCH_IDLE_TTL_MS, firstMoverOf, opponentOf, playAgainAllowed, type MatchRow } from "@/lib/games/matches";

export const SERIES_BEST_OF = 3;
export const SERIES_MAX_GAMES = 5;
export const SERIES_WINS_NEEDED = 2;

/** The columns a series is worked out from (what matches-data selects for a series' games). */
export type SeriesGameRow = Pick<
  MatchRow,
  "id" | "inviterId" | "inviteeId" | "firstMoverId" | "status" | "winnerId" | "endReason" | "finishedAt"
> & { seriesGame: number | null; seriesId: string | null };

/** How a series ended: a player took it, it ended level after SERIES_MAX_GAMES games, or it ended early (no result). */
export type SeriesOutcome = null | { takenBy: string } | "level" | "ended";

export type SeriesState = {
  /** The first game's id: every later game's seriesId. */
  rootId: string;
  /** The number of the latest game (1..SERIES_MAX_GAMES). */
  games: number;
  /** The latest game's id. */
  lastId: string;
  /** Games taken so far, by player id (both players present, 0 when none). */
  taken: Readonly<Record<string, number>>;
  over: boolean;
  outcome: SeriesOutcome;
  /** Every game of the series, by id. */
  ids: readonly string[];
};

/** The series a match belongs to (its first game's id), or null for a single game. */
export function seriesRootOf(match: { id: string; seriesGame?: number | null; seriesId?: string | null }): string | null {
  if (match.seriesGame === null || match.seriesGame === undefined) return null;
  if (match.seriesGame === 1) return match.seriesId ? null : match.id;
  return match.seriesId ?? null;
}

const endedWithoutResult = (row: Pick<SeriesGameRow, "status" | "endReason">) =>
  row.status === "DECLINED" ||
  row.status === "CANCELLED" ||
  row.status === "EXPIRED" ||
  (row.status === "FINISHED" && (row.endReason === "ABANDONED" || row.endReason === "ENDED" || row.endReason === null));

/**
 * Where a series stands at `now`, from its games (the first game and every game whose seriesId is its id, in any
 * order; other rows are ignored). Null when the first game isn't among them. Games are read in number order, and
 * nothing after the game that decided the series counts.
 */
export function seriesState(rows: readonly SeriesGameRow[], now: Date): SeriesState | null {
  const root = rows.find((r) => r.seriesGame === 1 && !r.seriesId);
  if (!root) return null;
  const games = rows
    .filter((r) => r.id === root.id || (r.seriesId === root.id && r.seriesGame !== null && r.seriesGame >= 2 && r.seriesGame <= SERIES_MAX_GAMES))
    .sort((a, b) => a.seriesGame! - b.seriesGame!);
  const taken: Record<string, number> = { [root.inviterId]: 0, [root.inviteeId]: 0 };
  let outcome: SeriesOutcome = null;
  let last = root;
  for (const game of games) {
    last = game;
    if (game.status !== "FINISHED" && !endedWithoutResult(game)) break;
    if (endedWithoutResult(game)) {
      outcome = "ended";
      break;
    }
    if (game.winnerId && game.winnerId in taken) {
      taken[game.winnerId] += 1;
      if (taken[game.winnerId] >= SERIES_WINS_NEEDED) {
        outcome = { takenBy: game.winnerId };
        break;
      }
    }
    if (game.seriesGame! >= SERIES_MAX_GAMES) {
      outcome = "level";
      break;
    }
  }
  // Nobody started the next game in time after the last one finished: the series ends early, its tally kept.
  if (outcome === null && last.status === "FINISHED" && last.finishedAt && now.getTime() - last.finishedAt.getTime() >= MATCH_IDLE_TTL_MS) {
    outcome = "ended";
  }
  return {
    rootId: root.id,
    games: last.seriesGame!,
    lastId: last.id,
    taken,
    over: outcome !== null,
    outcome,
    ids: games.map((g) => g.id),
  };
}

/** Who moves first in the next game of a series: whoever did not move first in the last one. */
export function seriesNextFirstMover(last: Pick<MatchRow, "inviterId" | "inviteeId" | "firstMoverId">): string {
  return opponentOf(last, firstMoverOf(last));
}

/**
 * The number of the next game "Next game" on `previous` would start, or null when it can't: the series is over, or
 * `previous` isn't its latest game, or it didn't finish with a real result.
 */
export function nextSeriesGame(
  state: SeriesState,
  previous: Pick<MatchRow, "id" | "status" | "endReason"> & { seriesGame?: number | null },
): number | null {
  if (state.over || previous.id !== state.lastId || !playAgainAllowed(previous) || !previous.seriesGame) return null;
  const next = previous.seriesGame + 1;
  return next <= SERIES_MAX_GAMES ? next : null;
}
