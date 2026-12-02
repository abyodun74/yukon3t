import { describe, expect, it } from "vitest";
import {
  UNDO_LIMIT,
  boardValues,
  clearBoard,
  digitsLeft,
  enterDigit,
  eraseCell,
  hasPlayerInput,
  isBoardFull,
  keyToDigit,
  moveSelection,
  newBoard,
  noteDigits,
  undoMove,
} from "@/lib/games/sudoku/board-state";
import { PEERS } from "@/lib/games/sudoku/grid";

const GIVENS = Array(81).fill(0);
GIVENS[0] = 5;

describe("Sudoku board editing", () => {
  it("never changes a given, and ignores out-of-range input", () => {
    const board = newBoard(GIVENS);
    expect(enterDigit(board, 0, 3, false)).toEqual({ state: board, change: "given" });
    expect(eraseCell(board, 0)).toEqual({ state: board, change: "given" });
    expect(enterDigit(board, 81, 3, false).change).toBe("none");
    expect(enterDigit(board, 1, 0, false).change).toBe("none");
    expect(enterDigit(board, 1, 10, false).change).toBe("none");
    // Saved entries on a given cell are dropped when the board is rebuilt.
    expect(newBoard(GIVENS, [7, ...Array(80).fill(0)]).entries[0]).toBe(0);
  });

  it("fills a cell, clears its notes and that digit from its peers' notes; the same digit again clears it", () => {
    let board = newBoard(GIVENS);
    board = enterDigit(board, 1, 4, true).state; // note 4 in cell 1
    board = enterDigit(board, 2, 4, true).state; // note 4 in a peer
    board = enterDigit(board, 1, 9, true).state;
    expect(noteDigits(board.notes[1])).toEqual([4, 9]);
    const filled = enterDigit(board, 1, 4, false);
    expect(filled.change).toBe("entered");
    expect(filled.state.entries[1]).toBe(4);
    expect(filled.state.notes[1]).toBe(0);
    expect(PEERS[1]).toContain(2);
    expect(filled.state.notes[2]).toBe(0);
    const cleared = enterDigit(filled.state, 1, 4, false);
    expect(cleared.change).toBe("erased");
    expect(cleared.state.entries[1]).toBe(0);
  });

  it("toggles notes only on empty cells", () => {
    let board = newBoard(GIVENS);
    expect(enterDigit(board, 3, 2, true).change).toBe("noteOn");
    board = enterDigit(board, 3, 2, true).state;
    expect(enterDigit(board, 3, 2, true).change).toBe("noteOff");
    board = enterDigit(board, 4, 6, false).state;
    expect(enterDigit(board, 4, 1, true).change).toBe("none");
  });

  it("erases a digit, else the notes, and undoes step by step", () => {
    let board = newBoard(GIVENS);
    board = enterDigit(board, 10, 1, true).state;
    board = enterDigit(board, 11, 2, false).state;
    expect(hasPlayerInput(board)).toBe(true);
    board = eraseCell(board, 11).state;
    expect(board.entries[11]).toBe(0);
    board = eraseCell(board, 10).state;
    expect(board.notes[10]).toBe(0);
    expect(eraseCell(board, 10).change).toBe("none");
    board = undoMove(board)!;
    expect(board.notes[10]).not.toBe(0);
    board = undoMove(board)!;
    expect(board.entries[11]).toBe(2);
    board = undoMove(board)!;
    board = undoMove(board)!;
    expect(hasPlayerInput(board)).toBe(false);
    expect(undoMove(board)).toBeNull();
  });

  it("starts over as an undoable step, and keeps at most UNDO_LIMIT steps", () => {
    let board = newBoard(GIVENS);
    expect(clearBoard(board)).toBe(board);
    board = enterDigit(board, 20, 7, false).state;
    const cleared = clearBoard(board);
    expect(hasPlayerInput(cleared)).toBe(false);
    expect(undoMove(cleared)!.entries[20]).toBe(7);
    for (let k = 0; k < UNDO_LIMIT + 50; k++) board = enterDigit(board, 30, (k % 9) + 1, true).state;
    expect(board.history.length).toBe(UNDO_LIMIT);
  });

  it("knows when the board is full and how many of each digit are left", () => {
    const board = newBoard(GIVENS);
    expect(isBoardFull(board)).toBe(false);
    expect(digitsLeft(board)[5]).toBe(8);
    expect(digitsLeft(board)[1]).toBe(9);
    const full = newBoard(GIVENS, Array(81).fill(1));
    expect(isBoardFull(full)).toBe(true);
    expect(boardValues(full)[0]).toBe(5);
    expect(digitsLeft(full)[1]).toBe(0); // never negative
  });
});

describe("keyboard", () => {
  it("moves with arrows (never mirrored), Home and End, stopping at the edges", () => {
    expect(moveSelection(0, "ArrowLeft")).toBe(0);
    expect(moveSelection(0, "ArrowUp")).toBe(0);
    expect(moveSelection(0, "ArrowRight")).toBe(1);
    expect(moveSelection(0, "ArrowDown")).toBe(9);
    expect(moveSelection(80, "ArrowDown")).toBe(80);
    expect(moveSelection(80, "ArrowRight")).toBe(80);
    expect(moveSelection(40, "Home")).toBe(36);
    expect(moveSelection(40, "End")).toBe(44);
    expect(moveSelection(40, "a")).toBeNull();
  });

  it("reads 1-9 from Western, Arabic-Indic, Eastern Arabic-Indic and Devanagari digit keys", () => {
    expect(keyToDigit("7")).toBe(7);
    expect(keyToDigit("٧")).toBe(7);
    expect(keyToDigit("۷")).toBe(7);
    expect(keyToDigit("७")).toBe(7);
    for (const key of ["0", "٠", "a", "Enter", "", "10"]) expect(keyToDigit(key)).toBeNull();
  });
});
