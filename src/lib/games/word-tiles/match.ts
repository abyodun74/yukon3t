// Word Tiles as a shared match (Games hub Phase 6), pure and client-safe: the adapter the referee (matches.ts
// MATCH_RULES, called from the server only) plays a stored game through, and the view each player gets. The server is
// the referee: GameMatch.moves holds every turn in full (an exchange WITH its tiles), GameMatch.secretSeed the secret
// the bag order and every re-mix come from (match-random.ts, server-only), and both are read only on the server.
// What a player's browser gets (wordTilesMatchView): the board's public turns (placements, passes, and an exchange as
// its count only: rules.ts publicMoveList), THEIR OWN rack, how many tiles are left in the bag and on the other rack,
// the totals of this game, and, once the game is over, both final racks (the end-of-game adjustment is worked out from
// them, so they are no secret then). Never the other rack while the game goes on, never the bag's order, never the
// secret. The invited person (match player 1) moves first, so match player 1 = Word Tiles player 0. Tests:
// matches.test.ts ("word tiles"), actions/game-matches.test.ts ("word tiles matches").

import {
  WORD_TILES_EN,
  WT_MAX_TURNS,
  formatMove,
  parseMove,
  parseMoveList,
  playWordTilesMove,
  publicMoveList,
  replayWordTiles,
  type MoveError,
  type Placement,
  type WordChecker,
  type WordTilesRandom,
  type WordTilesState,
} from "@/lib/games/word-tiles/rules";

/** What the server hands the referee: the dictionary and the match's own secret generator family. */
export type WordTilesMatchServices = { dict: WordChecker; random: WordTilesRandom };

/** Most turns a stored match game may hold (rules.ts WT_MAX_TURNS ends the game first). */
export const WORD_TILES_MATCH_MAX_TURNS = WT_MAX_TURNS;

/**
 * A short replay cache: one action reads the same stored game more than once (the state, the move, the view). The
 * replay is a pure function of (secret, moves) and skips the dictionary (every stored move was checked when played).
 * Keys include the secret, so nothing leaks between matches; it lives only in the server's memory.
 */
const cache = new Map<string, WordTilesState | null>();
const CACHE_SIZE = 32;

export function replayWordTilesMatch(moves: string, services: WordTilesMatchServices, cacheKey: string): WordTilesState | null {
  const key = `${cacheKey}|${moves}`;
  if (cache.has(key)) {
    const hit = cache.get(key)!;
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const list = parseMoveList(moves);
  const state = list && list.length <= WORD_TILES_MATCH_MAX_TURNS ? replayWordTiles(WORD_TILES_EN, list, null, services.random) : null;
  cache.set(key, state);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
  return state;
}

export type WordTilesMatchPlay =
  | { ok: true; moves: string; state: WordTilesState }
  | { ok: false; reason: MoveError | "bad_token"; words?: string[] };

/** The stored list after one more turn (a token from the board), checked with the dictionary; or why it isn't legal. */
export function playWordTilesMatch(
  moves: string,
  token: string,
  services: WordTilesMatchServices,
  cacheKey: string,
): WordTilesMatchPlay {
  const move = parseMove(token);
  if (!move) return { ok: false, reason: "bad_token" };
  const before = replayWordTilesMatch(moves, services, cacheKey);
  if (!before) return { ok: false, reason: "game_over" };
  const out = playWordTilesMove(WORD_TILES_EN, before, move, services.dict, services.random);
  if (!out.ok) return { ok: false, reason: out.error, ...(out.badWords ? { words: out.badWords } : {}) };
  const next = moves === "" ? formatMove(move) : `${moves} ${formatMove(move)}`;
  cache.set(`${cacheKey}|${next}`, out.state);
  return { ok: true, moves: next, state: out.state };
}

/** One turn as both players may see it. */
export type WordTilesPublicTurn =
  | { by: "you" | "them"; kind: "place"; tiles: Placement[]; words: string[]; points: number; fullRack: boolean }
  | { by: "you" | "them"; kind: "exchange"; count: number }
  | { by: "you" | "them"; kind: "pass" };

/** A Word Tiles match as one player's browser gets it (see the header). */
export type WordTilesMatchView = {
  /** The board's turns as both players see them (an exchange as its count only). */
  publicMoves: string;
  turns: WordTilesPublicTurn[];
  /** This player's own rack, nobody else's. */
  rack: string;
  bagCount: number;
  theirTileCount: number;
  /** This game's totals (they exist only inside this one game). */
  totals: { you: number; them: number };
  /** Once the game is over: how it ended, the end-of-game adjustments and the racks left. */
  final: null | {
    end: "out" | "stalled";
    adjust: { you: number; them: number };
    yourRack: string;
    theirRack: string;
  };
};

export function wordTilesMatchView(state: WordTilesState, moves: string, wtPlayer: 0 | 1): WordTilesMatchView {
  const them = wtPlayer === 0 ? 1 : 0;
  const by = (p: number): "you" | "them" => (p === wtPlayer ? "you" : "them");
  return {
    publicMoves: publicMoveList(moves),
    turns: state.log.map((t): WordTilesPublicTurn => {
      if (t.kind === "place") {
        return { by: by(t.player), kind: "place", tiles: t.tiles, words: t.words.map((w) => w.word), points: t.score, fullRack: t.fullRack };
      }
      if (t.kind === "exchange") return { by: by(t.player), kind: "exchange", count: t.count };
      return { by: by(t.player), kind: "pass" };
    }),
    rack: state.racks[wtPlayer],
    bagCount: state.bag.length,
    theirTileCount: state.racks[them].length,
    totals: { you: state.scores[wtPlayer], them: state.scores[them] },
    final:
      state.over && state.end && state.endAdjust
        ? {
            end: state.end,
            adjust: { you: state.endAdjust[wtPlayer], them: state.endAdjust[them] },
            yourRack: state.racks[wtPlayer],
            theirRack: state.racks[them],
          }
        : null,
  };
}
