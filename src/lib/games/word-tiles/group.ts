// Word Tiles for 3 or 4 players (Games hub Phase 6 follow-up: group games in a Circle or Collab), pure and client-safe.
// The two-player game (rules.ts: solo, and every two-player match, old rows included) is NOT changed and does not run
// through this file; this file reuses its pieces (the board check, scoring, tokens, the tile set and the layout) and adds
// what a game of N seats needs. Tests: group.test.ts (N = 2, 3, 4: rotation, passes, end conditions, tally, a player
// leaving mid-game, the last player left, ties, bag determinism, and a fuzz whose replay equals the live game).
//
// Seats are 0..N-1 in turn order (fixed when the game starts: the server shuffles the accepted players with the match's
// own secret, group-matches-data.ts). Seat 0 moves first; turns go 1, 2, ... and skip seats that have left.
// Dealing: the bag is shuffled by random("bag") exactly as in rules.ts, then seven tiles go to seat 0, seven to seat 1,
// and so on (so with N = 2 the deal is the two-player game's deal).
// A turn is a placement, an exchange or a pass, with the two-player rules (rules.ts header). What is different:
// - LEAVE ("L<seat>", any seat still in, at any time, not only on its turn): that seat's rack goes back into the bag,
//   which is re-mixed by random("leave:<seat>") (a seat leaves at most once, so the label is unique); the seat is out for
//   the rest of the game (it keeps the points it had, but can't take the game); the count of turns without a tile starts
//   again from zero; if it was that seat's turn, the turn passes on. A resignation, the seven-day abandon rule (the
//   player on turn made no move for 7 days), an account deleted mid-game and a player removed because they can no
//   longer play (left the space, account no longer active) are all a LEAVE of that seat.
// - The game ends when the bag is empty and a seat plays its last tile ("out": that seat gets the sum of the tiles left
//   on every other rack still in the game, each of those seats loses its own), or after 2 x (seats still in) turns in a
//   row with no tile placed ("stalled": each seat still in loses its own rack's value), or when only one seat is left
//   ("last": that seat takes the game, no adjustment), or (a safety cap) after WT_MAX_TURNS turns.
// - Result: the highest total among the seats still in takes the game; equal highest totals are JOINT winners (all of
//   them). Points belong to this one game only (owner rule: winner per game only).

import { BLANK, RACK_SIZE, rackValue } from "@/lib/games/word-tiles/language";
import {
  WT_MAX_TURNS,
  checkPlacementOn,
  formatMove,
  parseMove,
  rackTileOf,
  shuffleTiles,
  sortPlacements,
  takeFromRack,
  type Board,
  type FormedWord,
  type MoveError,
  type Placement,
  type WordChecker,
  type WordTilesGame,
  type WordTilesMove,
  type WordTilesRandom,
} from "@/lib/games/word-tiles/rules";

/** Most seats a group game may have (the smallest group game is WT_GROUP_MIN_SEATS). */
export const WT_GROUP_MAX_SEATS = 4;
export const WT_GROUP_MIN_SEATS = 3;

/** Turns in a row with no tile placed that end the game: twice the number of seats still in. */
export function groupScorelessLimit(seatsIn: number): number {
  return 2 * seatsIn;
}

export type GroupMove = WordTilesMove | { kind: "leave"; seat: number };

export type GroupTurnRecord =
  | { seat: number; kind: "place"; tiles: Placement[]; words: FormedWord[]; score: number; fullRack: boolean }
  | { seat: number; kind: "exchange"; count: number; tiles: string }
  | { seat: number; kind: "pass" }
  | { seat: number; kind: "leave" };

export type GroupState = {
  seats: number;
  board: Board;
  racks: string[];
  bag: string;
  scores: number[];
  /** Seats that have left (resigned, abandoned, removed). */
  out: boolean[];
  toMove: number;
  /** Turns played (placements, exchanges and passes; a leave is not a turn). */
  turn: number;
  scoreless: number;
  over: boolean;
  end: "out" | "stalled" | "last" | null;
  /** The seats that took the game (more than one = joint winners); empty while it goes on. */
  winners: number[];
  /** End-of-game rack adjustments per seat (0 for seats already out). */
  endAdjust: number[] | null;
  log: GroupTurnRecord[];
};

export type GroupError = MoveError | "bad_seat" | "seat_out";

export type GroupPlayResult = { ok: true; state: GroupState } | { ok: false; error: GroupError; badWords?: string[] };

export function seatsIn(state: Pick<GroupState, "out">): number[] {
  const out: number[] = [];
  state.out.forEach((o, i) => {
    if (!o) out.push(i);
  });
  return out;
}

/** A new game of `seats` seats (2-4; group matches use 3-4): the bag shuffled by random("bag"), seven tiles a seat. */
export function newGroupGame(game: WordTilesGame, seats: number, random: WordTilesRandom): GroupState {
  if (!Number.isInteger(seats) || seats < 2 || seats > WT_GROUP_MAX_SEATS) throw new Error("bad seat count");
  let all = "";
  for (let i = 0; i < game.tiles.alphabet.length; i++) all += game.tiles.alphabet[i].repeat(game.tiles.counts[i]);
  all += BLANK.repeat(game.tiles.blanks);
  const bag = shuffleTiles(all, random("bag"));
  const racks: string[] = [];
  for (let s = 0; s < seats; s++) racks.push(bag.slice(s * RACK_SIZE, (s + 1) * RACK_SIZE));
  return {
    seats,
    board: new Array(game.layout.size * game.layout.size).fill(null),
    racks,
    bag: bag.slice(seats * RACK_SIZE),
    scores: new Array(seats).fill(0),
    out: new Array(seats).fill(false),
    toMove: 0,
    turn: 0,
    scoreless: 0,
    over: false,
    end: null,
    winners: [],
    endAdjust: null,
    log: [],
  };
}

/** The next seat still in after `seat`, in turn order (wrapping). */
export function nextSeatIn(state: Pick<GroupState, "out" | "seats">, seat: number): number {
  for (let k = 1; k <= state.seats; k++) {
    const s = (seat + k) % state.seats;
    if (!state.out[s]) return s;
  }
  return seat;
}

function topSeats(scores: readonly number[], candidates: readonly number[]): number[] {
  let best = -Infinity;
  for (const s of candidates) best = Math.max(best, scores[s]);
  return candidates.filter((s) => scores[s] === best);
}

function finish(game: WordTilesGame, s: GroupState, end: "out" | "stalled", outSeat: number | null): GroupState {
  const live = seatsIn(s);
  const left = s.racks.map((r, i) => (s.out[i] ? 0 : rackValue(game.tiles, r)));
  const adjust = new Array(s.seats).fill(0);
  if (end === "out" && outSeat !== null) {
    for (const i of live) {
      if (i === outSeat) continue;
      adjust[i] = -left[i];
      adjust[outSeat] += left[i];
    }
  } else {
    for (const i of live) adjust[i] = -left[i];
  }
  const scores = s.scores.map((v, i) => v + adjust[i]);
  return { ...s, scores, over: true, end, winners: topSeats(scores, live), endAdjust: adjust };
}

function afterTurn(game: WordTilesGame, s: GroupState, placed: boolean): GroupState {
  const next: GroupState = { ...s, turn: s.turn + 1, scoreless: placed ? 0 : s.scoreless + 1, toMove: nextSeatIn(s, s.toMove) };
  if (next.scoreless >= groupScorelessLimit(seatsIn(next).length) || next.turn >= WT_MAX_TURNS) return finish(game, next, "stalled", null);
  return next;
}

/** A seat leaves (see the header): any seat still in, at any time. Pure. */
export function leaveGroupSeat(state: GroupState, seat: number, random: WordTilesRandom): GroupPlayResult {
  if (state.over) return { ok: false, error: "game_over" };
  if (!Number.isInteger(seat) || seat < 0 || seat >= state.seats) return { ok: false, error: "bad_seat" };
  if (state.out[seat]) return { ok: false, error: "seat_out" };
  const out = state.out.slice();
  out[seat] = true;
  const racks = state.racks.slice();
  const bag = shuffleTiles(state.bag + racks[seat], random(`leave:${seat}`));
  racks[seat] = "";
  const log: GroupTurnRecord[] = [...state.log, { seat, kind: "leave" }];
  let next: GroupState = { ...state, out, racks, bag, scoreless: 0, log };
  const live = seatsIn(next);
  if (live.length <= 1) {
    next = { ...next, over: true, end: "last", winners: live, endAdjust: new Array(state.seats).fill(0) };
    return { ok: true, state: next };
  }
  if (state.toMove === seat) next = { ...next, toMove: nextSeatIn(next, seat) };
  return { ok: true, state: next };
}

/** Plays one turn for the seat to move (or a leave for any seat). Pure: `state` is never changed. */
export function playGroupMove(
  game: WordTilesGame,
  state: GroupState,
  move: GroupMove,
  dict: WordChecker,
  random: WordTilesRandom,
): GroupPlayResult {
  if (state.over) return { ok: false, error: "game_over" };
  if (move.kind === "leave") return leaveGroupSeat(state, move.seat, random);
  const me = state.toMove;
  if (move.kind === "pass") {
    return { ok: true, state: afterTurn(game, { ...state, log: [...state.log, { seat: me, kind: "pass" }] }, false) };
  }
  if (move.kind === "exchange") {
    if (move.tiles.length < 1 || move.tiles.length > RACK_SIZE) return { ok: false, error: "bad_exchange" };
    if (state.bag.length < RACK_SIZE) return { ok: false, error: "bag_too_small" };
    const kept = takeFromRack(state.racks[me], move.tiles);
    if (kept === null) return { ok: false, error: "bad_exchange" };
    const drawn = state.bag.slice(0, move.tiles.length);
    const bag = shuffleTiles(state.bag.slice(move.tiles.length) + move.tiles, random(`exchange:${state.turn}`));
    const racks = state.racks.slice();
    racks[me] = kept + drawn;
    const log: GroupTurnRecord[] = [...state.log, { seat: me, kind: "exchange", count: move.tiles.length, tiles: move.tiles }];
    return { ok: true, state: afterTurn(game, { ...state, racks, bag, log }, false) };
  }
  const tiles = sortPlacements(move.tiles);
  const check = checkPlacementOn(game, state.board, state.racks[me], tiles, dict);
  if (!check.ok) return { ok: false, error: check.error, ...(check.badWords ? { badWords: check.badWords } : {}) };
  const n = game.layout.size;
  const board = state.board.slice();
  for (const p of tiles) board[p.row * n + p.col] = { letter: p.letter, blank: p.blank };
  const kept = takeFromRack(state.racks[me], tiles.map(rackTileOf))!;
  const draw = Math.min(tiles.length, state.bag.length);
  const racks = state.racks.slice();
  racks[me] = kept + state.bag.slice(0, draw);
  const scores = state.scores.slice();
  scores[me] += check.score;
  const log: GroupTurnRecord[] = [
    ...state.log,
    { seat: me, kind: "place", tiles, words: check.words, score: check.score, fullRack: check.fullRack },
  ];
  const next: GroupState = { ...state, board, racks, bag: state.bag.slice(draw), scores, log };
  if (next.bag.length === 0 && racks[me].length === 0) {
    return { ok: true, state: finish(game, { ...next, turn: next.turn + 1, scoreless: 0, toMove: nextSeatIn(next, me) }, "out", me) };
  }
  return { ok: true, state: afterTurn(game, next, true) };
}

// ---------- Tokens ----------

/** A leave token: "L" + the seat (0-3). */
export const WT_LEAVE_TOKEN = /^L[0-3]$/;

export function formatGroupMove(move: GroupMove): string {
  return move.kind === "leave" ? `L${move.seat}` : formatMove(move);
}

export function parseGroupMove(token: string): GroupMove | null {
  if (WT_LEAVE_TOKEN.test(token)) return { kind: "leave", seat: Number(token[1]) };
  return parseMove(token);
}

export function parseGroupMoveList(text: string): GroupMove[] | null {
  if (text === "") return [];
  const out: GroupMove[] = [];
  for (const token of text.split(" ")) {
    const move = parseGroupMove(token);
    if (!move) return null;
    out.push(move);
  }
  return out;
}

/** Replays a stored list from a new game of `seats` seats; null at the first move that isn't legal. */
export function replayGroupGame(
  game: WordTilesGame,
  seats: number,
  moves: readonly GroupMove[],
  dict: WordChecker,
  random: WordTilesRandom,
): GroupState | null {
  let state = newGroupGame(game, seats, random);
  for (const move of moves) {
    const out = playGroupMove(game, state, move, dict, random);
    if (!out.ok) return null;
    state = out.state;
  }
  return state;
}

/** The board after the placements of a public group list (leaves, swaps and passes place nothing); null if one doesn't fit. */
export function boardFromGroupPublicMoves(game: WordTilesGame, text: string): Board | null {
  const n = game.layout.size;
  const board: Board = new Array(n * n).fill(null);
  if (text === "") return board;
  for (const token of text.split(" ")) {
    if (token === "-" || /^X\d$/.test(token) || WT_LEAVE_TOKEN.test(token)) continue;
    const move = parseMove(token);
    if (!move || move.kind !== "place") return null;
    for (const p of move.tiles) {
      const i = p.row * n + p.col;
      if (board[i]) return null;
      board[i] = { letter: p.letter, blank: p.blank };
    }
  }
  return board;
}
