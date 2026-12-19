import { describe, expect, it } from "vitest";
import { seededRandom } from "@/lib/games/seeded";
import {
  TTT_MATCH_VARIANT,
  TTT_MOVES_PATTERN,
  TTT_MOVE_PATTERN,
  TTT_VARIANTS,
  cellCount,
  emptyCells,
  findAnyTttLine,
  formatCells,
  newTttState,
  parseCells,
  playCell,
  replayCells,
  tttLineThrough,
  tttPlayerOfMove,
  type TttVariant,
} from "@/lib/games/tictactoe/rules";

const at = (variant: TttVariant, row: number, col: number) => row * variant.size + col;

describe("Tic-Tac-Toe levels", () => {
  it("are 3x3 three in a row, 4x4 three in a row, and 5x5 four in a row; a match with no level uses the Expert board", () => {
    expect(TTT_VARIANTS).toEqual({
      beginner: { size: 3, connect: 3 },
      intermediate: { size: 4, connect: 3 },
      expert: { size: 5, connect: 4 },
    });
    expect(TTT_MATCH_VARIANT).toEqual(TTT_VARIANTS.expert);
    expect(cellCount(TTT_VARIANTS.expert)).toBe(25);
  });
});

describe("Tic-Tac-Toe rules", () => {
  const v3 = TTT_VARIANTS.beginner;
  const v5 = TTT_VARIANTS.expert;

  it("alternates X then O and refuses taken or off-board squares", () => {
    const s1 = playCell(newTttState(v3), 4)!;
    expect(s1.board[4]).toBe(1);
    expect(s1.toMove).toBe(2);
    expect(playCell(s1, 4)).toBeNull();
    expect(playCell(s1, 9)).toBeNull();
    expect(playCell(s1, -1)).toBeNull();
    expect(playCell(s1, 1.5)).toBeNull();
    const s2 = playCell(s1, 0)!;
    expect(s2.board[0]).toBe(2);
    expect(tttPlayerOfMove(0)).toBe(1);
    expect(tttPlayerOfMove(1)).toBe(2);
  });

  it("ends on a row, a column and both diagonals", () => {
    const lines: number[][] = [
      [0, 3, 1, 4, 2],
      [0, 1, 3, 2, 6],
      [0, 1, 4, 2, 8],
      [2, 0, 4, 1, 6],
    ];
    for (const cells of lines) {
      const s = replayCells(v3, cells)!;
      expect(s.over).toBe(true);
      expect(s.winner).toBe(1);
      expect(s.line).toHaveLength(3);
      expect(playCell(s, emptyCells(s.board)[0])).toBeNull();
    }
  });

  it("needs four in a row on 5x5 (three is not enough)", () => {
    const three = replayCells(v5, [at(v5, 0, 0), at(v5, 4, 4), at(v5, 0, 1), at(v5, 4, 3), at(v5, 0, 2)])!;
    expect(three.over).toBe(false);
    const four = playCell(playCell(three, at(v5, 3, 3))!, at(v5, 0, 3))!;
    expect(four.winner).toBe(1);
    expect([...four.line].sort((a, b) => a - b)).toEqual([0, 1, 2, 3]);
    const diag = replayCells(v5, [at(v5, 0, 1), 24, at(v5, 1, 2), 20, at(v5, 2, 3), 15, at(v5, 3, 4)])!;
    expect(diag.winner).toBe(1);
  });

  it("calls a full board with no line a draw", () => {
    // X O X / X O O / O X X
    const s = replayCells(v3, [0, 1, 2, 4, 3, 5, 7, 6, 8])!;
    expect(s.over).toBe(true);
    expect(s.draw).toBe(true);
    expect(s.winner).toBe(0);
  });

  it("replays random games exactly as played, and refuses any move after the end", () => {
    for (const variant of Object.values(TTT_VARIANTS)) {
      for (let g = 0; g < 200; g++) {
        const random = seededRandom(1000 + g);
        let state = newTttState(variant);
        while (!state.over) {
          const empty = emptyCells(state.board);
          state = playCell(state, empty[Math.floor(random() * empty.length)])!;
        }
        const replayed = replayCells(variant, state.moves)!;
        expect(replayed).toEqual(state);
        expect(findAnyTttLine(replayed.board, variant)?.mark ?? 0).toBe(state.winner);
        if (state.moves.length < cellCount(variant)) {
          expect(replayCells(variant, [...state.moves, emptyCells(state.board)[0]])).toBeNull();
        }
        if (state.winner) expect(tttLineThrough(state.board, variant, state.moves[state.moves.length - 1])).not.toBeNull();
      }
    }
  });

  it("writes and reads moves as letters, refusing anything else", () => {
    expect(formatCells([0, 4, 24])).toBe("aey");
    expect(parseCells("aey", v5)).toEqual([0, 4, 24]);
    expect(parseCells("aey", v3)).toBeNull();
    expect(parseCells("aZ", v5)).toBeNull();
    expect(parseCells("z", v5)).toBeNull();
    expect(parseCells("", v5)).toEqual([]);
    expect(TTT_MOVES_PATTERN.test("a".repeat(26))).toBe(false);
    expect(TTT_MOVE_PATTERN.test("y")).toBe(true);
    expect(TTT_MOVE_PATTERN.test("ab")).toBe(false);
    expect(TTT_MOVE_PATTERN.test("z")).toBe(false);
  });
});
