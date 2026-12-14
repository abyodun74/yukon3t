// Jigsaw (Games hub Phase 9), pure and client-safe: the rules the board, the solo check (actions/games.ts) and the saved
// game on this device all use, so a game replayed on the server is exactly the game a browser showed. A deal is a
// picture cut into a grid of interlocking pieces (cols x rows, JIGSAW_LEVELS); the pieces start shuffled in a tray and
// the player puts them on the board one at a time. A piece put on its own space stays there (it "snaps in"); put on any
// other empty space it doesn't fit and goes back to the tray (the try still counts as a placement, so the move count
// the player sees is honest). The game is finished when every piece is in its own space; nothing can be placed after
// that. A whole game is its ordered list of placements (piece -> space), so the server replays it from the deal's seed
// (which piece belongs where, and the picture, come from the seed alone: src/lib/games/deals.ts) and accepts only a legal
// list that ends with every piece in place.
//
// Levels (owner brief, kept after a fit check on a 320 px wide phone): Beginner 3 x 3 (9 pieces), Intermediate 4 columns
// x 5 rows (20), Expert 6 columns x 8 rows (48). The boards are portrait (fewer columns than rows) so that even Expert's
// spaces stay about 48 px wide on the narrowest phones; 8 columns would have made them under 40 px.
// Pieces are numbered by where they sit in the tray (piece 0 is the first one dealt), never by their space: which space
// a piece belongs to is a seeded permutation of the deal, so a list of placements only makes sense for its own deal.
// Nothing here knows about time (no clocks). Tests: rules.test.ts.

import { seededRandom, shuffled, hashString } from "@/lib/games/seeded";
import type { GameDifficulty } from "@/lib/games/progress";

export type JigsawLevel = { readonly cols: number; readonly rows: number };

export const JIGSAW_LEVELS: Readonly<Record<GameDifficulty, JigsawLevel>> = {
  beginner: { cols: 3, rows: 3 },
  intermediate: { cols: 4, rows: 5 },
  expert: { cols: 6, rows: 8 },
};

/** The most pieces any level has (Expert, 48). */
export const JIGSAW_MAX_PIECES = 48;

/**
 * The longest list of placements a game may have: every piece tried in every space would be far less likely than this,
 * and replaying even this many is a few thousand array writes. Wrong tries beyond it end nothing: the board simply
 * refuses more placements (and the Zod schema refuses a longer list).
 */
export const JIGSAW_MAX_PLACEMENTS = 2000;

/** One placement = two characters (the piece, then the space), each one of these 62 (enough for 48). */
export const JIGSAW_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const JIGSAW_PLACEMENTS_PATTERN = /^(?:[0-9a-zA-Z]{2}){0,2000}$/;

export type Placement = { piece: number; slot: number };

/** A deal: its board, which space each piece belongs to, and the shape of every inner edge. */
export type JigsawDeal = {
  level: GameDifficulty;
  cols: number;
  rows: number;
  /** slotOfPiece[piece] = the space piece `piece` belongs to (a seeded permutation). */
  slotOfPiece: readonly number[];
  /**
   * The tab on each inner edge, +1 or -1: `across[r * (cols - 1) + c]` is the edge between (r, c) and (r, c + 1), +1 = the
   * left piece's tab sticks out to the right; `down[r * cols + c]` is the edge between (r, c) and (r + 1, c), +1 = the
   * upper piece's tab sticks out downwards.
   */
  across: readonly (1 | -1)[];
  down: readonly (1 | -1)[];
};

export function pieceCount(level: GameDifficulty): number {
  const { cols, rows } = JIGSAW_LEVELS[level];
  return cols * rows;
}

/** The deal of `level` with `seed` (the same everywhere). */
export function jigsawDeal(level: GameDifficulty, seed: number): JigsawDeal {
  const { cols, rows } = JIGSAW_LEVELS[level];
  const n = cols * rows;
  const random = seededRandom(hashString(`yukon3t.games.jigsaw.cut:${seed >>> 0}:${level}`));
  // Reshuffle until no piece sits in the tray at its own space's number (purely cosmetic: a tray never looks solved).
  let slotOfPiece = shuffled(
    Array.from({ length: n }, (_, i) => i),
    random,
  );
  for (let tries = 0; tries < 8 && slotOfPiece.some((slot, piece) => slot === piece); tries++) {
    slotOfPiece = shuffled(slotOfPiece, random);
  }
  // Still one left (rare): swap each with the next piece, which never makes a new one.
  for (let piece = 0; piece < n; piece++) {
    if (slotOfPiece[piece] !== piece) continue;
    const other = (piece + 1) % n;
    [slotOfPiece[piece], slotOfPiece[other]] = [slotOfPiece[other], slotOfPiece[piece]];
  }
  const tab = (): 1 | -1 => (random() < 0.5 ? 1 : -1);
  const across = Array.from({ length: rows * (cols - 1) }, tab);
  const down = Array.from({ length: (rows - 1) * cols }, tab);
  return { level, cols, rows, slotOfPiece, across, down };
}

/** Where space `slot` is on the board. */
export function slotPosition(deal: Pick<JigsawDeal, "cols">, slot: number): { row: number; col: number } {
  return { row: Math.floor(slot / deal.cols), col: slot % deal.cols };
}

/** A space on the outer edge of the board (a corner counts as an edge too). */
export function isEdgeSlot(deal: Pick<JigsawDeal, "cols" | "rows">, slot: number): boolean {
  const { row, col } = slotPosition(deal, slot);
  return row === 0 || col === 0 || row === deal.rows - 1 || col === deal.cols - 1;
}

export function isCornerSlot(deal: Pick<JigsawDeal, "cols" | "rows">, slot: number): boolean {
  const { row, col } = slotPosition(deal, slot);
  return (row === 0 || row === deal.rows - 1) && (col === 0 || col === deal.cols - 1);
}

/**
 * The four sides of the piece for `slot`: 0 = a straight (outer) edge, +1 = a tab sticking out, -1 = a notch (the
 * neighbour's tab goes in).
 */
export function pieceSides(deal: JigsawDeal, slot: number): { top: number; right: number; bottom: number; left: number } {
  const { cols, rows } = deal;
  const { row, col } = slotPosition(deal, slot);
  return {
    top: row === 0 ? 0 : -deal.down[(row - 1) * cols + col],
    right: col === cols - 1 ? 0 : deal.across[row * (cols - 1) + col],
    bottom: row === rows - 1 ? 0 : deal.down[row * cols + col],
    left: col === 0 ? 0 : -deal.across[row * (cols - 1) + col - 1],
  };
}

export type JigsawState = {
  /** pieceAt[slot] = the piece in that space, or -1 when it is empty. */
  pieceAt: readonly number[];
  /** Every placement tried, in order (each piece -> space, fitting or not). */
  placements: readonly Placement[];
  /** How many pieces are in their spaces. */
  placed: number;
  done: boolean;
};

export function newJigsawState(deal: JigsawDeal): JigsawState {
  return { pieceAt: new Array<number>(deal.slotOfPiece.length).fill(-1), placements: [], placed: 0, done: false };
}

/** Whether `piece` is already on the board. */
export function isPiecePlaced(state: JigsawState, deal: JigsawDeal, piece: number): boolean {
  return state.pieceAt[deal.slotOfPiece[piece]] === piece;
}

export type PlaceResult = { state: JigsawState; fits: boolean };

/**
 * Tries `piece` in `slot`. Legal only for a piece of this deal that isn't on the board yet, an empty space of this
 * board, a game that isn't finished and a list under JIGSAW_MAX_PLACEMENTS; null otherwise. A fitting piece stays; a
 * piece that doesn't fit goes back to the tray (the try is still part of the game).
 */
export function placePiece(state: JigsawState, deal: JigsawDeal, piece: number, slot: number): PlaceResult | null {
  const n = deal.slotOfPiece.length;
  if (state.done || state.placements.length >= JIGSAW_MAX_PLACEMENTS) return null;
  if (!Number.isInteger(piece) || !Number.isInteger(slot) || piece < 0 || piece >= n || slot < 0 || slot >= n) return null;
  if (state.pieceAt[slot] !== -1 || isPiecePlaced(state, deal, piece)) return null;
  const placements = [...state.placements, { piece, slot }];
  if (deal.slotOfPiece[piece] !== slot) return { state: { ...state, placements }, fits: false };
  const pieceAt = [...state.pieceAt];
  pieceAt[slot] = piece;
  const placed = state.placed + 1;
  return { state: { pieceAt, placements, placed, done: placed === n }, fits: true };
}

/** Replays a list of placements from the deal; null when any of them is illegal (incl. one after the picture is done). */
export function replayJigsaw(deal: JigsawDeal, placements: readonly Placement[]): JigsawState | null {
  let state = newJigsawState(deal);
  for (const { piece, slot } of placements) {
    const next = placePiece(state, deal, piece, slot);
    if (!next) return null;
    state = next.state;
  }
  return state;
}

/** Whether these placements are a legal game of deal `seed` at `level` that ends with every piece in its own space. */
export function isCompletedJigsaw(level: GameDifficulty, seed: number, placements: readonly Placement[]): boolean {
  return replayJigsaw(jigsawDeal(level, seed), placements)?.done === true;
}

/** A list of placements as stored and sent: two characters each (piece, then space). */
export function formatPlacements(placements: readonly Placement[]): string {
  return placements.map(({ piece, slot }) => `${JIGSAW_ALPHABET[piece]}${JIGSAW_ALPHABET[slot]}`).join("");
}

/** The placements in a stored or sent list, or null when it isn't one (any number above JIGSAW_MAX_PIECES - 1 too). */
export function parsePlacements(text: string): Placement[] | null {
  if (typeof text !== "string" || !JIGSAW_PLACEMENTS_PATTERN.test(text)) return null;
  const out: Placement[] = [];
  for (let i = 0; i < text.length; i += 2) {
    const piece = JIGSAW_ALPHABET.indexOf(text[i]);
    const slot = JIGSAW_ALPHABET.indexOf(text[i + 1]);
    if (piece >= JIGSAW_MAX_PIECES || slot >= JIGSAW_MAX_PIECES) return null;
    out.push({ piece, slot });
  }
  return out;
}
