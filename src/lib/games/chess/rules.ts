// Chess rules on top of the engine (engine.ts), pure and client-safe: a game is its list of moves in UCI notation
// ("e2e4", "e7e8q"), replayed from the start position, exactly like Four in a Row's column list. Used by the board,
// the solo replay (solo.ts) and the shared matches (matches.ts), so the browser and the server decide with the same
// rules. Tests: rules.test.ts, perft.test.ts.
//
// How a game ends (checked after every move, in this order):
// - checkmate (the side to move is in check with no legal move): the other side takes the game;
// - stalemate (not in check, no legal move): a draw;
// - insufficient material (neither side can ever mate: king against king, king and one minor piece against king, or
//   kings with bishops that all stand on squares of one colour): a draw;
// - the fifty-move rule (fifty moves by each side with no pawn move and no capture): a draw;
// - threefold repetition (the same position, same side to move, same castling rights and the same en passant capture
//   actually available, for the third time): a draw.
// Owner decision: these draws end the game at once (no claim button, and no clocks anywhere), the way most online
// play handles them; FIDE's over-the-board rules make the fifty-move rule and threefold repetition a claim.

import {
  BISHOP,
  BLACK,
  KING,
  KNIGHT,
  PAWN,
  Position,
  QUEEN,
  ROOK,
  WHITE,
  FLAG_CASTLE,
  findLegalMove,
  moveFlag,
  moveFrom,
  movePromotion,
  moveTo,
  moveToUci,
  pieceColor,
  pieceType,
  squareFile,
  squareName,
  squareRank,
  type Color,
} from "@/lib/games/chess/engine";

export type ChessEnd = "checkmate" | "stalemate" | "insufficient" | "fifty" | "repetition";

export type ChessStatus =
  | { over: false; check: boolean }
  | { over: true; end: ChessEnd; /** The side that took the game (checkmate only); null for a draw. */ winner: Color | null; check: boolean };

/** The longest game the hub accepts (plies): far beyond any real game, a hard bound on every replay. */
export const CHESS_MAX_PLIES = 600;

/**
 * Most moves the player may make in one solo game against the computer (solo.ts). It bounds the server's replay (one
 * node-budgeted computer search per player move, ~23 ms average at Expert on the dev machine, so ~1.4 s for the
 * longest claim; serverless functions are cut at ~10 s). A game that reaches it without a checkmate ends as a draw
 * (no clear). Kept here, not in solo.ts, so validations.ts needn't import the computer.
 */
export const CHESS_SOLO_MAX_PLAYER_MOVES = 60;

/** UCI move pattern, and a whole game as moves separated by single spaces. */
export const UCI_MOVE_PATTERN = /^[a-h][1-8][a-h][1-8][nbrq]?$/;
export const UCI_LIST_PATTERN = /^([a-h][1-8][a-h][1-8][nbrq]?( [a-h][1-8][a-h][1-8][nbrq]?)*)?$/;

/** A game's move list from its stored text ("" = no moves); null for anything malformed. */
export function parseUciList(text: string): string[] | null {
  if (!UCI_LIST_PATTERN.test(text)) return null;
  return text === "" ? [] : text.split(" ");
}

export function formatUciList(moves: readonly string[]): string {
  return moves.join(" ");
}

/**
 * The repetition key of a position: placement, side to move, castling rights and the en passant square ONLY when an
 * en passant capture is really legal there (FIDE's definition of "the same position").
 */
export function positionKey(pos: Position): string {
  const [placement, side, castling] = pos.fen().split(" ");
  let ep = "-";
  if (pos.ep >= 0) {
    for (const move of pos.legalMoves()) {
      if (moveTo(move) === pos.ep && pieceType(pos.board[moveFrom(move)]) === PAWN) {
        ep = squareName(pos.ep);
        break;
      }
    }
  }
  return `${placement} ${side} ${castling} ${ep}`;
}

/** Whether neither side has enough material left to ever checkmate. */
export function insufficientMaterial(pos: Position): boolean {
  let minors = 0;
  let knights = 0;
  const bishopSquareColors = new Set<number>();
  for (let sq = 0; sq < 128; sq++) {
    if (sq & 0x88) continue;
    const p = pos.board[sq];
    if (!p) continue;
    const type = pieceType(p);
    if (type === KING) continue;
    if (type === PAWN || type === ROOK || type === QUEEN) return false;
    minors++;
    if (type === KNIGHT) knights++;
    else bishopSquareColors.add((squareFile(sq) + squareRank(sq)) & 1);
  }
  if (minors <= 1) return true; // K v K, K+minor v K
  // Any number of bishops, no knights, all on squares of one colour: no mate is possible.
  return knights === 0 && bishopSquareColors.size === 1;
}

/** How the game stands now, given how often each position (positionKey) has occurred, this one included. */
export function chessStatus(pos: Position, repetitions: ReadonlyMap<string, number>, key: string): ChessStatus {
  const check = pos.inCheck();
  if (!pos.hasLegalMove()) {
    return check
      ? { over: true, end: "checkmate", winner: (pos.turn ^ 1) as Color, check }
      : { over: true, end: "stalemate", winner: null, check };
  }
  if (insufficientMaterial(pos)) return { over: true, end: "insufficient", winner: null, check };
  if (pos.halfmove >= 100) return { over: true, end: "fifty", winner: null, check };
  if ((repetitions.get(key) ?? 0) >= 3) return { over: true, end: "repetition", winner: null, check };
  return { over: false, check };
}

const SAN_LETTER = ["", "", "N", "B", "R", "Q", "K"];

/** A legal move in Standard Algebraic Notation ("Nf3", "exd5", "e8=Q+", "O-O", "Qh4#"), from the position before it. */
export function moveToSan(pos: Position, move: number): string {
  const from = moveFrom(move);
  const to = moveTo(move);
  const piece = pos.board[from];
  const type = pieceType(piece);
  let san: string;
  if (moveFlag(move) === FLAG_CASTLE) {
    san = to > from ? "O-O" : "O-O-O";
  } else {
    const capture = pos.board[to] !== 0 || moveFlag(move) === 2;
    if (type === PAWN) {
      san = (capture ? `${"abcdefgh"[squareFile(from)]}x` : "") + squareName(to);
      const promotion = movePromotion(move);
      if (promotion) san += `=${SAN_LETTER[promotion]}`;
    } else {
      // Disambiguation: another piece of the same kind that could also go there.
      const others = pos
        .legalMoves()
        .filter((m) => m !== move && moveTo(m) === to && pieceType(pos.board[moveFrom(m)]) === type)
        .map(moveFrom);
      let qualifier = "";
      if (others.length > 0) {
        const sameFile = others.some((sq) => squareFile(sq) === squareFile(from));
        const sameRank = others.some((sq) => squareRank(sq) === squareRank(from));
        if (!sameFile) qualifier = "abcdefgh"[squareFile(from)];
        else if (!sameRank) qualifier = String(squareRank(from) + 1);
        else qualifier = squareName(from);
      }
      san = SAN_LETTER[type] + qualifier + (capture ? "x" : "") + squareName(to);
    }
  }
  pos.make(move);
  const check = pos.inCheck();
  const mate = check && !pos.hasLegalMove();
  pos.unmake();
  return san + (mate ? "#" : check ? "+" : "");
}

export type CapturedPieces = { white: number[]; black: number[] };

/** One played move as the board and the move list show it. */
export type PlayedMove = {
  uci: string;
  san: string;
  color: Color;
  /** The piece that moved (its type), and what it captured (0 for nothing). */
  piece: number;
  captured: number;
  from: number;
  to: number;
  promotion: number;
  castle: "king" | "queen" | null;
};

/** A game replayed: the position now, every move played, what each side has captured, and how it stands. */
export type ChessGame = {
  position: Position;
  moves: PlayedMove[];
  /** Pieces each side has taken (types, in the order taken): `white` = taken BY white. */
  captured: CapturedPieces;
  status: ChessStatus;
  repetitions: Map<string, number>;
  lastKey: string;
};

export function newChessGame(): ChessGame {
  const position = Position.start();
  const key = positionKey(position);
  return {
    position,
    moves: [],
    captured: { white: [], black: [] },
    status: { over: false, check: false },
    repetitions: new Map([[key, 1]]),
    lastKey: key,
  };
}

/**
 * Plays one legal move (UCI) on `game`, in place, and returns the move as played; null (and nothing changed) when the
 * game is over, the text isn't a move, or the move isn't legal.
 */
export function playUci(game: ChessGame, uci: string): PlayedMove | null {
  if (game.status.over || game.moves.length >= CHESS_MAX_PLIES) return null;
  const pos = game.position;
  const move = findLegalMove(pos, uci);
  if (move === null) return null;
  const from = moveFrom(move);
  const to = moveTo(move);
  const color = pos.turn;
  const piece = pieceType(pos.board[from]);
  const san = moveToSan(pos, move);
  pos.make(move);
  const captured = pieceType(pos.lastCaptured());
  const played: PlayedMove = {
    uci: moveToUci(move),
    san,
    color,
    piece,
    captured,
    from,
    to,
    promotion: movePromotion(move),
    castle: moveFlag(move) === FLAG_CASTLE ? (to > from ? "king" : "queen") : null,
  };
  game.moves.push(played);
  if (captured) (color === WHITE ? game.captured.white : game.captured.black).push(captured);
  const key = positionKey(pos);
  game.repetitions.set(key, (game.repetitions.get(key) ?? 0) + 1);
  game.lastKey = key;
  game.status = chessStatus(pos, game.repetitions, key);
  return played;
}

/** Replays a whole move list from the start; null when any move is illegal (or comes after the end). */
export function replayChess(moves: readonly string[]): ChessGame | null {
  if (moves.length > CHESS_MAX_PLIES) return null;
  const game = newChessGame();
  for (const uci of moves) if (!playUci(game, uci)) return null;
  return game;
}

/** The side to move in a game of `plies` moves: White first. */
export function colorToMove(plies: number): Color {
  return (plies % 2 === 0 ? WHITE : BLACK) as Color;
}

/** The legal moves of the side to move, as UCI, grouped by the square they start from (the board's hints). */
export function legalMovesByFrom(pos: Position): Map<number, { to: number; uci: string; promotion: number }[]> {
  const out = new Map<number, { to: number; uci: string; promotion: number }[]>();
  for (const move of pos.legalMoves()) {
    const from = moveFrom(move);
    const list = out.get(from) ?? [];
    list.push({ to: moveTo(move), uci: moveToUci(move), promotion: movePromotion(move) });
    out.set(from, list);
  }
  return out;
}

/**
 * The legal move a typed text names, as UCI: "e2e4", "e2-e4", "E2E4", "e7e8q", "e7e8=Q", or SAN ("Nf3", "exd5",
 * "O-O", "0-0-0", "e8=Q+"); null when it names no legal move, or more than one. The board's typed-move form.
 */
export function matchTypedMove(pos: Position, text: string): string | null {
  const legal = pos.legalMoves();
  const compact = text.trim().replace(/[\s-]/g, "").replace("=", "").toLowerCase();
  for (const move of legal) if (moveToUci(move) === compact) return moveToUci(move);
  const san = text.trim().replace(/[+#!?]+$/, "").replace(/0/g, "O");
  if (!san) return null;
  const found = legal.filter((move) => moveToSan(pos, move).replace(/[+#]$/, "") === san);
  return found.length === 1 ? moveToUci(found[0]) : null;
}

/** The piece on a square, as {color, type}, or null. */
export function pieceAt(pos: Position, sq: number): { color: Color; type: number } | null {
  const p = pos.board[sq];
  return p ? { color: pieceColor(p), type: pieceType(p) } : null;
}

export { BISHOP, BLACK, KING, KNIGHT, PAWN, QUEEN, ROOK, WHITE };
