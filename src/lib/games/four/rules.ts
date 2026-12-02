// Four in a Row (Games hub Phase 3), pure and client-safe: the rules the board, the built-in computer opponent
// (ai.ts), the solo check (actions/games.ts) and the shared-match server (actions/game-matches.ts) all use, so a game
// replayed on the server is exactly the game a browser showed. Seven columns, six rows; players take turns dropping a
// disc into a column, where it falls to the lowest empty cell; four of one player's discs in a line (across, down or
// either diagonal) ends the game for that player; a full board with no line is a draw. Nothing here knows about time
// (no clocks, no randomness): a game is its list of columns. Tests: rules.test.ts.

export const FOUR_COLUMNS = 7;
export const FOUR_ROWS = 6;
export const FOUR_CELLS = FOUR_COLUMNS * FOUR_ROWS;
/** Discs in a line that end a game. */
export const FOUR_CONNECT = 4;

/** 0 = empty, 1 = the first player's disc, 2 = the second player's. */
export type Disc = 0 | 1 | 2;
export type Player = 1 | 2;
/** Row-major, row 0 at the top: cell = row * FOUR_COLUMNS + column. */
export type FourBoard = readonly Disc[];

export type FourState = {
  board: FourBoard;
  /** Every column played, in order (the first player's moves are the even indexes). */
  moves: readonly number[];
  /** Whose turn it is next (meaningless once `over`). */
  toMove: Player;
  /** The player who made four in a row, or 0. */
  winner: 0 | Player;
  /** The four (or more) cells of the line that ended the game, or an empty list. */
  line: readonly number[];
  /** The board filled up with no line. */
  draw: boolean;
  over: boolean;
};

export function cellIndex(row: number, column: number): number {
  return row * FOUR_COLUMNS + column;
}

export function emptyBoard(): Disc[] {
  return new Array<Disc>(FOUR_CELLS).fill(0);
}

export function otherPlayer(player: Player): Player {
  return player === 1 ? 2 : 1;
}

export function isColumn(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < FOUR_COLUMNS;
}

/** The row a disc dropped into `column` lands in (the lowest empty one), or -1 when the column is full. */
export function landingRow(board: FourBoard, column: number): number {
  if (!isColumn(column)) return -1;
  for (let row = FOUR_ROWS - 1; row >= 0; row--) if (board[cellIndex(row, column)] === 0) return row;
  return -1;
}

export function canDrop(board: FourBoard, column: number): boolean {
  return landingRow(board, column) >= 0;
}

/** Columns with room, left to right. */
export function legalColumns(board: FourBoard): number[] {
  const out: number[] = [];
  for (let c = 0; c < FOUR_COLUMNS; c++) if (board[c] === 0) out.push(c);
  return out;
}

export function isBoardFull(board: FourBoard): boolean {
  for (let c = 0; c < FOUR_COLUMNS; c++) if (board[c] === 0) return false;
  return true;
}

const DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], // across
  [1, 0], // down
  [1, 1], // diagonal down-right
  [1, -1], // diagonal down-left
];

/**
 * The line through (row, column) of that cell's disc, if it is FOUR_CONNECT or longer, else null. Checks all four
 * directions through the cell, so it finds a line the last disc completed in the middle as well as at an end. When a
 * disc completes two lines at once, the cells of both are returned (sorted).
 */
export function lineThrough(board: FourBoard, row: number, column: number): number[] | null {
  const disc = board[cellIndex(row, column)];
  if (disc === 0) return null;
  const cells = new Set<number>();
  for (const [dr, dc] of DIRECTIONS) {
    const run = [cellIndex(row, column)];
    for (const sign of [1, -1]) {
      let r = row + dr * sign;
      let c = column + dc * sign;
      while (r >= 0 && r < FOUR_ROWS && c >= 0 && c < FOUR_COLUMNS && board[cellIndex(r, c)] === disc) {
        run.push(cellIndex(r, c));
        r += dr * sign;
        c += dc * sign;
      }
    }
    if (run.length >= FOUR_CONNECT) for (const cell of run) cells.add(cell);
  }
  return cells.size > 0 ? [...cells].sort((a, b) => a - b) : null;
}

/** Any line of FOUR_CONNECT on the board (a full scan; used by tests and as a cross-check). */
export function findAnyLine(board: FourBoard): { disc: Player; cells: number[] } | null {
  for (let row = 0; row < FOUR_ROWS; row++) {
    for (let column = 0; column < FOUR_COLUMNS; column++) {
      const disc = board[cellIndex(row, column)];
      if (disc === 0) continue;
      const line = lineThrough(board, row, column);
      if (line) return { disc, cells: line };
    }
  }
  return null;
}

export function newFourState(): FourState {
  return { board: emptyBoard(), moves: [], toMove: 1, winner: 0, line: [], draw: false, over: false };
}

/** The state after the player to move drops a disc into `column`, or null when that isn't a legal move. */
export function playColumn(state: FourState, column: number): FourState | null {
  if (state.over) return null;
  const row = landingRow(state.board, column);
  if (row < 0) return null;
  const board = [...state.board];
  board[cellIndex(row, column)] = state.toMove;
  const line = lineThrough(board, row, column);
  const moves = [...state.moves, column];
  if (line) return { board, moves, toMove: otherPlayer(state.toMove), winner: state.toMove, line, draw: false, over: true };
  const draw = isBoardFull(board);
  return { board, moves, toMove: otherPlayer(state.toMove), winner: 0, line: [], draw, over: draw };
}

/** Replays a list of columns from an empty board; null when any move in it is illegal (incl. a move after the end). */
export function replayColumns(columns: readonly number[]): FourState | null {
  let state = newFourState();
  for (const column of columns) {
    const next = playColumn(state, column);
    if (!next) return null;
    state = next;
  }
  return state;
}

/** The row each move landed in, in order (for drawing the drop of the latest disc); null for an illegal list. */
export function landingRows(columns: readonly number[]): number[] | null {
  const board = emptyBoard();
  const rows: number[] = [];
  let disc: Player = 1;
  for (const column of columns) {
    const row = landingRow(board, column);
    if (row < 0) return null;
    board[cellIndex(row, column)] = disc;
    rows.push(row);
    disc = otherPlayer(disc);
  }
  return rows;
}

/** A move list as stored and sent: one digit 0-6 per move. */
export const FOUR_MOVES_PATTERN = /^[0-6]{0,42}$/;

export function parseColumns(text: string): number[] | null {
  if (typeof text !== "string" || !FOUR_MOVES_PATTERN.test(text)) return null;
  return [...text].map(Number);
}

export function formatColumns(columns: readonly number[]): string {
  return columns.join("");
}

/** Which player's disc a move at `index` (0-based) was: the first player's on even indexes. */
export function playerOfMove(index: number): Player {
  return index % 2 === 0 ? 1 : 2;
}
