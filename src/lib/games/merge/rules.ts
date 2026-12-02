// Merge (a slide-and-combine number puzzle), pure, deterministic and client-safe: the levels, the seeded deal, the
// move rules and the server's replay of a played game. The browser plays with exactly these functions and the server
// checks a "level cleared" claim by replaying the submitted directions with them (actions/games.ts), so the two can
// never disagree. Tests: rules.test.ts (including a long random-play fuzz that replays every game it plays).
//
// Rules. A move slides every tile as far as it goes in one direction. Blocker cells (Expert) never move and stop
// tiles like a wall, so each row or column is cut into segments at its blockers and each segment slides on its own.
// Two equal tiles that meet combine into one tile of their sum; each tile combines at most once per move, and the
// pair nearest the side the tiles slide towards combines first (2 2 2 -> 4 2, never 2 4). A move that changes nothing
// is not a move: it is refused and nothing spawns. After every real move one new tile appears on a random empty cell:
// 2 (90%) or 4 (10%), drawn from the deal's seeded generator, whose state travels with the board (an undo restores it,
// and the server's replay draws exactly the same numbers). The level is cleared the first time its target tile
// appears; the player may keep going after that, but it counts once. No move left = the game is over.

import { nextRandom } from "@/lib/games/seeded";
import type { GameDifficulty } from "@/lib/games/progress";

export const MERGE_DIRECTIONS = ["left", "right", "up", "down"] as const;
export type MergeDirection = (typeof MERGE_DIRECTIONS)[number];

/** A direction as one letter (the submitted move list is a string of these). */
export const DIRECTION_LETTER: Readonly<Record<MergeDirection, string>> = { left: "L", right: "R", up: "U", down: "D" };
const LETTER_DIRECTION: Readonly<Record<string, MergeDirection>> = { L: "left", R: "right", U: "up", D: "down" };

/** A cell: 0 empty, BLOCKER a fixed blocker, otherwise the tile's number. */
export const BLOCKER = -1;

/**
 * Levels (owner: each winnable and distinct, harder in order):
 * - Beginner: 5 × 5, reach 512. Lots of room.
 * - Intermediate: 4 × 4, reach 1024. The classic board, a lower target than the classic one.
 * - Expert: 5 × 5 with 3 fixed blocker cells, reach 2048. The blockers sit on the middle cells of three of the four
 *   edges (which edge stays open is seeded): never in a corner, never next to each other or to a corner, so all 22
 *   open cells stay connected, no cell is ever shut in, and a new board always has a move (rules.test.ts checks
 *   every deal).
 * Checked offline with a simple look-ahead bot over the first deals of each level (numbers in CLAUDE.md, Games hub):
 * every level was won, and the levels got harder in order.
 */
export type MergeLevel = { size: number; target: number; blockers: number };

export const MERGE_LEVELS: Readonly<Record<GameDifficulty, MergeLevel>> = {
  beginner: { size: 5, target: 512, blockers: 0 },
  intermediate: { size: 4, target: 1024, blockers: 0 },
  expert: { size: 5, target: 2048, blockers: 3 },
};

/**
 * The longest move list a claim may carry. Before the target first appears every tile is below it, so the tiles add
 * up to less than cells × target / 2, and every move adds at least 2 (one new tile): at most cells × target / 4 moves
 * (Beginner 3,200; Intermediate 4,096; Expert 22 × 512 = 11,264). A claim is cut at the move that first makes the
 * target, so this bound is never too small for a real game.
 */
export const MERGE_MAX_MOVES = 12_000;

export type MergeBoard = {
  size: number;
  cells: number[];
  /** The seeded generator's state: what the next new tile will be and where. */
  rng: number;
};

export type MergeSlide = { from: number; to: number };
export type MergeCombine = { to: number; value: number };

export type MergeMove = {
  board: MergeBoard;
  /** Every tile that moved or combined: where it was and where it ended (two tiles end on a combined cell). */
  slides: MergeSlide[];
  /** The cells that now hold a combined tile, and its number. */
  combines: MergeCombine[];
  /** The new tile, or null when the board was full after sliding (cannot happen after a real move, but kept safe). */
  spawned: { index: number; value: number } | null;
};

/** The cell index of (row, col). */
export function cellIndex(size: number, row: number, col: number): number {
  return row * size + col;
}

/** The cell indexes of each row or column, in the order tiles travel towards (first = the side they slide to). */
export function lanes(size: number, direction: MergeDirection): number[][] {
  const out: number[][] = [];
  for (let a = 0; a < size; a++) {
    const lane: number[] = [];
    for (let b = 0; b < size; b++) {
      if (direction === "left") lane.push(cellIndex(size, a, b));
      else if (direction === "right") lane.push(cellIndex(size, a, size - 1 - b));
      else if (direction === "up") lane.push(cellIndex(size, b, a));
      else lane.push(cellIndex(size, size - 1 - b, a));
    }
    out.push(lane);
  }
  return out;
}

/** One segment (cells between walls/blockers, in travel order) slid and combined. Pure. */
function slideSegment(cells: readonly number[], segment: readonly number[]) {
  const result = segment.map(() => 0);
  const slides: MergeSlide[] = [];
  const combines: MergeCombine[] = [];
  let write = 0;
  let canCombine = false; // the tile at write - 1 may still take one equal tile this move
  for (const from of segment) {
    const value = cells[from];
    if (value === 0) continue;
    if (canCombine && result[write - 1] === value) {
      result[write - 1] = value * 2;
      canCombine = false;
      slides.push({ from, to: segment[write - 1] });
      combines.push({ to: segment[write - 1], value: value * 2 });
    } else {
      result[write] = value;
      slides.push({ from, to: segment[write] });
      write += 1;
      canCombine = true;
    }
  }
  return { result, slides, combines };
}

/** Slides and combines without the new tile. `changed` = anything moved or combined. */
export function slide(board: MergeBoard, direction: MergeDirection) {
  const cells = [...board.cells];
  const slides: MergeSlide[] = [];
  const combines: MergeCombine[] = [];
  for (const lane of lanes(board.size, direction)) {
    let segment: number[] = [];
    const flush = () => {
      if (segment.length === 0) return;
      const out = slideSegment(board.cells, segment);
      segment.forEach((cell, k) => (cells[cell] = out.result[k]));
      slides.push(...out.slides);
      combines.push(...out.combines);
      segment = [];
    };
    for (const cell of lane) {
      if (board.cells[cell] === BLOCKER) flush();
      else segment.push(cell);
    }
    flush();
  }
  const changed = cells.some((v, i) => v !== board.cells[i]);
  return { cells, slides: slides.filter((s) => s.from !== s.to || combines.some((c) => c.to === s.to)), combines, changed };
}

/** Puts one new tile (2 at 90%, 4 at 10%) on a random empty cell, drawing from the board's generator. */
export function spawnTile(board: MergeBoard): { board: MergeBoard; spawned: { index: number; value: number } | null } {
  const empty = board.cells.flatMap((v, i) => (v === 0 ? [i] : []));
  if (empty.length === 0) return { board, spawned: null };
  const where = nextRandom(board.rng);
  const which = nextRandom(where.state);
  const index = empty[Math.floor(where.value * empty.length)];
  const value = which.value < 0.9 ? 2 : 4;
  const cells = [...board.cells];
  cells[index] = value;
  return { board: { ...board, cells, rng: which.state }, spawned: { index, value } };
}

/** A real move: slide, combine, then one new tile. Null when the move changes nothing (refused, nothing spawns). */
export function applyMove(board: MergeBoard, direction: MergeDirection): MergeMove | null {
  const moved = slide(board, direction);
  if (!moved.changed) return null;
  const { board: next, spawned } = spawnTile({ ...board, cells: moved.cells });
  return { board: next, slides: moved.slides, combines: moved.combines, spawned };
}

export function canMove(board: MergeBoard): boolean {
  return MERGE_DIRECTIONS.some((d) => slide(board, d).changed);
}

export function highestTile(board: MergeBoard): number {
  return Math.max(0, ...board.cells);
}

export function hasTarget(board: MergeBoard, target: number): boolean {
  return board.cells.some((v) => v >= target);
}

/** The sum of every tile (blockers count nothing): what a move keeps and a new tile adds to. */
export function tileTotal(cells: readonly number[]): number {
  return cells.reduce((sum, v) => (v > 0 ? sum + v : sum), 0);
}

/** The cells Expert's blockers may sit on: the middle cell of each edge of an odd-sized board. */
export function blockerSpots(size: number): number[] {
  const mid = (size - 1) / 2;
  return [cellIndex(size, 0, mid), cellIndex(size, mid, 0), cellIndex(size, mid, size - 1), cellIndex(size, size - 1, mid)];
}

/** A new board for a deal: blockers first (seeded), then two starting tiles, all from the deal's seed. */
export function newMergeBoard(difficulty: GameDifficulty, seed: number): MergeBoard {
  const { size, blockers } = MERGE_LEVELS[difficulty];
  let board: MergeBoard = { size, cells: Array(size * size).fill(0), rng: seed >>> 0 };
  if (blockers > 0) {
    const spots = blockerSpots(size);
    const cells = [...board.cells];
    let rng = board.rng;
    for (let placed = 0; placed < blockers; ) {
      const draw = nextRandom(rng);
      rng = draw.state;
      const spot = spots[Math.floor(draw.value * spots.length)];
      if (cells[spot] === BLOCKER) continue;
      cells[spot] = BLOCKER;
      placed += 1;
    }
    board = { ...board, cells, rng };
  }
  board = spawnTile(board).board;
  board = spawnTile(board).board;
  return board;
}

export function parseMoves(text: string): MergeDirection[] | null {
  const out: MergeDirection[] = [];
  for (const ch of text) {
    const direction = LETTER_DIRECTION[ch];
    if (!direction) return null;
    out.push(direction);
  }
  return out;
}

export function formatMoves(moves: readonly MergeDirection[]): string {
  return moves.map((d) => DIRECTION_LETTER[d]).join("");
}

export type MergeReplay =
  | { ok: true; board: MergeBoard; reachedTargetAt: number | null }
  | { ok: false; reason: "too_long" | "illegal_move"; at: number };

/**
 * Replays a move list from a deal's new board. Legal only if every move changes the board (a refused move is never
 * recorded by the board, so one in a list is illegal). `reachedTargetAt` = the number of moves after which the target
 * first appeared, or null. Bounded: more than MERGE_MAX_MOVES moves is refused before anything is replayed.
 */
export function replayMerge(difficulty: GameDifficulty, seed: number, moves: readonly MergeDirection[]): MergeReplay {
  if (moves.length > MERGE_MAX_MOVES) return { ok: false, reason: "too_long", at: MERGE_MAX_MOVES };
  const { target } = MERGE_LEVELS[difficulty];
  let board = newMergeBoard(difficulty, seed);
  let reachedTargetAt: number | null = hasTarget(board, target) ? 0 : null;
  for (let i = 0; i < moves.length; i++) {
    const move = applyMove(board, moves[i]);
    if (!move) return { ok: false, reason: "illegal_move", at: i };
    board = move.board;
    if (reachedTargetAt === null && hasTarget(board, target)) reachedTargetAt = i + 1;
  }
  return { ok: true, board, reachedTargetAt };
}

/** The verdict the server needs: a legal game in which the level's target tile appeared. */
export function isClearedMergeGame(difficulty: GameDifficulty, seed: number, moves: readonly MergeDirection[]): boolean {
  const replay = replayMerge(difficulty, seed, moves);
  return replay.ok && replay.reachedTargetAt !== null;
}
