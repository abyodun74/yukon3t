// Word Tiles group games (3-4 players in one Circle or Collab), pure and client-safe: the lobby rules, the referee's
// replay of a stored game, and the view one player's browser gets. The server half is src/lib/games/group-matches-data.ts
// and the actions src/app/actions/game-group-matches.ts; the game rules are group.ts. Two-player matches (matches.ts,
// word-tiles/match.ts) are untouched by all of this. Tests: group-match.test.ts, actions/game-group-matches.test.ts.
//
// Lobby (GameMatch.status INVITED, isGroup true): the host invites 2 or 3 other members of the same space; each
// invitee is a GameMatchPlayer row (INVITED -> ACCEPTED / DECLINED / EXPIRED); the host's own row is ACCEPTED from the
// start. Rule (lobbyOutcome): the game starts as soon as nobody is still waiting to answer and at least
// GROUP_MIN_PLAYERS (3, the host included) have accepted; the host may also start it earlier with at least 3 accepted
// (the invitees who haven't answered are then dropped as EXPIRED). It never falls back to a two-player game: once fewer
// than 3 can still be in (accepted + not yet answered), or the 24-hour invite window runs out with fewer than 3 in, it
// ends without starting (status EXPIRED: "not enough players"). The host may cancel it (CANCELLED) while it is a lobby.
// Turn order (groupSeatOrder): fixed when the game starts by a seeded shuffle of the accepted players (ids sorted
// first) with the match's own server-only secret (label "seats"), so nobody, the host included, picks who goes first.
// Seats are 0..N-1 in that order; GameMatch.groupSeats = N.
//
// What a player's browser gets (groupGameView): the public list (every exchange as its count only, leaves as "L<seat>"),
// the turns, THEIR OWN rack (empty once they have left), the bag count, every seat's tile COUNT and points of this game,
// whose turn it is, and only once the game is over the racks every seat had left. Never another rack while it goes on,
// never the bag's order, never the secret.

import { MATCH_IDLE_TTL_MS } from "@/lib/games/matches";
import {
  WT_GROUP_MAX_SEATS,
  WT_LEAVE_TOKEN,
  formatGroupMove,
  parseGroupMove,
  parseGroupMoveList,
  playGroupMove,
  replayGroupGame,
  type GroupError,
  type GroupState,
} from "@/lib/games/word-tiles/group";
import { WORD_TILES_EN, WT_MAX_TURNS, type Placement, type WordChecker, type WordTilesRandom } from "@/lib/games/word-tiles/rules";

/** Players in a group game, the host included. */
export const GROUP_MIN_PLAYERS = 3;
export const GROUP_MAX_PLAYERS = WT_GROUP_MAX_SEATS;
/** People the host invites (2 or 3). */
export const GROUP_MIN_INVITEES = GROUP_MIN_PLAYERS - 1;
export const GROUP_MAX_INVITEES = GROUP_MAX_PLAYERS - 1;
/** Most open group games (lobbies and games in progress) one person may host at once, across all their spaces. */
export const GROUP_MAX_OPEN_PER_HOST = 5;
/**
 * Most tokens a stored group game may hold: every turn (WT_MAX_TURNS ends the game first) plus one leave per seat.
 */
export const GROUP_MAX_MOVES = WT_MAX_TURNS + WT_GROUP_MAX_SEATS;

export type GroupPlayerStatus = "INVITED" | "ACCEPTED" | "DECLINED" | "EXPIRED" | "OUT";

/**
 * The one-open-group-game key, stored in GameMatch.openPairKey (unique) while the game is a lobby or in progress: one
 * open group game per host per space. It can never equal a two-player key ("<game>:<id>:<id>").
 */
export function groupOpenKey(hostId: string, space: { kind: "CIRCLE" | "COLLAB"; id: string }): string {
  return `wordTilesGroup:${hostId}:${space.kind}:${space.id}`;
}

/** What a lobby should do now (see the header). `lapsed`: the 24-hour invite window has run out. */
export function lobbyOutcome(players: readonly { status: GroupPlayerStatus }[], lapsed: boolean): "wait" | "start" | "not_enough" {
  const accepted = players.filter((p) => p.status === "ACCEPTED").length;
  const waiting = lapsed ? 0 : players.filter((p) => p.status === "INVITED").length;
  if (accepted + waiting < GROUP_MIN_PLAYERS) return "not_enough";
  if (waiting === 0) return "start";
  return "wait";
}

/** Whether the host may start now: at least GROUP_MIN_PLAYERS accepted (the host included). */
export function hostMayStart(players: readonly { status: GroupPlayerStatus }[]): boolean {
  return players.filter((p) => p.status === "ACCEPTED").length >= GROUP_MIN_PLAYERS;
}

/** Turn order: the accepted players' ids sorted, then shuffled with random("seats") from the match's secret. */
export function groupSeatOrder(acceptedIds: readonly string[], random: WordTilesRandom): string[] {
  const order = [...acceptedIds].sort();
  const next = random("seats");
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/** Whether the player on turn has made no move for MATCH_IDLE_TTL_MS (7 days): they are then removed like a resignation. */
export function groupAbandonDue(match: { lastMoveAt: Date | null; respondedAt: Date | null; createdAt: Date }, now: Date): boolean {
  const since = (match.lastMoveAt ?? match.respondedAt ?? match.createdAt).getTime();
  return now.getTime() - since >= MATCH_IDLE_TTL_MS;
}

// ---------- The referee's replay (server) ----------

export type GroupServices = { dict: WordChecker; random: WordTilesRandom };

/** A short replay cache keyed by match id + moves (pure function of secret, seats and moves; server memory only). */
const cache = new Map<string, GroupState | null>();
const CACHE_SIZE = 32;

export function replayGroupMatch(moves: string, seats: number, services: GroupServices, cacheKey: string): GroupState | null {
  const key = `${cacheKey}|${seats}|${moves}`;
  if (cache.has(key)) {
    const hit = cache.get(key)!;
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const list = parseGroupMoveList(moves);
  const state =
    list && list.length <= GROUP_MAX_MOVES && seats >= 2 && seats <= WT_GROUP_MAX_SEATS
      ? replayGroupGame(WORD_TILES_EN, seats, list, null, services.random)
      : null;
  cache.set(key, state);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
  return state;
}

export type GroupPlay = { ok: true; moves: string; state: GroupState } | { ok: false; reason: GroupError | "bad_token"; words?: string[] };

/** The stored list after one more token (checked with the dictionary for a placement), or why it can't be played. */
export function playGroupMatch(moves: string, seats: number, token: string, services: GroupServices, cacheKey: string): GroupPlay {
  const move = parseGroupMove(token);
  if (!move) return { ok: false, reason: "bad_token" };
  const before = replayGroupMatch(moves, seats, services, cacheKey);
  if (!before) return { ok: false, reason: "game_over" };
  const out = playGroupMove(WORD_TILES_EN, before, move, services.dict, services.random);
  if (!out.ok) return { ok: false, reason: out.error, ...(out.badWords ? { words: out.badWords } : {}) };
  const next = moves === "" ? formatGroupMove(move) : `${moves} ${formatGroupMove(move)}`;
  cache.set(`${cacheKey}|${seats}|${next}`, out.state);
  return { ok: true, moves: next, state: out.state };
}

/** What everyone may see of a stored group list: an exchange shows only how many tiles ("X3"). */
export function publicGroupMoveList(text: string): string {
  return text === "" ? "" : text.split(" ").map((t) => (t.startsWith("X") ? `X${t.length - 1}` : t)).join(" ");
}

// ---------- What a browser gets ----------

export type GroupPublicTurn =
  | { seat: number; kind: "place"; tiles: Placement[]; words: string[]; points: number; fullRack: boolean }
  | { seat: number; kind: "exchange"; count: number }
  | { seat: number; kind: "pass" }
  | { seat: number; kind: "leave" };

export type GroupGameView = {
  /** The public list (exchanges as counts). */
  publicMoves: string;
  turns: GroupPublicTurn[];
  /** This player's own rack ("" once they have left, or for a viewer without a seat). */
  rack: string;
  bagCount: number;
  /** Per seat: tiles held (a count, never the letters), points of this game, and whether that seat has left. */
  tileCounts: number[];
  totals: number[];
  out: boolean[];
  /** The seat to move while the game goes on, else null. */
  toMove: number | null;
  final: null | {
    end: "out" | "stalled" | "last";
    adjust: number[];
    /** The racks every seat had left at the end (they decide the tally, so they are no secret then). */
    racks: string[];
    winners: number[];
  };
};

export function groupGameView(state: GroupState, moves: string, seat: number | null): GroupGameView {
  return {
    publicMoves: publicGroupMoveList(moves),
    turns: state.log.map((t): GroupPublicTurn => {
      if (t.kind === "place") {
        return { seat: t.seat, kind: "place", tiles: t.tiles, words: t.words.map((w) => w.word), points: t.score, fullRack: t.fullRack };
      }
      if (t.kind === "exchange") return { seat: t.seat, kind: "exchange", count: t.count };
      return { seat: t.seat, kind: t.kind };
    }),
    rack: seat === null ? "" : state.racks[seat],
    bagCount: state.bag.length,
    tileCounts: state.racks.map((r) => r.length),
    totals: state.scores.slice(),
    out: state.out.slice(),
    toMove: state.over ? null : state.toMove,
    final:
      state.over && state.end && state.endAdjust
        ? { end: state.end, adjust: state.endAdjust.slice(), racks: state.racks.slice(), winners: state.winners.slice() }
        : null,
  };
}

export type GroupPersonView = {
  id: string;
  name: string | null;
  username: string | null;
  status: GroupPlayerStatus;
  /** Turn order position (0 first) once the game has started; null in the lobby or for someone who never played. */
  seat: number | null;
  host: boolean;
  you: boolean;
};

export type GroupMatchStatus = "INVITED" | "ACTIVE" | "FINISHED" | "DECLINED" | "CANCELLED" | "EXPIRED";

/** A group game as one of its people sees it. */
export type GroupMatchView = {
  id: string;
  game: "wordTiles";
  space: { kind: "CIRCLE" | "COLLAB"; id: string; name: string };
  status: GroupMatchStatus;
  youAreHost: boolean;
  yourStatus: GroupPlayerStatus;
  yourSeat: number | null;
  /** Host first, then the invitees while a lobby; in turn order once started (then those who never played). */
  players: GroupPersonView[];
  moveCount: number;
  /** "you" / "them" while it goes on and you are still in it; null otherwise. */
  turn: "you" | "them" | null;
  canStart: boolean;
  inviteExpiresAt: string;
  updatedAt: string;
  /** Null while it is a lobby (or a lobby that never started). */
  wordTiles: GroupGameView | null;
  /** How it ended: FINAL_TALLY (most points; `winners` may hold several seats: joint winners), RESIGNED (everyone else
   * left, the one left took it), ENDED (couldn't go on: a block between two players). */
  result: null | { endReason: "FINAL_TALLY" | "RESIGNED" | "ENDED" | "ABANDONED" | "DRAW"; winners: number[] };
};

/** Whether a token is a leave (never accepted from a browser: leaving is its own action). */
export function isLeaveToken(token: string): boolean {
  return WT_LEAVE_TOKEN.test(token);
}
