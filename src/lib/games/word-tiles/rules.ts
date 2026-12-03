// Word Tiles rules (Games hub Phase 6), pure and client-safe: an original word-tile game on a 15 x 15 board (layout.ts)
// for two players with racks of seven tiles from a bag of 100 (language.ts). The same functions run on the board (live
// preview and hints), in the solo replay on the server (solo.ts) and as the referee of a shared match (matches.ts), so
// the browser and the server always agree. Tests: rules.test.ts.
//
// A turn is one of:
// - PLACE 1-7 tiles from the rack in one row or one column, with no gaps (squares between them may already hold tiles),
//   touching a tile already on the board (the first move instead covers the start square and uses at least two tiles).
//   Every word of two or more letters the move forms (the word along the line, and each crossing word through a new
//   tile) must be in the dictionary; otherwise the move is refused with the words that aren't, and the player keeps
//   their turn (no penalty, no challenges). A blank is played as a letter the player chooses and is worth 0.
//   Points for a word: the sum of its letters' values, a letter premium (2L, 3L) multiplying only a NEW tile on it, then
//   every word premium (2W, 3W) under a NEW tile multiplying the word; a premium square already covered counts for
//   nothing more. All the words formed are added up, plus the full-rack bonus when all seven tiles were played. The
//   player then draws back up to seven while the bag lasts.
// - EXCHANGE 1-7 tiles, only while the bag holds at least seven: new tiles are drawn first, then the returned ones are
//   mixed back into the bag. No points.
// - PASS. No points.
// The game ends when the bag is empty and a player has played their last tile (they add the value of the other rack to
// their total and the other player loses it), or after WT_MAX_SCORELESS_TURNS turns in a row with no tile placed (each
// player loses the value of their own rack), or (a safety cap a real game never reaches) after WT_MAX_TURNS turns.
// The higher total takes THIS game; equal totals are a draw. Points exist only inside one game, as the means of
// deciding it (owner rule: winner per game only; nothing is kept, totalled or compared across games).
//
// Randomness: the bag's order and every exchange's re-mix come from `random(label)` (a fresh generator per label:
// "bag", "exchange:<turn>"). Solo games use the deal's seed (solo.ts: the browser knows it, like every solo game); a
// shared match uses a server-only secret (match-random.ts), so the bag order and the other player's rack never leave
// the server.
//
// Move tokens (what is sent and stored): "P" + per tile three characters, row and column in base 15 ("0".."e") and the
// letter (upper case, or lower case for a blank played as that letter), tiles in board order (e.g. "P77C78A79t": C on
// the start square, then A, then a blank played as T); "X" + the tiles exchanged (letters, "?" for a blank); "-" a
// pass. In what the other player of a match sees, an exchange is only its count ("X3": publicToken).

import { BLANK, ENGLISH_TILES, RACK_SIZE, rackValue, tileValue, type TileSet } from "@/lib/games/word-tiles/language";
import { WORD_TILES_LAYOUT, letterMultiplier, wordMultiplier, type Layout } from "@/lib/games/word-tiles/layout";
import { hashString, seededRandom } from "@/lib/games/seeded";

/** Consecutive turns without a tile placed (passes and exchanges) that end the game. */
export const WT_MAX_SCORELESS_TURNS = 6;
/** Safety cap on turns in one game (a real game ends long before: each placing turn uses a tile). */
export const WT_MAX_TURNS = 400;
/** Most player turns one solo game may take (solo.ts; here so validations.ts needn't import the computer). */
export const WT_SOLO_MAX_PLAYER_TURNS = 80;

export type Player = 0 | 1;
export type BoardTile = { letter: string; blank: boolean };
export type Board = (BoardTile | null)[];
export type Placement = { row: number; col: number; letter: string; blank: boolean };

export type WordTilesMove = { kind: "place"; tiles: Placement[] } | { kind: "exchange"; tiles: string } | { kind: "pass" };

/** A generator of numbers in [0, 1) for each label (see the header). */
export type WordTilesRandom = (label: string) => () => number;

/** Looks words up; null = trust the moves (a stored match game, already checked when each move was played). */
export type WordChecker = { has(word: string): boolean } | null;

export type FormedWord = { word: string; score: number; start: number; horizontal: boolean };

export type TurnRecord =
  | { player: Player; kind: "place"; tiles: Placement[]; words: FormedWord[]; score: number; fullRack: boolean }
  | { player: Player; kind: "exchange"; count: number; tiles: string; score: 0 }
  | { player: Player; kind: "pass"; score: 0 };

export type WordTilesState = {
  board: Board;
  racks: [string, string];
  bag: string;
  scores: [number, number];
  toMove: Player;
  /** Turns played so far. */
  turn: number;
  /** Turns in a row with no tile placed. */
  scoreless: number;
  over: boolean;
  /** How it ended: "out" (bag empty and a rack played out), "stalled" (scoreless turns or the turn cap). */
  end: "out" | "stalled" | null;
  winner: Player | null;
  /** End-of-game rack adjustments added to each total (negative for tiles left over). */
  endAdjust: [number, number] | null;
  log: TurnRecord[];
};

export type WordTilesGame = { tiles: TileSet; layout: Layout };

/** The English game: the tile set and the board every Word Tiles game uses today. */
export const WORD_TILES_EN: WordTilesGame = { tiles: ENGLISH_TILES, layout: WORD_TILES_LAYOUT };

export type PlaceError =
  | "game_over"
  | "no_tiles"
  | "too_many"
  | "off_board"
  | "occupied"
  | "duplicate"
  | "bad_letter"
  | "not_in_rack"
  | "not_in_line"
  | "gap"
  | "first_on_start"
  | "first_too_short"
  | "not_connected"
  | "no_word"
  | "not_words";

export type MoveError = PlaceError | "bag_too_small" | "bad_exchange";

export type PlaceCheck =
  | { ok: true; words: FormedWord[]; score: number; fullRack: boolean }
  | { ok: false; error: PlaceError; badWords?: string[] };

// ---------- Setting up ----------

/** Fisher-Yates with `next` (deterministic for a deterministic generator). */
export function shuffleTiles(tiles: string, next: () => number): string {
  const a = [...tiles];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.join("");
}

/** A new game: the bag shuffled by random("bag"), seven tiles to the first player, then seven to the second. */
export function newWordTilesGame(game: WordTilesGame, random: WordTilesRandom): WordTilesState {
  let all = "";
  for (let i = 0; i < game.tiles.alphabet.length; i++) all += game.tiles.alphabet[i].repeat(game.tiles.counts[i]);
  all += BLANK.repeat(game.tiles.blanks);
  const bag = shuffleTiles(all, random("bag"));
  return {
    board: new Array(game.layout.size * game.layout.size).fill(null),
    racks: [bag.slice(0, RACK_SIZE), bag.slice(RACK_SIZE, RACK_SIZE * 2)],
    bag: bag.slice(RACK_SIZE * 2),
    scores: [0, 0],
    toMove: 0,
    turn: 0,
    scoreless: 0,
    over: false,
    end: null,
    winner: null,
    endAdjust: null,
    log: [],
  };
}

/** The generator family a solo game uses: every label gets mulberry32 of a hash of (seed, label). */
export function seededWordTilesRandom(seed: number): WordTilesRandom {
  return (label) => seededRandom(hashString(`yukon3t.games.wordTiles:${seed >>> 0}:${label}`));
}

// ---------- Placing ----------

/** Removes `tiles` (letters or "?") from `rack`, or null when the rack doesn't hold them all. */
export function takeFromRack(rack: string, tiles: Iterable<string>): string | null {
  const left = [...rack];
  for (const tile of tiles) {
    const i = left.indexOf(tile);
    if (i < 0) return null;
    left.splice(i, 1);
  }
  return left.join("");
}

/** The rack tile a placement uses: "?" for a blank, else its letter. */
export const rackTileOf = (p: Placement) => (p.blank ? BLANK : p.letter);

/**
 * Every word (two letters or more) that placing `placements` on `board` forms: the run along their line, and the run
 * across it through each new tile. A single tile counts both its row and its column. Geometry is NOT checked here.
 */
export function formedWords(game: WordTilesGame, board: Board, placements: readonly Placement[]): FormedWord[] {
  const n = game.layout.size;
  const added = new Map<number, Placement>();
  for (const p of placements) added.set(p.row * n + p.col, p);
  const at = (r: number, c: number): { letter: string; blank: boolean; isNew: boolean } | null => {
    if (r < 0 || c < 0 || r >= n || c >= n) return null;
    const p = added.get(r * n + c);
    if (p) return { letter: p.letter, blank: p.blank, isNew: true };
    const t = board[r * n + c];
    return t ? { letter: t.letter, blank: t.blank, isNew: false } : null;
  };
  const runThrough = (r: number, c: number, horizontal: boolean): FormedWord | null => {
    const dr = horizontal ? 0 : 1;
    const dc = horizontal ? 1 : 0;
    let sr = r;
    let sc = c;
    while (at(sr - dr, sc - dc)) {
      sr -= dr;
      sc -= dc;
    }
    let word = "";
    let sum = 0;
    let mult = 1;
    let rr = sr;
    let cc = sc;
    for (let cell = at(rr, cc); cell; cell = at(rr, cc)) {
      word += cell.letter;
      const value = cell.blank ? 0 : tileValue(game.tiles, cell.letter);
      if (cell.isNew) {
        const p = game.layout.premium[rr * n + cc];
        sum += value * letterMultiplier(p);
        mult *= wordMultiplier(p);
      } else sum += value;
      rr += dr;
      cc += dc;
    }
    return word.length >= 2 ? { word, score: sum * mult, start: sr * n + sc, horizontal } : null;
  };
  if (placements.length === 0) return [];
  const horizontal = placements.length === 1 || placements.every((p) => p.row === placements[0].row);
  const out: FormedWord[] = [];
  const main = runThrough(placements[0].row, placements[0].col, horizontal);
  if (main) out.push(main);
  for (const p of placements) {
    const cross = runThrough(p.row, p.col, !horizontal);
    if (cross) out.push(cross);
  }
  return out;
}

function boardIsEmpty(board: Board): boolean {
  for (const t of board) if (t) return false;
  return true;
}

/**
 * Checks placing `placements` for the player to move, and what it would score. `dict` null skips the dictionary
 * (a stored match move, checked when it was played); the geometry and the rack are always checked.
 */
export function checkPlacement(
  game: WordTilesGame,
  state: WordTilesState,
  placements: readonly Placement[],
  dict: WordChecker,
): PlaceCheck {
  if (state.over) return { ok: false, error: "game_over" };
  return checkPlacementOn(game, state.board, state.racks[state.toMove], placements, dict);
}

/** The same check against a board and a rack alone (the board's live preview, which has no full game state). */
export function checkPlacementOn(
  game: WordTilesGame,
  board: Board,
  rack: string,
  placements: readonly Placement[],
  dict: WordChecker,
): PlaceCheck {
  const state = { board, racks: [rack, rack] as [string, string], toMove: 0 as Player };
  if (placements.length === 0) return { ok: false, error: "no_tiles" };
  if (placements.length > RACK_SIZE) return { ok: false, error: "too_many" };
  const n = game.layout.size;
  const seen = new Set<number>();
  for (const p of placements) {
    if (!Number.isInteger(p.row) || !Number.isInteger(p.col) || p.row < 0 || p.col < 0 || p.row >= n || p.col >= n) {
      return { ok: false, error: "off_board" };
    }
    const i = p.row * n + p.col;
    if (seen.has(i)) return { ok: false, error: "duplicate" };
    seen.add(i);
    if (state.board[i]) return { ok: false, error: "occupied" };
    if (p.letter.length !== 1 || !game.tiles.alphabet.includes(p.letter)) return { ok: false, error: "bad_letter" };
  }
  if (takeFromRack(state.racks[state.toMove], placements.map(rackTileOf)) === null) return { ok: false, error: "not_in_rack" };
  const sameRow = placements.every((p) => p.row === placements[0].row);
  const sameCol = placements.every((p) => p.col === placements[0].col);
  if (!sameRow && !sameCol) return { ok: false, error: "not_in_line" };
  if (placements.length > 1) {
    const along = sameRow ? placements.map((p) => p.col) : placements.map((p) => p.row);
    const lo = Math.min(...along);
    const hi = Math.max(...along);
    for (let k = lo; k <= hi; k++) {
      const i = sameRow ? placements[0].row * n + k : k * n + placements[0].col;
      if (!seen.has(i) && !state.board[i]) return { ok: false, error: "gap" };
    }
  }
  if (boardIsEmpty(state.board)) {
    if (!seen.has(game.layout.start)) return { ok: false, error: "first_on_start" };
    if (placements.length < 2) return { ok: false, error: "first_too_short" };
  } else {
    const touches = placements.some((p) =>
      [
        [p.row - 1, p.col],
        [p.row + 1, p.col],
        [p.row, p.col - 1],
        [p.row, p.col + 1],
      ].some(([r, c]) => r >= 0 && c >= 0 && r < n && c < n && state.board[r * n + c] !== null),
    );
    if (!touches) return { ok: false, error: "not_connected" };
  }
  const words = formedWords(game, state.board, placements);
  if (words.length === 0) return { ok: false, error: "no_word" };
  if (dict) {
    const bad = [...new Set(words.filter((w) => !dict.has(w.word)).map((w) => w.word))];
    if (bad.length > 0) return { ok: false, error: "not_words", badWords: bad };
  }
  const fullRack = placements.length === RACK_SIZE;
  const score = words.reduce((sum, w) => sum + w.score, 0) + (fullRack ? game.tiles.fullRackBonus : 0);
  return { ok: true, words, score, fullRack };
}

// ---------- Playing a turn ----------

function finish(game: WordTilesGame, s: WordTilesState, end: "out" | "stalled", outPlayer: Player | null): WordTilesState {
  const left: [number, number] = [rackValue(game.tiles, s.racks[0]), rackValue(game.tiles, s.racks[1])];
  const adjust: [number, number] =
    end === "out" && outPlayer !== null
      ? outPlayer === 0
        ? [left[1], -left[1]]
        : [-left[0], left[0]]
      : [-left[0], -left[1]];
  const scores: [number, number] = [s.scores[0] + adjust[0], s.scores[1] + adjust[1]];
  const winner: Player | null = scores[0] === scores[1] ? null : scores[0] > scores[1] ? 0 : 1;
  return { ...s, scores, over: true, end, winner, endAdjust: adjust };
}

function afterTurn(game: WordTilesGame, s: WordTilesState, placed: boolean): WordTilesState {
  const next: WordTilesState = {
    ...s,
    turn: s.turn + 1,
    scoreless: placed ? 0 : s.scoreless + 1,
    toMove: s.toMove === 0 ? 1 : 0,
  };
  if (next.scoreless >= WT_MAX_SCORELESS_TURNS || next.turn >= WT_MAX_TURNS) return finish(game, next, "stalled", null);
  return next;
}

export type PlayResult = { ok: true; state: WordTilesState; record: TurnRecord } | { ok: false; error: MoveError; badWords?: string[] };

/** Plays one turn for the player to move (see the header). Pure: `state` is never changed. */
export function playWordTilesMove(
  game: WordTilesGame,
  state: WordTilesState,
  move: WordTilesMove,
  dict: WordChecker,
  random: WordTilesRandom,
): PlayResult {
  if (state.over) return { ok: false, error: "game_over" };
  const me = state.toMove;
  if (move.kind === "pass") {
    const record: TurnRecord = { player: me, kind: "pass", score: 0 };
    return { ok: true, record, state: afterTurn(game, { ...state, log: [...state.log, record] }, false) };
  }
  if (move.kind === "exchange") {
    if (move.tiles.length < 1 || move.tiles.length > RACK_SIZE) return { ok: false, error: "bad_exchange" };
    if (state.bag.length < RACK_SIZE) return { ok: false, error: "bag_too_small" };
    const kept = takeFromRack(state.racks[me], move.tiles);
    if (kept === null) return { ok: false, error: "bad_exchange" };
    const drawn = state.bag.slice(0, move.tiles.length);
    const bag = shuffleTiles(state.bag.slice(move.tiles.length) + move.tiles, random(`exchange:${state.turn}`));
    const racks: [string, string] = [...state.racks];
    racks[me] = kept + drawn;
    const record: TurnRecord = { player: me, kind: "exchange", count: move.tiles.length, tiles: move.tiles, score: 0 };
    return { ok: true, record, state: afterTurn(game, { ...state, racks, bag, log: [...state.log, record] }, false) };
  }
  const tiles = sortPlacements(move.tiles);
  const check = checkPlacement(game, state, tiles, dict);
  if (!check.ok) return { ok: false, error: check.error, ...(check.badWords ? { badWords: check.badWords } : {}) };
  const n = game.layout.size;
  const board = state.board.slice();
  for (const p of tiles) board[p.row * n + p.col] = { letter: p.letter, blank: p.blank };
  const kept = takeFromRack(state.racks[me], tiles.map(rackTileOf))!;
  const draw = Math.min(tiles.length, state.bag.length);
  const racks: [string, string] = [...state.racks];
  racks[me] = kept + state.bag.slice(0, draw);
  const scores: [number, number] = [...state.scores];
  scores[me] += check.score;
  const record: TurnRecord = { player: me, kind: "place", tiles, words: check.words, score: check.score, fullRack: check.fullRack };
  let next: WordTilesState = { ...state, board, racks, bag: state.bag.slice(draw), scores, log: [...state.log, record] };
  if (next.bag.length === 0 && racks[me].length === 0) {
    next = finish(game, { ...next, turn: next.turn + 1, scoreless: 0, toMove: me === 0 ? 1 : 0 }, "out", me);
    return { ok: true, record, state: next };
  }
  return { ok: true, record, state: afterTurn(game, next, true) };
}

export function sortPlacements(tiles: readonly Placement[]): Placement[] {
  return [...tiles].sort((a, b) => a.row - b.row || a.col - b.col);
}

// ---------- Tokens ----------

const COORD = "0123456789abcde";
export const WT_PLACE_TOKEN = /^P(?:[0-9a-e][0-9a-e][A-Za-z]){1,7}$/;
export const WT_EXCHANGE_TOKEN = /^X[A-Z?]{1,7}$/;
/** Any move token a player may send. */
export const WT_MOVE_TOKEN = /^(?:P(?:[0-9a-e][0-9a-e][A-Za-z]){1,7}|X[A-Z?]{1,7}|-)$/;
export const WT_TOKEN_MAX_LENGTH = 1 + 3 * RACK_SIZE;

export function formatMove(move: WordTilesMove): string {
  if (move.kind === "pass") return "-";
  if (move.kind === "exchange") return `X${move.tiles}`;
  return `P${sortPlacements(move.tiles)
    .map((p) => `${COORD[p.row]}${COORD[p.col]}${p.blank ? p.letter.toLowerCase() : p.letter}`)
    .join("")}`;
}

/** A move token (see the header), or null. Only the token's shape is checked here, not whether the move is legal. */
export function parseMove(token: string): WordTilesMove | null {
  if (token === "-") return { kind: "pass" };
  if (WT_EXCHANGE_TOKEN.test(token)) return { kind: "exchange", tiles: token.slice(1) };
  if (!WT_PLACE_TOKEN.test(token)) return null;
  const tiles: Placement[] = [];
  for (let i = 1; i < token.length; i += 3) {
    const ch = token[i + 2];
    const blank = ch !== ch.toUpperCase();
    tiles.push({ row: COORD.indexOf(token[i]), col: COORD.indexOf(token[i + 1]), letter: ch.toUpperCase(), blank });
  }
  const token2 = formatMove({ kind: "place", tiles });
  // One canonical spelling per move (tiles in board order), so a stored game has exactly one form.
  return token2 === token ? { kind: "place", tiles } : null;
}

export function parseMoveList(text: string): WordTilesMove[] | null {
  if (text === "") return [];
  const out: WordTilesMove[] = [];
  for (const token of text.split(" ")) {
    const move = parseMove(token);
    if (!move) return null;
    out.push(move);
  }
  return out;
}

export function formatMoveList(moves: readonly WordTilesMove[]): string {
  return moves.map(formatMove).join(" ");
}

/** What the other player may see of a stored token: an exchange shows only how many tiles ("X3"). */
export function publicToken(token: string): string {
  return token.startsWith("X") ? `X${token.length - 1}` : token;
}

export function publicMoveList(text: string): string {
  return text === "" ? "" : text.split(" ").map(publicToken).join(" ");
}

/** Replays a list of moves from a new game; null at the first one that isn't legal. */
export function replayWordTiles(
  game: WordTilesGame,
  moves: readonly WordTilesMove[],
  dict: WordChecker,
  random: WordTilesRandom,
): WordTilesState | null {
  let state = newWordTilesGame(game, random);
  for (const move of moves) {
    const out = playWordTilesMove(game, state, move, dict, random);
    if (!out.ok) return null;
    state = out.state;
  }
  return state;
}

/**
 * The board after the PLACED tiles of a public move list (placements only; exchanges and passes place nothing), for a
 * board that only sees what both players see (a shared match's view). Null if a placement doesn't fit.
 */
export function boardFromPublicMoves(game: WordTilesGame, text: string): Board | null {
  const n = game.layout.size;
  const board: Board = new Array(n * n).fill(null);
  if (text === "") return board;
  for (const token of text.split(" ")) {
    if (token === "-" || /^X\d$/.test(token)) continue;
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
