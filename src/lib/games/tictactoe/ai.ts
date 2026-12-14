// Tic-Tac-Toe's built-in computer opponent (Games hub Phase 9), pure and client-safe. Three strengths, one per level:
//  - Beginner: random-ish. Takes a line it sees only half the time, blocks one only a third of the time, otherwise a
//    random square leaning towards the middle.
//  - Intermediate: a one-to-two move look-ahead. Always takes a line, always blocks a single threat, never plays a
//    square that lets the player answer with two threats at once (when it has a choice), prefers a square that makes
//    two threats of its own, and otherwise the square whose board scores best for it.
//  - Expert: negamax with alpha-beta pruning and iterative deepening over the same scoring, its effort capped by a NODE
//    BUDGET (TTT_EXPERT_SEARCH), never a clock: an iteration that runs out of nodes is thrown away and the last complete
//    one answers, so the answer is the same on every machine. 5 x 5 four in a row is a draw with perfect play, so a
//    perfect Expert could never be beaten; on about three answers in ten (TTT_EXPERT_SLIP, seeded) it looks only two
//    moves ahead instead, which is what a player who builds two threats at once can use. Measured against the same
//    searching player (ai.test.ts): Beginner gives up a line in every game, Intermediate in most, Expert in a few.
// Deterministic on purpose: every choice is a function of the level, the board, the deal's seed and the move number,
// with ties broken by the shared seeded generator (src/lib/games/seeded.ts), so the server replays a solo game from the
// player's squares alone (actions/games.ts) and gets the same computer moves the browser showed. Tests: ai.test.ts
// (legal, deterministic, wins and blocks, stronger levels beat weaker ones in seeded batches, Expert is beatable).

import { hashString, seededRandom, shuffled } from "@/lib/games/seeded";
import type { GameDifficulty } from "@/lib/games/progress";
import { emptyCells, otherTttPlayer, tttLineThrough, type Mark, type TttBoard, type TttPlayer, type TttVariant } from "@/lib/games/tictactoe/rules";

/** The Expert search: at most this many moves ahead, and at most this many positions looked at per answer. */
export const TTT_EXPERT_SEARCH = { maxDepth: 4, nodes: 12_000 } as const;

/** How often (per answer, seeded) the Expert looks only two moves ahead instead: what makes it beatable. */
export const TTT_EXPERT_SLIP = 0.3;

const WIN_SCORE = 1_000_000;

/** The generator for one computer move: the same for the same deal and move number, everywhere. */
function moveRandom(seed: number, ply: number): () => number {
  return seededRandom(hashString(`yukon3t.games.ticTacToe.ai:${seed >>> 0}:${ply}`));
}

// Every run of `connect` squares on a board, computed once per variant.
const windowCache = new Map<string, number[][]>();
export function tttWindows(variant: TttVariant): number[][] {
  const key = `${variant.size}:${variant.connect}`;
  const hit = windowCache.get(key);
  if (hit) return hit;
  const { size, connect } = variant;
  const out: number[][] = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      for (const [dr, dc] of [
        [0, 1],
        [1, 0],
        [1, 1],
        [1, -1],
      ] as const) {
        const endR = r + dr * (connect - 1);
        const endC = c + dc * (connect - 1);
        if (endR < 0 || endR >= size || endC < 0 || endC >= size) continue;
        out.push(Array.from({ length: connect }, (_, k) => (r + dr * k) * size + (c + dc * k)));
      }
    }
  }
  windowCache.set(key, out);
  return out;
}

/** How much an open run (no opposing mark) of `missing` empty squares is worth: nearly done counts most. */
function runValue(missing: number): number {
  if (missing === 1) return 64;
  if (missing === 2) return 9;
  if (missing === 3) return 2;
  return 1;
}

/** A board's score for `player` (higher is better for them): open runs, and a little for the middle. */
export function scoreTttBoard(board: TttBoard, variant: TttVariant, player: TttPlayer): number {
  const opponent = otherTttPlayer(player);
  let score = 0;
  for (const window of tttWindows(variant)) {
    let mine = 0;
    let theirs = 0;
    for (const cell of window) {
      if (board[cell] === player) mine++;
      else if (board[cell] === opponent) theirs++;
    }
    if (mine > 0 && theirs > 0) continue;
    // The side to move gets a slightly larger weight for the other side's runs: blocking matters a little more.
    if (mine > 0) score += runValue(variant.connect - mine);
    else if (theirs > 0) score -= Math.round(runValue(variant.connect - theirs) * 1.1);
  }
  return score;
}

/** Whether marking `cell` for `player` makes a line (the board is left as it was). */
function winsWith(board: Mark[], variant: TttVariant, cell: number, player: TttPlayer): boolean {
  if (board[cell] !== 0) return false;
  board[cell] = player;
  const won = tttLineThrough(board, variant, cell) !== null;
  board[cell] = 0;
  return won;
}

/** The empty squares that would complete a line for `player` right now. */
export function winningCells(board: TttBoard, variant: TttVariant, player: TttPlayer): number[] {
  const work = [...board];
  return emptyCells(work).filter((cell) => winsWith(work, variant, cell, player));
}

/** How near the middle a square is (higher = nearer): the usual tie-break and Beginner's lean. */
function centrality(variant: TttVariant, cell: number): number {
  const { size } = variant;
  const mid = (size - 1) / 2;
  const r = Math.floor(cell / size);
  const c = cell % size;
  return size - (Math.abs(r - mid) + Math.abs(c - mid));
}

function weightedPick(variant: TttVariant, cells: number[], random: () => number): number {
  const weights = cells.map((cell) => Math.max(1, centrality(variant, cell)));
  const total = weights.reduce((sum, w) => sum + w, 0);
  let roll = random() * total;
  for (let i = 0; i < cells.length; i++) {
    roll -= weights[i];
    if (roll < 0) return cells[i];
  }
  return cells[cells.length - 1];
}

function beginnerCell(board: Mark[], variant: TttVariant, me: TttPlayer, random: () => number): number {
  const wins = winningCells(board, variant, me);
  if (wins.length > 0 && random() < 0.5) return wins[0];
  const threats = winningCells(board, variant, otherTttPlayer(me));
  if (threats.length > 0 && random() < 0.34) return threats[0];
  return weightedPick(variant, emptyCells(board), random);
}

/** Picks the best-scoring of `cells` for `me` (ties broken at random). */
function bestByScore(board: Mark[], variant: TttVariant, me: TttPlayer, cells: number[], random: () => number): number {
  let best: number[] = [];
  let bestScore = -Infinity;
  for (const cell of cells) {
    board[cell] = me;
    const score = scoreTttBoard(board, variant, me);
    board[cell] = 0;
    if (score > bestScore) {
      bestScore = score;
      best = [cell];
    } else if (score === bestScore) best.push(cell);
  }
  return best[Math.floor(random() * best.length)];
}

function intermediateCell(board: Mark[], variant: TttVariant, me: TttPlayer, random: () => number): number {
  const opponent = otherTttPlayer(me);
  const wins = winningCells(board, variant, me);
  if (wins.length > 0) return wins[0];
  const threats = winningCells(board, variant, opponent);
  if (threats.length > 0) return threats[0];
  const legal = emptyCells(board);
  // A square that makes two threats at once (a fork) wins next move unless the player has a line first.
  const forks = legal.filter((cell) => {
    board[cell] = me;
    const n = winningCells(board, variant, me).length;
    board[cell] = 0;
    return n >= 2;
  });
  if (forks.length > 0) return bestByScore(board, variant, me, forks, random);
  // Squares after which the player can't answer with two threats at once (one we couldn't both block).
  const safe = legal.filter((cell) => {
    board[cell] = me;
    let handsOver = false;
    const mineAfter = winningCells(board, variant, me);
    for (const reply of emptyCells(board)) {
      // A reply that doesn't block our own new threat loses to it at once: not a danger.
      if (mineAfter.length > 0 && !mineAfter.includes(reply)) continue;
      board[reply] = opponent;
      const theirThreats = winningCells(board, variant, opponent).length;
      board[reply] = 0;
      if (theirThreats >= 2) {
        handsOver = true;
        break;
      }
    }
    board[cell] = 0;
    return !handsOver;
  });
  return bestByScore(board, variant, me, safe.length > 0 ? safe : legal, random);
}

type Search = { nodes: number; budget: number; out: boolean };

/** Moves to search first: a seeded order of the squares, nearest the middle and next to marks first. */
function orderedMoves(board: Mark[], variant: TttVariant, order: readonly number[]): number[] {
  const { size } = variant;
  const near = (cell: number) => {
    const r = Math.floor(cell / size);
    const c = cell % size;
    let n = 0;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        const rr = r + dr;
        const cc = c + dc;
        if (rr >= 0 && rr < size && cc >= 0 && cc < size && board[rr * size + cc] !== 0) n++;
      }
    }
    return n;
  };
  return order.filter((cell) => board[cell] === 0).sort((a, b) => near(b) * 4 + centrality(variant, b) - (near(a) * 4 + centrality(variant, a)));
}

/** Negamax with alpha-beta: the best score `toMove` can force within `depth` more moves (sooner lines score higher). */
function negamax(
  board: Mark[],
  variant: TttVariant,
  toMove: TttPlayer,
  depth: number,
  alpha: number,
  beta: number,
  filled: number,
  order: readonly number[],
  search: Search,
): number {
  if (search.nodes++ >= search.budget) {
    search.out = true;
    return 0;
  }
  if (filled === board.length) return 0;
  if (depth === 0) return scoreTttBoard(board, variant, toMove);
  let best = -Infinity;
  for (const cell of orderedMoves(board, variant, order)) {
    board[cell] = toMove;
    const score = tttLineThrough(board, variant, cell)
      ? WIN_SCORE + depth
      : -negamax(board, variant, otherTttPlayer(toMove), depth - 1, -beta, -alpha, filled + 1, order, search);
    board[cell] = 0;
    if (search.out) return 0;
    if (score > best) best = score;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

/**
 * The searching computer: takes a line at once, blocks a single threat at once, otherwise searches 2, 4 ...
 * `limits.maxDepth` moves ahead while the node budget lasts; the deepest search that finished answers. Exported (with
 * its limits as a parameter) so the tests can pit a stronger searcher against the Expert to show it can be beaten.
 */
export function searchCell(
  board: Mark[],
  variant: TttVariant,
  me: TttPlayer,
  random: () => number,
  limits: { maxDepth: number; nodes: number },
): number {
  const wins = winningCells(board, variant, me);
  if (wins.length > 0) return wins[0];
  const threats = winningCells(board, variant, otherTttPlayer(me));
  if (threats.length === 1) return threats[0];
  const filled = board.filter((m) => m !== 0).length;
  // A seeded order of every square, so equal choices vary between deals but never between the browser and the server.
  const order = shuffled(
    Array.from({ length: board.length }, (_, i) => i),
    random,
  );
  const rootMoves = orderedMoves(board, variant, order);
  let answer = rootMoves[0];
  const empty = board.length - filled;
  // Even depths only (2, 4, 6 ...): a search that stops on its own move flatters it (the other side never gets to
  // answer the last mark), so an odd depth plays worse than the even one below it. The first iteration always finishes
  // (at most 25 x 24 positions); later ones share the node budget.
  const depths: number[] = [];
  for (let depth = Math.min(2, empty); depth <= Math.min(limits.maxDepth, empty); depth += 2) depths.push(depth);
  if (depths.length === 0) depths.push(empty);
  const search: Search = { nodes: 0, budget: Infinity, out: false };
  for (const depth of depths) {
    let bestCell = rootMoves[0];
    let bestScore = -Infinity;
    let alpha = -Infinity;
    for (const cell of rootMoves) {
      board[cell] = me;
      const score = -negamax(board, variant, otherTttPlayer(me), depth - 1, -Infinity, -alpha, filled + 1, order, search);
      board[cell] = 0;
      if (search.out) break;
      if (score > bestScore) {
        bestScore = score;
        bestCell = cell;
      }
      if (score > alpha) alpha = score;
    }
    // An iteration cut short by the budget is thrown away (the first one always finishes).
    if (search.out) break;
    answer = bestCell;
    search.budget = limits.nodes;
    // A forced line found (either way): searching deeper changes nothing.
    if (Math.abs(bestScore) >= WIN_SCORE) break;
    // Put the best move first for the next, deeper iteration (more pruning).
    rootMoves.splice(rootMoves.indexOf(bestCell), 1);
    rootMoves.unshift(bestCell);
  }
  return answer;
}

/**
 * The square the computer marks as `me` at `level` on `board` (of `variant`), for move number `ply` (0-based, the index
 * this move will have in the game) of the deal with `seed`. Always a legal square; throws only on a full board.
 */
export function computerCell(
  level: GameDifficulty,
  variant: TttVariant,
  board: TttBoard,
  me: TttPlayer,
  seed: number,
  ply: number,
): number {
  const work = [...board];
  if (emptyCells(work).length === 0) throw new Error("no legal move");
  const random = moveRandom(seed, ply);
  if (level === "beginner") return beginnerCell(work, variant, me, random);
  if (level === "intermediate") return intermediateCell(work, variant, me, random);
  // Now and then (seeded, so the same deal and move always do the same) the Expert looks only two moves ahead.
  const slip = random() < TTT_EXPERT_SLIP;
  return searchCell(work, variant, me, random, slip ? { maxDepth: 2, nodes: TTT_EXPERT_SEARCH.nodes } : TTT_EXPERT_SEARCH);
}
