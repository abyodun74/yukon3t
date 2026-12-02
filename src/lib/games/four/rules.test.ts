import { describe, expect, it } from "vitest";
import { seededRandom } from "@/lib/games/seeded";
import {
  FOUR_CELLS,
  FOUR_COLUMNS,
  FOUR_ROWS,
  canDrop,
  cellIndex,
  findAnyLine,
  formatColumns,
  landingRow,
  landingRows,
  legalColumns,
  newFourState,
  parseColumns,
  playColumn,
  playerOfMove,
  replayColumns,
  type FourState,
} from "@/lib/games/four/rules";

// Four in a Row's rules: drops, full columns, lines in every direction (incl. a disc completing a line in its middle),
// draws, nothing after the end, and a random-play fuzz whose replay equals the live game.

function play(columns: number[]): FourState {
  const state = replayColumns(columns);
  if (!state) throw new Error(`illegal: ${columns.join("")}`);
  return state;
}

describe("dropping discs", () => {
  it("lands in the lowest empty row and stacks", () => {
    let state = newFourState();
    expect(landingRow(state.board, 3)).toBe(FOUR_ROWS - 1);
    state = playColumn(state, 3)!;
    expect(state.board[cellIndex(5, 3)]).toBe(1);
    state = playColumn(state, 3)!;
    expect(state.board[cellIndex(4, 3)]).toBe(2);
    expect(state.toMove).toBe(1);
    expect(landingRows([3, 3, 3, 0])).toEqual([5, 4, 3, 5]);
  });

  it("refuses a full column and columns off the board", () => {
    const state = play([0, 0, 0, 0, 0, 0]);
    expect(canDrop(state.board, 0)).toBe(false);
    expect(playColumn(state, 0)).toBeNull();
    expect(legalColumns(state.board)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(playColumn(state, -1)).toBeNull();
    expect(playColumn(state, 7)).toBeNull();
    expect(playColumn(state, 2.5)).toBeNull();
    expect(replayColumns([0, 0, 0, 0, 0, 0, 0])).toBeNull();
  });

  it("parses and formats move lists strictly", () => {
    expect(parseColumns("0123456")).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(parseColumns("")).toEqual([]);
    expect(parseColumns("7")).toBeNull();
    expect(parseColumns("1a")).toBeNull();
    expect(parseColumns("0".repeat(43))).toBeNull();
    expect(formatColumns([3, 3, 4])).toBe("334");
    expect(playerOfMove(0)).toBe(1);
    expect(playerOfMove(5)).toBe(2);
  });
});

describe("four in a row", () => {
  it("across", () => {
    const state = play([0, 0, 1, 1, 2, 2, 3]);
    expect(state.over).toBe(true);
    expect(state.winner).toBe(1);
    expect(state.line).toEqual([cellIndex(5, 0), cellIndex(5, 1), cellIndex(5, 2), cellIndex(5, 3)]);
  });

  it("down", () => {
    const state = play([4, 5, 4, 5, 4, 5, 4]);
    expect(state.winner).toBe(1);
    expect(state.line).toEqual([cellIndex(2, 4), cellIndex(3, 4), cellIndex(4, 4), cellIndex(5, 4)]);
  });

  it("diagonal rising to the right", () => {
    // Player 1: (5,0) (4,1) (3,2) (2,3).
    const state = play([0, 1, 1, 2, 2, 3, 2, 3, 3, 6, 3]);
    expect(state.winner).toBe(1);
    expect(state.line).toEqual([cellIndex(2, 3), cellIndex(3, 2), cellIndex(4, 1), cellIndex(5, 0)].sort((a, b) => a - b));
  });

  it("diagonal rising to the left", () => {
    const state = play([6, 5, 5, 4, 4, 3, 4, 3, 3, 0, 3]);
    expect(state.winner).toBe(1);
    expect(state.line).toHaveLength(4);
  });

  it("for the second player too", () => {
    const state = play([6, 0, 6, 1, 5, 2, 6, 3]);
    expect(state.winner).toBe(2);
  });

  it("when the last disc fills a gap in the middle of the line", () => {
    const state = play([0, 0, 1, 1, 3, 3, 2]);
    expect(state.winner).toBe(1);
    expect(state.line).toHaveLength(4);
  });

  it("counts a line of five as one game end, with all five cells", () => {
    const state = play([0, 0, 1, 1, 3, 3, 4, 4, 2]);
    expect(state.winner).toBe(1);
    expect(state.line).toHaveLength(5);
  });

  it("allows nothing after the game ends", () => {
    expect(replayColumns([0, 0, 1, 1, 2, 2, 3, 6])).toBeNull();
    expect(playColumn(play([0, 0, 1, 1, 2, 2, 3]), 5)).toBeNull();
  });
});

describe("draws", () => {
  // A full board with no line anywhere (found by seeded random play).
  const DRAW = [5, 1, 0, 4, 3, 4, 1, 3, 3, 3, 3, 4, 2, 1, 5, 5, 2, 1, 4, 6, 6, 5, 3, 0, 2, 5, 1, 4, 1, 0, 4, 6, 0, 0, 5, 2, 0, 6, 2, 2, 6, 6];

  it("ends a full board with no line as a draw", () => {
    const state = play(DRAW);
    expect(state.moves).toHaveLength(FOUR_CELLS);
    expect(state.winner).toBe(0);
    expect(state.draw).toBe(true);
    expect(state.over).toBe(true);
    expect(findAnyLine(state.board)).toBeNull();
    expect(legalColumns(state.board)).toEqual([]);
  });
});

describe("random play", () => {
  it("replays every game exactly as it was played live, and finds the same lines as a full scan", () => {
    for (let seed = 1; seed <= 400; seed++) {
      const random = seededRandom(seed);
      let live = newFourState();
      while (!live.over) {
        const legal = legalColumns(live.board);
        const next = playColumn(live, legal[Math.floor(random() * legal.length)]);
        expect(next).not.toBeNull();
        live = next!;
        // Nobody has a line before the game says it ended.
        if (!live.over) expect(findAnyLine(live.board)).toBeNull();
      }
      const replayed = replayColumns(live.moves)!;
      expect(replayed).toEqual(live);
      if (live.winner) expect(findAnyLine(live.board)?.disc).toBe(live.winner);
      // Discs alternate: the counts differ by at most one.
      const ones = live.board.filter((d) => d === 1).length;
      const twos = live.board.filter((d) => d === 2).length;
      expect(ones - twos === 0 || ones - twos === 1).toBe(true);
      expect(parseColumns(formatColumns(live.moves))).toEqual(live.moves);
    }
  });

  it("is seven columns by six rows", () => {
    expect([FOUR_COLUMNS, FOUR_ROWS, FOUR_CELLS]).toEqual([7, 6, 42]);
  });
});
