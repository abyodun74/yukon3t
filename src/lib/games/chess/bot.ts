// The Games hub's built-in chess opponent (Phase 4), pure and deterministic: every choice is a function of the level,
// the position (with the game's own history, for repetitions), the deal's seed and the move number. No clock is ever
// read: the search is iterative deepening alpha-beta whose effort is capped by a NODE BUDGET (positions visited), so
// the server can replay exactly the moves a browser's computer played (solo.ts, submitChessGame) and the same code
// runs in the browser's worker (public/games/chess-worker.js, generated from this file; chess-worker.test.ts guards
// it). An iteration that runs out of budget is thrown away and the last completed one decides.
//
// Levels (CHESS_BOT_LEVELS):
// - Beginner: one ply plus a static look, then a seeded random pick among the moves close to its best, and now and
//   then (seeded) any legal move at all: it misses threats and hangs pieces.
// - Intermediate: up to 2 plies with a quiescence search (captures followed to the end), 4k nodes.
// - Expert: up to 5 plies with quiescence, check extension, a transposition table, killer moves; 14k nodes.
// The budgets are sized for the server replay (submitChessGame replays one search per player move, at most
// CHESS_SOLO_MAX_PLAYER_MOVES): measured on the dev machine, Expert averages ~23 ms per answer (p95 ~41 ms, max
// ~63 ms), so the longest claim (60 answers) replays in ~1.4 s (bot.test.ts guards a bound).
// The evaluation is material plus simple positional tables written for this file (centralisation, pawn advance, king
// shelter in the middlegame and an active king in the endgame), tapered by how much material is left.
// Root moves are shuffled with the seeded generator before searching, so equal moves vary from deal to deal without
// costing anything. Tests: bot.test.ts (determinism, legality, budget, mates, strength order).

import {
  BISHOP,
  BLACK,
  BLACK_BIT,
  KING,
  KNIGHT,
  PAWN,
  Position,
  QUEEN,
  ROOK,
  WHITE,
  findLegalMove,
  moveToUci,
  type Color,
} from "@/lib/games/chess/engine";
import { hashString, seededRandom, shuffled } from "@/lib/games/seeded";

export type ChessBotLevel = "beginner" | "intermediate" | "expert";

export type ChessBotConfig = {
  maxDepth: number;
  quiescence: boolean;
  /** Positions the search may visit for one move (search + quiescence). Never a time limit. */
  nodeBudget: number;
  /** Beginner only: pick at random among root moves within this many centipawns of the best. */
  window: number;
  /** Beginner only: the chance of simply playing any legal move. */
  blunder: number;
};

/** The three levels. Changing any number changes what the computer plays: bump CHESS_BOT_VERSION with it. */
export const CHESS_BOT_LEVELS: Readonly<Record<ChessBotLevel, ChessBotConfig>> = {
  beginner: { maxDepth: 1, quiescence: false, nodeBudget: 4_000, window: 150, blunder: 0.2 },
  intermediate: { maxDepth: 2, quiescence: true, nodeBudget: 4_000, window: 0, blunder: 0 },
  expert: { maxDepth: 5, quiescence: true, nodeBudget: 14_000, window: 0, blunder: 0 },
};

/**
 * The computer's version. A saved solo game (saved.ts) of another version is dropped, because the computer's answers
 * in it might no longer be what this version plays. Bump with any change to the search, evaluation or levels.
 */
export const CHESS_BOT_VERSION = 2;

const VALUE = [0, 100, 320, 330, 500, 900, 0];
const PHASE_WEIGHT = [0, 0, 1, 1, 2, 4, 0];
const MAX_PHASE = 24;
export const MATE = 100_000;
const MATE_BOUND = MATE - 1000;
const INF = 1_000_000;
const MAX_PLY = 64;

// ---------- Positional tables (from White's side, index = rank * 8 + file), built from simple formulas ----------

function table(fn: (file: number, rank: number) => number): Int16Array {
  const t = new Int16Array(64);
  for (let rank = 0; rank < 8; rank++) for (let file = 0; file < 8; file++) t[rank * 8 + file] = Math.round(fn(file, rank));
  return t;
}
const centre = (file: number, rank: number) => 3.5 - Math.max(Math.abs(file - 3.5), Math.abs(rank - 3.5)); // 0..3
const PST_PAWN = table((file, rank) => {
  if (rank === 0 || rank === 7) return 0;
  const advance = (rank - 1) * 6;
  const central = file >= 2 && file <= 5 ? (rank >= 3 ? 10 : rank === 1 ? -6 : 4) : 0;
  return advance + central;
});
const PST_PAWN_END = table((_file, rank) => (rank === 0 || rank === 7 ? 0 : (rank - 1) * 14));
const PST_KNIGHT = table((file, rank) => centre(file, rank) * 12 - 20);
const PST_BISHOP = table((file, rank) => centre(file, rank) * 6 - 8 + (rank === 0 ? -6 : 0));
const PST_ROOK = table((file, rank) => (rank === 6 ? 14 : 0) + (file === 3 || file === 4 ? 4 : 0));
const PST_QUEEN = table((file, rank) => centre(file, rank) * 3 - 5);
const PST_KING_MID = table((file, rank) => {
  if (rank === 0) return file === 1 || file === 2 || file === 6 ? 20 : file === 3 || file === 4 || file === 5 ? 0 : 10;
  if (rank === 1) return 0;
  return -10 * Math.min(rank, 4);
});
const PST_KING_END = table((file, rank) => centre(file, rank) * 10 - 15);

const PST_MID = [null, PST_PAWN, PST_KNIGHT, PST_BISHOP, PST_ROOK, PST_QUEEN, PST_KING_MID] as const;
const PST_END = [null, PST_PAWN_END, PST_KNIGHT, PST_BISHOP, PST_ROOK, PST_QUEEN, PST_KING_END] as const;

/** Static evaluation in centipawns from the side to move's point of view. */
export function evaluate(pos: Position): number {
  const b = pos.board;
  let mid = 0;
  let end = 0;
  let phase = 0;
  let whiteBishops = 0;
  let blackBishops = 0;
  for (let sq = 0; sq < 128; sq++) {
    if (sq & 0x88) {
      sq += 7;
      continue;
    }
    const p = b[sq];
    if (!p) continue;
    const type = p & 7;
    const black = (p & BLACK_BIT) !== 0;
    const index = black ? (7 - (sq >> 4)) * 8 + (sq & 7) : (sq >> 4) * 8 + (sq & 7);
    const m = VALUE[type] + PST_MID[type]![index];
    const e = VALUE[type] + PST_END[type]![index];
    phase += PHASE_WEIGHT[type];
    if (black) {
      mid -= m;
      end -= e;
      if (type === BISHOP) blackBishops++;
    } else {
      mid += m;
      end += e;
      if (type === BISHOP) whiteBishops++;
    }
  }
  if (whiteBishops >= 2) {
    mid += 30;
    end += 40;
  }
  if (blackBishops >= 2) {
    mid -= 30;
    end -= 40;
  }
  const p = Math.min(phase, MAX_PHASE);
  const score = Math.trunc((mid * p + end * (MAX_PHASE - p)) / MAX_PHASE);
  return pos.turn === WHITE ? score : -score;
}

// ---------- Search ----------

type TTEntry = { depth: number; score: number; flag: 0 | 1 | 2; move: number };
const EXACT = 0;
const LOWER = 1;
const UPPER = 2;

class Search {
  nodes = 0;
  aborted = false;
  canAbort = false;
  readonly tt = new Map<number, TTEntry>();
  readonly killers = new Int32Array(MAX_PLY * 2);
  readonly moveBuffers: number[][] = Array.from({ length: MAX_PLY + 16 }, () => []);
  readonly scoreBuffers: number[][] = Array.from({ length: MAX_PLY + 16 }, () => []);
  /** The game's history length when the search started (repetitions before it count as in the game). */
  constructor(
    readonly pos: Position,
    readonly config: ChessBotConfig,
  ) {}

  private tick(): boolean {
    this.nodes++;
    if (this.canAbort && this.nodes > this.config.nodeBudget) this.aborted = true;
    return this.aborted;
  }

  /** A repetition (once is enough inside the search) or the fifty-move rule: a draw. */
  private isDraw(): boolean {
    const pos = this.pos;
    if (pos.halfmove >= 100) return true;
    const keys = pos.keys;
    const current = keys[keys.length - 1];
    const stop = Math.max(0, keys.length - 1 - pos.halfmove);
    for (let i = keys.length - 3; i >= stop; i -= 2) if (keys[i] === current) return true;
    return false;
  }

  private order(moves: number[], scores: number[], ply: number, ttMove: number) {
    const b = this.pos.board;
    scores.length = moves.length;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      let s = 0;
      if (m === ttMove) s = 1_000_000;
      else {
        const victim = b[(m >> 7) & 0x7f] & 7;
        const promo = (m >> 14) & 7;
        if (victim) s = 100_000 + VALUE[victim] * 10 - VALUE[b[m & 0x7f] & 7] / 10;
        else if (((m >> 17) & 3) === 2) s = 100_000 + 1000;
        else if (promo) s = 90_000 + VALUE[promo];
        else if (m === this.killers[ply * 2]) s = 80_000;
        else if (m === this.killers[ply * 2 + 1]) s = 79_000;
      }
      scores[i] = s;
    }
    // Insertion sort (stable, deterministic), highest first.
    for (let i = 1; i < moves.length; i++) {
      const m = moves[i];
      const s = scores[i];
      let j = i - 1;
      while (j >= 0 && scores[j] < s) {
        moves[j + 1] = moves[j];
        scores[j + 1] = scores[j];
        j--;
      }
      moves[j + 1] = m;
      scores[j + 1] = s;
    }
  }

  quiesce(alpha: number, beta: number, ply: number): number {
    if (this.tick()) return 0;
    const pos = this.pos;
    const standPat = evaluate(pos);
    if (ply >= MAX_PLY) return standPat;
    if (standPat >= beta) return standPat;
    if (standPat > alpha) alpha = standPat;
    const moves = pos.generate((this.moveBuffers[ply].length = 0, this.moveBuffers[ply]), true);
    this.order(moves, this.scoreBuffers[ply], ply, 0);
    for (let i = 0; i < moves.length; i++) {
      pos.make(moves[i]);
      if (pos.leftKingInCheck()) {
        pos.unmake();
        continue;
      }
      const score = -this.quiesce(-beta, -alpha, ply + 1);
      pos.unmake();
      if (this.aborted) return 0;
      if (score >= beta) return score;
      if (score > alpha) alpha = score;
    }
    return alpha;
  }

  negamax(depth: number, alpha: number, beta: number, ply: number): number {
    if (this.tick()) return 0;
    const pos = this.pos;
    if (ply > 0 && this.isDraw()) return 0;
    const inCheck = pos.inCheck();
    if (inCheck && ply < MAX_PLY) depth++; // check extension
    if (depth <= 0 || ply >= MAX_PLY) {
      return this.config.quiescence ? this.quiesce(alpha, beta, ply) : evaluate(pos);
    }
    const key = pos.key();
    const entry = this.tt.get(key);
    let ttMove = 0;
    if (entry) {
      ttMove = entry.move;
      if (ply > 0 && entry.depth >= depth) {
        const score = fromTT(entry.score, ply);
        if (entry.flag === EXACT) return score;
        if (entry.flag === LOWER && score >= beta) return score;
        if (entry.flag === UPPER && score <= alpha) return score;
      }
    }
    const moves = pos.generate((this.moveBuffers[ply].length = 0, this.moveBuffers[ply]));
    this.order(moves, this.scoreBuffers[ply], ply, ttMove);
    const alphaStart = alpha;
    let best = -INF;
    let bestMove = 0;
    let legal = 0;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      pos.make(m);
      if (pos.leftKingInCheck()) {
        pos.unmake();
        continue;
      }
      legal++;
      const score = -this.negamax(depth - 1, -beta, -alpha, ply + 1);
      pos.unmake();
      if (this.aborted) return 0;
      if (score > best) {
        best = score;
        bestMove = m;
      }
      if (score > alpha) alpha = score;
      if (alpha >= beta) {
        if (!pos.board[(m >> 7) & 0x7f] && !((m >> 14) & 7) && this.killers[ply * 2] !== m) {
          this.killers[ply * 2 + 1] = this.killers[ply * 2];
          this.killers[ply * 2] = m;
        }
        break;
      }
    }
    if (legal === 0) return inCheck ? -MATE + ply : 0;
    const flag = best <= alphaStart ? UPPER : best >= beta ? LOWER : EXACT;
    this.tt.set(key, { depth, score: toTT(best, ply), flag, move: bestMove });
    return best;
  }

  /** Searches the root moves (already in the order to try them) to `depth`; the best and its score. */
  root(moves: number[], depth: number): { move: number; score: number } {
    const pos = this.pos;
    let alpha = -INF;
    let best = moves[0];
    for (const m of moves) {
      pos.make(m);
      const score = -this.negamax(depth - 1, -INF, -alpha, 1);
      pos.unmake();
      if (this.aborted) break;
      if (score > alpha) {
        alpha = score;
        best = m;
      }
    }
    return { move: best, score: alpha };
  }
}

function toTT(score: number, ply: number): number {
  if (score > MATE_BOUND) return score + ply;
  if (score < -MATE_BOUND) return score - ply;
  return score;
}
function fromTT(score: number, ply: number): number {
  if (score > MATE_BOUND) return score - ply;
  if (score < -MATE_BOUND) return score + ply;
  return score;
}

/** The seeded random source for one computer move: from the deal's seed and the move number. */
export function botRandom(seed: number, ply: number): () => number {
  return seededRandom(hashString(`yukon3t.games.chess.ai:${seed >>> 0}:${ply}`));
}

export type BotChoice = { move: number; nodes: number; depth: number };

/**
 * The computer's move for the side to move in `pos` (its `keys` hold the game so far, for repetitions), or null when
 * there is no legal move. `ply` is the number of moves already played (with the seed, it picks the random numbers).
 * `pos` is left exactly as it was.
 */
export function chooseBotMove(pos: Position, level: ChessBotLevel, seed: number, ply: number): BotChoice | null {
  const config = CHESS_BOT_LEVELS[level];
  const legal = pos.legalMoves();
  if (legal.length === 0) return null;
  const random = botRandom(seed, ply);
  const moves = shuffled(legal, random);
  if (moves.length === 1) return { move: moves[0], nodes: 0, depth: 0 };

  if (level === "beginner") {
    if (random() < config.blunder) return { move: moves[Math.floor(random() * moves.length)], nodes: 0, depth: 0 };
    const search = new Search(pos, config);
    const scored: { move: number; score: number }[] = [];
    let bestScore = -INF;
    for (const m of moves) {
      pos.make(m);
      // One ply and a static look; mates and stalemates it sees.
      const score = pos.hasLegalMove() ? -evaluate(pos) : pos.inCheck() ? MATE : 0;
      search.nodes++;
      pos.unmake();
      scored.push({ move: m, score });
      if (score > bestScore) bestScore = score;
    }
    const close = scored.filter((s) => s.score >= bestScore - config.window);
    const pick = close[Math.floor(random() * close.length)];
    return { move: pick.move, nodes: search.nodes, depth: 1 };
  }

  const search = new Search(pos, config);
  let order = moves;
  let best = moves[0];
  let completed = 0;
  for (let depth = 1; depth <= config.maxDepth; depth++) {
    search.canAbort = depth > 1; // depth 1 always completes, so there is always a move
    const result = search.root(order, depth);
    if (search.aborted) break;
    best = result.move;
    completed = depth;
    order = [best, ...order.filter((m) => m !== best)];
    if (result.score > MATE_BOUND) break; // a forced mate found: take it
  }
  return { move: best, nodes: search.nodes, depth: completed };
}

/** The computer's move as UCI after the game `uciMoves` (from the start), or null (illegal history / no legal move). */
export function botMoveAfter(uciMoves: readonly string[], level: ChessBotLevel, seed: number): string | null {
  const pos = Position.start();
  for (const uci of uciMoves) {
    const move = findLegalMove(pos, uci);
    if (move === null) return null;
    pos.make(move);
  }
  const choice = chooseBotMove(pos, level, seed, uciMoves.length);
  return choice ? moveToUci(choice.move) : null;
}

export { BLACK, WHITE, KING, KNIGHT, PAWN, QUEEN, ROOK, BISHOP };
export type { Color };
