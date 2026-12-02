// Four in a Row's built-in computer opponent (Games hub Phase 3), pure and client-safe. Three strengths, one per level:
//  - Beginner: random-ish. Takes a win it sees only half the time, blocks one only a quarter of the time, otherwise a
//    random column leaning towards the middle.
//  - Intermediate: a one-to-two move look-ahead. Always takes a win, always blocks a threat it can see, avoids a column
//    that hands the player an immediate win, and otherwise picks the column whose board scores best for it.
//  - Expert: a deeper search (negamax with alpha-beta pruning, FOUR_EXPERT_DEPTH moves ahead) over the same scoring.
// Deterministic on purpose, with no clocks: every choice is a function of the level, the board, the deal's seed and
// the move number, with ties broken by a seeded generator (src/lib/games/seeded.ts). That is what lets the server
// replay a solo game from the player's columns alone (actions/games.ts) and get the same computer moves the browser
// showed. Tests: ai.test.ts (legal moves, determinism, wins/blocks, stronger levels beat weaker ones in a seeded batch).

import { hashString, seededRandom, shuffled } from "@/lib/games/seeded";
import type { GameDifficulty } from "@/lib/games/progress";
import {
  FOUR_COLUMNS,
  FOUR_ROWS,
  cellIndex,
  landingRow,
  legalColumns,
  lineThrough,
  otherPlayer,
  type Disc,
  type FourBoard,
  type Player,
} from "@/lib/games/four/rules";

/** How many moves ahead the Expert computer searches (its own and the player's). */
export const FOUR_EXPERT_DEPTH = 6;

/** Middle columns first: better moves are searched first (more pruning), and nearer the middle is the usual tie-break. */
const CENTRE_ORDER = [3, 2, 4, 1, 5, 0, 6] as const;
/** Beginner's column weights: random, but leaning towards the middle. */
const BEGINNER_WEIGHTS = [1, 2, 3, 4, 3, 2, 1] as const;

const WIN_SCORE = 1_000_000;

/** The generator for one computer move: the same for the same deal and move number, everywhere. */
function moveRandom(seed: number, ply: number): () => number {
  return seededRandom(hashString(`yukon3t.games.fourInARow.ai:${seed >>> 0}:${ply}`));
}

/** Whether dropping `player`'s disc into `column` makes a line (the board is left as it was). */
function winsWith(board: Disc[], column: number, player: Player): boolean {
  const row = landingRow(board, column);
  if (row < 0) return false;
  const cell = cellIndex(row, column);
  board[cell] = player;
  const won = lineThrough(board, row, column) !== null;
  board[cell] = 0;
  return won;
}

function winningColumns(board: Disc[], player: Player): number[] {
  return legalColumns(board).filter((c) => winsWith(board, c, player));
}

// Every run of four cells on the board, computed once.
const WINDOWS: number[][] = (() => {
  const out: number[][] = [];
  for (let r = 0; r < FOUR_ROWS; r++) {
    for (let c = 0; c < FOUR_COLUMNS; c++) {
      for (const [dr, dc] of [
        [0, 1],
        [1, 0],
        [1, 1],
        [1, -1],
      ] as const) {
        const endR = r + dr * 3;
        const endC = c + dc * 3;
        if (endR < 0 || endR >= FOUR_ROWS || endC < 0 || endC >= FOUR_COLUMNS) continue;
        out.push([0, 1, 2, 3].map((k) => cellIndex(r + dr * k, c + dc * k)));
      }
    }
  }
  return out;
})();

/** A board's score for `player` (higher is better for them): open runs of two and three, and discs in the middle. */
export function scoreBoard(board: FourBoard, player: Player): number {
  const opponent = otherPlayer(player);
  let score = 0;
  for (const window of WINDOWS) {
    let mine = 0;
    let theirs = 0;
    for (const cell of window) {
      if (board[cell] === player) mine++;
      else if (board[cell] === opponent) theirs++;
    }
    if (mine > 0 && theirs > 0) continue;
    if (mine === 3) score += 12;
    else if (mine === 2) score += 3;
    else if (theirs === 3) score -= 14;
    else if (theirs === 2) score -= 3;
  }
  for (let r = 0; r < FOUR_ROWS; r++) {
    if (board[cellIndex(r, 3)] === player) score += 4;
    else if (board[cellIndex(r, 3)] === opponent) score -= 4;
  }
  return score;
}

function weightedPick(columns: number[], random: () => number): number {
  const total = columns.reduce((sum, c) => sum + BEGINNER_WEIGHTS[c], 0);
  let roll = random() * total;
  for (const c of columns) {
    roll -= BEGINNER_WEIGHTS[c];
    if (roll < 0) return c;
  }
  return columns[columns.length - 1];
}

function beginnerColumn(board: Disc[], me: Player, random: () => number): number {
  const wins = winningColumns(board, me);
  if (wins.length > 0 && random() < 0.5) return wins[0];
  const threats = winningColumns(board, otherPlayer(me));
  if (threats.length > 0 && random() < 0.25) return threats[0];
  return weightedPick(legalColumns(board), random);
}

function intermediateColumn(board: Disc[], me: Player, random: () => number): number {
  const opponent = otherPlayer(me);
  const wins = winningColumns(board, me);
  if (wins.length > 0) return wins[0];
  const threats = winningColumns(board, opponent);
  if (threats.length > 0) return threats[0];
  const legal = legalColumns(board);
  // Columns after which the player can't win at once (the cell above ours, or anywhere they already could).
  const safe = legal.filter((c) => {
    const row = landingRow(board, c);
    board[cellIndex(row, c)] = me;
    const handsOver = winningColumns(board, opponent).length > 0;
    board[cellIndex(row, c)] = 0;
    return !handsOver;
  });
  const candidates = safe.length > 0 ? safe : legal;
  let best: number[] = [];
  let bestScore = -Infinity;
  for (const c of candidates) {
    const row = landingRow(board, c);
    board[cellIndex(row, c)] = me;
    const score = scoreBoard(board, me);
    board[cellIndex(row, c)] = 0;
    if (score > bestScore) {
      bestScore = score;
      best = [c];
    } else if (score === bestScore) best.push(c);
  }
  return best[Math.floor(random() * best.length)];
}

/** Negamax with alpha-beta: the best score `toMove` can force within `depth` more moves. */
function negamax(board: Disc[], toMove: Player, depth: number, alpha: number, beta: number, filled: number): number {
  if (filled === FOUR_COLUMNS * FOUR_ROWS) return 0;
  if (depth === 0) return scoreBoard(board, toMove);
  let best = -Infinity;
  for (const c of CENTRE_ORDER) {
    const row = landingRow(board, c);
    if (row < 0) continue;
    const cell = cellIndex(row, c);
    board[cell] = toMove;
    // A line now wins; sooner wins score higher (more depth left).
    const score = lineThrough(board, row, c)
      ? WIN_SCORE + depth
      : -negamax(board, otherPlayer(toMove), depth - 1, -beta, -alpha, filled + 1);
    board[cell] = 0;
    if (score > best) best = score;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

function expertColumn(board: Disc[], me: Player, random: () => number): number {
  const wins = winningColumns(board, me);
  if (wins.length > 0) return wins[0];
  const filled = board.filter((d) => d !== 0).length;
  // Root order: middle first, with columns the same distance from the middle in a seeded order, so equal choices vary
  // between deals but never between the browser and the server.
  const byDistance = new Map<number, number[]>();
  for (const c of legalColumns(board)) {
    const d = Math.abs(c - 3);
    byDistance.set(d, [...(byDistance.get(d) ?? []), c]);
  }
  const order = [0, 1, 2, 3].flatMap((d) => shuffled(byDistance.get(d) ?? [], random));
  let bestColumn = order[0];
  let bestScore = -Infinity;
  let alpha = -Infinity;
  for (const c of order) {
    const row = landingRow(board, c);
    const cell = cellIndex(row, c);
    board[cell] = me;
    const score = -negamax(board, otherPlayer(me), FOUR_EXPERT_DEPTH - 1, -Infinity, -alpha, filled + 1);
    board[cell] = 0;
    if (score > bestScore) {
      bestScore = score;
      bestColumn = c;
    }
    if (score > alpha) alpha = score;
  }
  return bestColumn;
}

/**
 * The column the computer plays as `me` at `level` on `board`, for move number `ply` (0-based, the index this move
 * will have in the game) of the deal with `seed`. Always a legal column; throws only on a full board (no move exists).
 */
export function computerColumn(level: GameDifficulty, board: FourBoard, me: Player, seed: number, ply: number): number {
  const work = [...board];
  if (legalColumns(work).length === 0) throw new Error("no legal move");
  const random = moveRandom(seed, ply);
  if (level === "beginner") return beginnerColumn(work, me, random);
  if (level === "intermediate") return intermediateColumn(work, me, random);
  return expertColumn(work, me, random);
}
