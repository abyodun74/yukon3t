// Chess for the Games hub (Phase 4): the position, move generation and make/unmake, pure, deterministic TypeScript with
// no dependencies (an own engine, not Stockfish: owner decision, see CLAUDE.md). Rules on top of it (SAN, game end,
// replay) are rules.ts; the computer opponent is bot.ts. This file is ALSO compiled into the static worker
// public/games/chess-worker.js by scripts/build-chess-worker.mjs (chess-worker.test.ts fails if the two drift), so it
// must stay free of imports other than the other chess files and seeded.ts.
//
// Representation: a 0x88 board (128 squares, square = rank * 16 + file, a1 = 0, h8 = 0x77; `sq & 0x88` is off the
// board). A piece is its colour bit (WHITE 0 / BLACK 8) OR its type (PAWN 1 .. KING 6), 0 = empty. A move is one
// integer: from (7 bits) | to << 7 | promotion type << 14 | flag << 17 (FLAG_DOUBLE a pawn's two-square step,
// FLAG_EP an en passant capture, FLAG_CASTLE a castling king move). Legality is checked by making a pseudo-legal move
// and asking whether the mover's king is attacked; castling also refuses a king that is in check or passes over an
// attacked square. Zobrist keys (two 32-bit halves from the shared seeded generator, so the same everywhere) are kept
// incrementally for the computer's search and its repetition checks; the exact rule-level repetition key is
// positionKey in rules.ts. Verified by perft against known node counts (perft.test.ts).

import { seededRandom } from "@/lib/games/seeded";

export const WHITE = 0;
export const BLACK = 1;
export type Color = 0 | 1;

export const PAWN = 1;
export const KNIGHT = 2;
export const BISHOP = 3;
export const ROOK = 4;
export const QUEEN = 5;
export const KING = 6;
export type PieceType = 1 | 2 | 3 | 4 | 5 | 6;

/** The colour bit of a black piece. */
export const BLACK_BIT = 8;

export const FLAG_NONE = 0;
export const FLAG_DOUBLE = 1;
export const FLAG_EP = 2;
export const FLAG_CASTLE = 3;

export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

const CASTLE_WK = 1;
const CASTLE_WQ = 2;
const CASTLE_BK = 4;
const CASTLE_BQ = 8;

const KNIGHT_STEPS = [33, 31, 18, 14, -33, -31, -18, -14];
const KING_STEPS = [1, -1, 16, -16, 17, 15, -17, -15];
const DIAGONALS = [17, 15, -17, -15];
const ORTHOGONALS = [16, -16, 1, -1];

/** Castling rights kept after a move touches a square (a king's or rook's home square loses its rights). */
const CASTLE_KEEP = new Int8Array(128).fill(15);
CASTLE_KEEP[0x00] = 15 & ~CASTLE_WQ;
CASTLE_KEEP[0x07] = 15 & ~CASTLE_WK;
CASTLE_KEEP[0x04] = 15 & ~(CASTLE_WK | CASTLE_WQ);
CASTLE_KEEP[0x70] = 15 & ~CASTLE_BQ;
CASTLE_KEEP[0x77] = 15 & ~CASTLE_BK;
CASTLE_KEEP[0x74] = 15 & ~(CASTLE_BK | CASTLE_BQ);

export function pieceType(piece: number): number {
  return piece & 7;
}
export function pieceColor(piece: number): Color {
  return (piece & BLACK_BIT ? BLACK : WHITE) as Color;
}
export function makePiece(color: Color, type: number): number {
  return (color === BLACK ? BLACK_BIT : 0) | type;
}

export function moveFrom(move: number): number {
  return move & 0x7f;
}
export function moveTo(move: number): number {
  return (move >> 7) & 0x7f;
}
export function movePromotion(move: number): number {
  return (move >> 14) & 7;
}
export function moveFlag(move: number): number {
  return (move >> 17) & 3;
}
export function encodeMove(from: number, to: number, promotion = 0, flag = FLAG_NONE): number {
  return from | (to << 7) | (promotion << 14) | (flag << 17);
}

export function squareFile(sq: number): number {
  return sq & 7;
}
export function squareRank(sq: number): number {
  return sq >> 4;
}
export function squareOf(file: number, rank: number): number {
  return rank * 16 + file;
}
export function onBoard(sq: number): boolean {
  return sq >= 0 && sq < 128 && (sq & 0x88) === 0;
}
/** "e4" for a 0x88 square. */
export function squareName(sq: number): string {
  return "abcdefgh"[sq & 7] + String((sq >> 4) + 1);
}
/** The 0x88 square of "e4", or -1. */
export function parseSquare(name: string): number {
  if (!/^[a-h][1-8]$/.test(name)) return -1;
  return squareOf(name.charCodeAt(0) - 97, name.charCodeAt(1) - 49);
}

// ---------- Zobrist keys: fixed, from the shared seeded generator ----------

const ZOBRIST_SEED = 0x5eed_c4e5;
const Z_PIECE_HI = new Int32Array(16 * 128);
const Z_PIECE_LO = new Int32Array(16 * 128);
const Z_CASTLE_HI = new Int32Array(16);
const Z_CASTLE_LO = new Int32Array(16);
const Z_EP_HI = new Int32Array(8);
const Z_EP_LO = new Int32Array(8);
let Z_SIDE_HI = 0;
let Z_SIDE_LO = 0;
{
  const random = seededRandom(ZOBRIST_SEED);
  const next = () => (Math.floor(random() * 4294967296) | 0);
  for (let i = 0; i < Z_PIECE_HI.length; i++) {
    Z_PIECE_HI[i] = next();
    Z_PIECE_LO[i] = next();
  }
  for (let i = 0; i < 16; i++) {
    Z_CASTLE_HI[i] = next();
    Z_CASTLE_LO[i] = next();
  }
  for (let i = 0; i < 8; i++) {
    Z_EP_HI[i] = next();
    Z_EP_LO[i] = next();
  }
  Z_SIDE_HI = next();
  Z_SIDE_LO = next();
}

/** A 53-bit number from the two halves (safe as a Map key and for ===). */
export function combineKey(hi: number, lo: number): number {
  return (hi & 0x1fffff) * 4294967296 + (lo >>> 0);
}

// ---------- The position ----------

export class Position {
  board = new Int8Array(128);
  turn: Color = WHITE;
  castling = 0;
  /** The square a pawn may capture onto en passant, or -1. */
  ep = -1;
  halfmove = 0;
  fullmove = 1;
  kings: [number, number] = [-1, -1];
  hashHi = 0;
  hashLo = 0;
  /** Zobrist keys (combineKey) of every position so far, this one last: what the search checks repetitions against. */
  keys: number[] = [];

  private undoMove: number[] = [];
  private undoCaptured: number[] = [];
  private undoCastling: number[] = [];
  private undoEp: number[] = [];
  private undoHalfmove: number[] = [];
  private undoHashHi: number[] = [];
  private undoHashLo: number[] = [];

  static fromFen(fen: string): Position | null {
    const pos = new Position();
    return pos.loadFen(fen) ? pos : null;
  }

  static start(): Position {
    return Position.fromFen(START_FEN)!;
  }

  private loadFen(fen: string): boolean {
    const parts = fen.trim().split(/\s+/);
    if (parts.length < 4) return false;
    const [placement, side, castling, ep, half = "0", full = "1"] = parts;
    const ranks = placement.split("/");
    if (ranks.length !== 8) return false;
    const kingsSeen = [0, 0];
    for (let r = 0; r < 8; r++) {
      let file = 0;
      const rank = 7 - r;
      for (const ch of ranks[r]) {
        if (/[1-8]/.test(ch)) {
          file += Number(ch);
          continue;
        }
        const type = "pnbrqk".indexOf(ch.toLowerCase()) + 1;
        if (type === 0 || file > 7) return false;
        const color: Color = ch === ch.toLowerCase() ? BLACK : WHITE;
        const sq = squareOf(file, rank);
        this.board[sq] = makePiece(color, type);
        if (type === KING) {
          this.kings[color] = sq;
          kingsSeen[color]++;
        }
        file++;
      }
      if (file !== 8) return false;
    }
    if (kingsSeen[0] !== 1 || kingsSeen[1] !== 1) return false;
    if (side !== "w" && side !== "b") return false;
    this.turn = side === "w" ? WHITE : BLACK;
    if (!/^(-|K?Q?k?q?)$/.test(castling) || castling === "") return false;
    this.castling =
      (castling.includes("K") ? CASTLE_WK : 0) |
      (castling.includes("Q") ? CASTLE_WQ : 0) |
      (castling.includes("k") ? CASTLE_BK : 0) |
      (castling.includes("q") ? CASTLE_BQ : 0);
    if (ep === "-") this.ep = -1;
    else {
      const sq = parseSquare(ep);
      if (sq < 0) return false;
      this.ep = sq;
    }
    this.halfmove = Number(half);
    this.fullmove = Number(full);
    if (!Number.isInteger(this.halfmove) || this.halfmove < 0 || !Number.isInteger(this.fullmove) || this.fullmove < 1) {
      return false;
    }
    this.computeHash();
    this.keys = [combineKey(this.hashHi, this.hashLo)];
    return true;
  }

  private computeHash() {
    let hi = 0;
    let lo = 0;
    for (let sq = 0; sq < 128; sq++) {
      if (sq & 0x88) continue;
      const p = this.board[sq];
      if (p) {
        hi ^= Z_PIECE_HI[p * 128 + sq];
        lo ^= Z_PIECE_LO[p * 128 + sq];
      }
    }
    hi ^= Z_CASTLE_HI[this.castling];
    lo ^= Z_CASTLE_LO[this.castling];
    if (this.ep >= 0) {
      hi ^= Z_EP_HI[this.ep & 7];
      lo ^= Z_EP_LO[this.ep & 7];
    }
    if (this.turn === BLACK) {
      hi ^= Z_SIDE_HI;
      lo ^= Z_SIDE_LO;
    }
    this.hashHi = hi;
    this.hashLo = lo;
  }

  /** The current Zobrist key (combineKey). */
  key(): number {
    return combineKey(this.hashHi, this.hashLo);
  }

  fen(): string {
    const rows: string[] = [];
    for (let rank = 7; rank >= 0; rank--) {
      let row = "";
      let empty = 0;
      for (let file = 0; file < 8; file++) {
        const p = this.board[squareOf(file, rank)];
        if (!p) {
          empty++;
          continue;
        }
        if (empty) row += String(empty);
        empty = 0;
        const letter = " pnbrqk"[p & 7];
        row += p & BLACK_BIT ? letter : letter.toUpperCase();
      }
      if (empty) row += String(empty);
      rows.push(row);
    }
    const castling =
      (this.castling & CASTLE_WK ? "K" : "") +
      (this.castling & CASTLE_WQ ? "Q" : "") +
      (this.castling & CASTLE_BK ? "k" : "") +
      (this.castling & CASTLE_BQ ? "q" : "");
    return `${rows.join("/")} ${this.turn === WHITE ? "w" : "b"} ${castling || "-"} ${
      this.ep >= 0 ? squareName(this.ep) : "-"
    } ${this.halfmove} ${this.fullmove}`;
  }

  clone(): Position {
    const p = Position.fromFen(this.fen())!;
    p.keys = [...this.keys];
    return p;
  }

  /** Whether `sq` is attacked by any piece of `by`. */
  isAttacked(sq: number, by: Color): boolean {
    const b = this.board;
    const colorBit = by === BLACK ? BLACK_BIT : 0;
    // Pawns: a white pawn on sq-15 / sq-17 attacks sq; a black pawn on sq+15 / sq+17.
    const pawn = colorBit | PAWN;
    if (by === WHITE) {
      let s = sq - 15;
      if (!(s & 0x88) && s >= 0 && b[s] === pawn) return true;
      s = sq - 17;
      if (!(s & 0x88) && s >= 0 && b[s] === pawn) return true;
    } else {
      let s = sq + 15;
      if (!(s & 0x88) && s < 128 && b[s] === pawn) return true;
      s = sq + 17;
      if (!(s & 0x88) && s < 128 && b[s] === pawn) return true;
    }
    const knight = colorBit | KNIGHT;
    for (let i = 0; i < 8; i++) {
      const s = sq + KNIGHT_STEPS[i];
      if (s >= 0 && s < 128 && !(s & 0x88) && b[s] === knight) return true;
    }
    const king = colorBit | KING;
    for (let i = 0; i < 8; i++) {
      const s = sq + KING_STEPS[i];
      if (s >= 0 && s < 128 && !(s & 0x88) && b[s] === king) return true;
    }
    const bishop = colorBit | BISHOP;
    const rook = colorBit | ROOK;
    const queen = colorBit | QUEEN;
    for (let i = 0; i < 4; i++) {
      const step = DIAGONALS[i];
      let s = sq + step;
      while (s >= 0 && s < 128 && !(s & 0x88)) {
        const p = b[s];
        if (p) {
          if (p === bishop || p === queen) return true;
          break;
        }
        s += step;
      }
    }
    for (let i = 0; i < 4; i++) {
      const step = ORTHOGONALS[i];
      let s = sq + step;
      while (s >= 0 && s < 128 && !(s & 0x88)) {
        const p = b[s];
        if (p) {
          if (p === rook || p === queen) return true;
          break;
        }
        s += step;
      }
    }
    return false;
  }

  /** Whether the side to move is in check. */
  inCheck(): boolean {
    return this.isAttacked(this.kings[this.turn], (this.turn ^ 1) as Color);
  }

  /**
   * Appends every pseudo-legal move of the side to move to `out` (legal except that the mover's own king may be left in
   * check; castling is already fully checked). With `capturesOnly`, only captures and promotions (the search's
   * quiescence). Returns `out`.
   */
  generate(out: number[], capturesOnly = false): number[] {
    const b = this.board;
    const us = this.turn;
    const them = (us ^ 1) as Color;
    const usBit = us === BLACK ? BLACK_BIT : 0;
    for (let sq = 0; sq < 128; sq++) {
      if (sq & 0x88) {
        sq += 7;
        continue;
      }
      const p = b[sq];
      if (!p || (p & BLACK_BIT) !== usBit) continue;
      const type = p & 7;
      if (type === PAWN) {
        const dir = us === WHITE ? 16 : -16;
        const startRank = us === WHITE ? 1 : 6;
        const lastRank = us === WHITE ? 7 : 0;
        const one = sq + dir;
        if (!(one & 0x88) && !b[one]) {
          if (one >> 4 === lastRank) {
            out.push(encodeMove(sq, one, QUEEN), encodeMove(sq, one, ROOK), encodeMove(sq, one, BISHOP), encodeMove(sq, one, KNIGHT));
          } else if (!capturesOnly) {
            out.push(encodeMove(sq, one));
            const two = one + dir;
            if (sq >> 4 === startRank && !b[two]) out.push(encodeMove(sq, two, 0, FLAG_DOUBLE));
          }
        }
        for (let k = 0; k < 2; k++) {
          const to = sq + dir + (k === 0 ? -1 : 1);
          if (to & 0x88 || to < 0 || to >= 128) continue;
          const target = b[to];
          if (target && (target & BLACK_BIT) !== usBit) {
            if (to >> 4 === lastRank) {
              out.push(encodeMove(sq, to, QUEEN), encodeMove(sq, to, ROOK), encodeMove(sq, to, BISHOP), encodeMove(sq, to, KNIGHT));
            } else out.push(encodeMove(sq, to));
          } else if (to === this.ep) {
            out.push(encodeMove(sq, to, 0, FLAG_EP));
          }
        }
        continue;
      }
      if (type === KNIGHT || type === KING) {
        const steps = type === KNIGHT ? KNIGHT_STEPS : KING_STEPS;
        for (let i = 0; i < 8; i++) {
          const to = sq + steps[i];
          if (to < 0 || to >= 128 || to & 0x88) continue;
          const target = b[to];
          if (!target) {
            if (!capturesOnly) out.push(encodeMove(sq, to));
          } else if ((target & BLACK_BIT) !== usBit) out.push(encodeMove(sq, to));
        }
        if (type === KING && !capturesOnly) this.generateCastles(out, sq, us, them);
        continue;
      }
      const diagonal = type === BISHOP || type === QUEEN;
      const orthogonal = type === ROOK || type === QUEEN;
      for (let i = 0; i < 8; i++) {
        if (i < 4 ? !diagonal : !orthogonal) continue;
        const step = i < 4 ? DIAGONALS[i] : ORTHOGONALS[i - 4];
        let to = sq + step;
        while (to >= 0 && to < 128 && !(to & 0x88)) {
          const target = b[to];
          if (!target) {
            if (!capturesOnly) out.push(encodeMove(sq, to));
          } else {
            if ((target & BLACK_BIT) !== usBit) out.push(encodeMove(sq, to));
            break;
          }
          to += step;
        }
      }
    }
    return out;
  }

  private generateCastles(out: number[], kingSq: number, us: Color, them: Color) {
    const b = this.board;
    const home = us === WHITE ? 0x04 : 0x74;
    if (kingSq !== home) return;
    const kingSide = us === WHITE ? CASTLE_WK : CASTLE_BK;
    const queenSide = us === WHITE ? CASTLE_WQ : CASTLE_BQ;
    if (!(this.castling & (kingSide | queenSide))) return;
    if (this.isAttacked(home, them)) return; // never out of check
    const rook = makePiece(us, ROOK);
    if (this.castling & kingSide && !b[home + 1] && !b[home + 2] && b[home + 3] === rook) {
      // The king may not pass over or land on an attacked square.
      if (!this.isAttacked(home + 1, them) && !this.isAttacked(home + 2, them)) {
        out.push(encodeMove(home, home + 2, 0, FLAG_CASTLE));
      }
    }
    if (this.castling & queenSide && !b[home - 1] && !b[home - 2] && !b[home - 3] && b[home - 4] === rook) {
      // b1/b8 only has to be empty: the king never crosses it.
      if (!this.isAttacked(home - 1, them) && !this.isAttacked(home - 2, them)) {
        out.push(encodeMove(home, home - 2, 0, FLAG_CASTLE));
      }
    }
  }

  private place(sq: number, piece: number) {
    this.board[sq] = piece;
    this.hashHi ^= Z_PIECE_HI[piece * 128 + sq];
    this.hashLo ^= Z_PIECE_LO[piece * 128 + sq];
  }

  private lift(sq: number) {
    const piece = this.board[sq];
    this.board[sq] = 0;
    this.hashHi ^= Z_PIECE_HI[piece * 128 + sq];
    this.hashLo ^= Z_PIECE_LO[piece * 128 + sq];
  }

  /** Plays a (pseudo-legal) move. Always pair with unmake(). */
  make(move: number): void {
    const from = move & 0x7f;
    const to = (move >> 7) & 0x7f;
    const promotion = (move >> 14) & 7;
    const flag = (move >> 17) & 3;
    const b = this.board;
    const piece = b[from];
    const us = this.turn;
    let captured = b[to];

    this.undoMove.push(move);
    this.undoCastling.push(this.castling);
    this.undoEp.push(this.ep);
    this.undoHalfmove.push(this.halfmove);
    this.undoHashHi.push(this.hashHi);
    this.undoHashLo.push(this.hashLo);

    if (flag === FLAG_EP) {
      const capSq = to + (us === WHITE ? -16 : 16);
      captured = b[capSq];
      this.lift(capSq);
    } else if (captured) {
      this.lift(to);
    }
    this.undoCaptured.push(captured);

    this.lift(from);
    this.place(to, promotion ? (piece & BLACK_BIT) | promotion : piece);
    if ((piece & 7) === KING) this.kings[us] = to;
    if (flag === FLAG_CASTLE) {
      if (to > from) {
        this.lift(from + 3);
        this.place(from + 1, makePiece(us, ROOK));
      } else {
        this.lift(from - 4);
        this.place(from - 1, makePiece(us, ROOK));
      }
    }

    this.hashHi ^= Z_CASTLE_HI[this.castling];
    this.hashLo ^= Z_CASTLE_LO[this.castling];
    this.castling &= CASTLE_KEEP[from] & CASTLE_KEEP[to];
    this.hashHi ^= Z_CASTLE_HI[this.castling];
    this.hashLo ^= Z_CASTLE_LO[this.castling];

    if (this.ep >= 0) {
      this.hashHi ^= Z_EP_HI[this.ep & 7];
      this.hashLo ^= Z_EP_LO[this.ep & 7];
    }
    this.ep = flag === FLAG_DOUBLE ? (from + to) >> 1 : -1;
    if (this.ep >= 0) {
      this.hashHi ^= Z_EP_HI[this.ep & 7];
      this.hashLo ^= Z_EP_LO[this.ep & 7];
    }

    this.halfmove = (piece & 7) === PAWN || captured ? 0 : this.halfmove + 1;
    if (us === BLACK) this.fullmove++;
    this.turn = (us ^ 1) as Color;
    this.hashHi ^= Z_SIDE_HI;
    this.hashLo ^= Z_SIDE_LO;
    this.keys.push(combineKey(this.hashHi, this.hashLo));
  }

  /** Takes back the last make(). */
  unmake(): void {
    const move = this.undoMove.pop()!;
    const captured = this.undoCaptured.pop()!;
    const from = move & 0x7f;
    const to = (move >> 7) & 0x7f;
    const promotion = (move >> 14) & 7;
    const flag = (move >> 17) & 3;
    const b = this.board;
    this.turn = (this.turn ^ 1) as Color;
    const us = this.turn;
    if (us === BLACK) this.fullmove--;
    const moved = b[to];
    b[from] = promotion ? makePiece(us, PAWN) : moved;
    b[to] = 0;
    if ((moved & 7) === KING) this.kings[us] = from;
    if (flag === FLAG_EP) {
      b[to + (us === WHITE ? -16 : 16)] = captured;
    } else if (captured) {
      b[to] = captured;
    }
    if (flag === FLAG_CASTLE) {
      if (to > from) {
        b[from + 1] = 0;
        b[from + 3] = makePiece(us, ROOK);
      } else {
        b[from - 1] = 0;
        b[from - 4] = makePiece(us, ROOK);
      }
    }
    this.castling = this.undoCastling.pop()!;
    this.ep = this.undoEp.pop()!;
    this.halfmove = this.undoHalfmove.pop()!;
    this.hashHi = this.undoHashHi.pop()!;
    this.hashLo = this.undoHashLo.pop()!;
    this.keys.pop();
  }

  /** The piece captured by the last make() (0 for none). */
  lastCaptured(): number {
    return this.undoCaptured[this.undoCaptured.length - 1] ?? 0;
  }

  /** Whether the side that just moved left its own king attacked (call right after make()). */
  leftKingInCheck(): boolean {
    const mover = (this.turn ^ 1) as Color;
    return this.isAttacked(this.kings[mover], this.turn);
  }

  /** Every legal move of the side to move. */
  legalMoves(): number[] {
    const pseudo = this.generate([]);
    const out: number[] = [];
    for (const move of pseudo) {
      this.make(move);
      if (!this.leftKingInCheck()) out.push(move);
      this.unmake();
    }
    return out;
  }

  /** Whether the side to move has at least one legal move (stops at the first). */
  hasLegalMove(): boolean {
    const pseudo = this.generate([]);
    for (const move of pseudo) {
      this.make(move);
      const ok = !this.leftKingInCheck();
      this.unmake();
      if (ok) return true;
    }
    return false;
  }
}

/** Leaf nodes of the legal move tree `depth` plies deep (the standard move-generator check). */
export function perft(pos: Position, depth: number): number {
  if (depth === 0) return 1;
  const moves = pos.generate([]);
  let nodes = 0;
  for (const move of moves) {
    pos.make(move);
    if (!pos.leftKingInCheck()) nodes += depth === 1 ? 1 : perft(pos, depth - 1);
    pos.unmake();
  }
  return nodes;
}

/** "e2e4", "e7e8q": a move in UCI notation. */
export function moveToUci(move: number): string {
  const promotion = movePromotion(move);
  return squareName(moveFrom(move)) + squareName(moveTo(move)) + (promotion ? " pnbrqk"[promotion] : "");
}

/** The legal move `uci` names in `pos`, or null (not a well-formed UCI move, or not legal here). */
export function findLegalMove(pos: Position, uci: string): number | null {
  if (!/^[a-h][1-8][a-h][1-8][nbrq]?$/.test(uci)) return null;
  for (const move of pos.legalMoves()) if (moveToUci(move) === uci) return move;
  return null;
}
