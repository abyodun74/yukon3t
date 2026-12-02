import { describe, expect, it } from "vitest";
import {
  CELLS,
  PEERS,
  UNITS,
  boxOf,
  colOf,
  conflictingCells,
  filledCount,
  formatGrid,
  isCompleteAndValid,
  parseGrid,
  respectsGivens,
  rowOf,
} from "@/lib/games/sudoku/grid";

// A valid solved grid (the classic shifted pattern), used only as a fixture here.
const SOLVED = parseGrid(
  "123456789456789123789123456214365897365897214897214365531642978642978531978531642",
)!;

describe("sudoku grid basics", () => {
  it("has 27 units of 9 distinct cells and 20 peers per cell", () => {
    expect(UNITS).toHaveLength(27);
    for (const unit of UNITS) expect(new Set(unit).size).toBe(9);
    // Every cell is in exactly three units: its row, column and box.
    for (let i = 0; i < CELLS; i++) expect(UNITS.filter((u) => u.includes(i))).toHaveLength(3);
    for (let i = 0; i < CELLS; i++) {
      expect(PEERS[i]).toHaveLength(20);
      expect(PEERS[i]).not.toContain(i);
    }
    expect([rowOf(40), colOf(40), boxOf(40)]).toEqual([4, 4, 4]);
    expect([rowOf(80), colOf(80), boxOf(80)]).toEqual([8, 8, 8]);
    expect(boxOf(5)).toBe(1);
    expect(boxOf(27)).toBe(3);
  });

  it("parses and formats 81-digit strings and refuses anything else", () => {
    expect(SOLVED).toHaveLength(81);
    expect(formatGrid(SOLVED)).toBe("123456789456789123789123456214365897365897214897214365531642978642978531978531642");
    expect(parseGrid(".".repeat(81))).toEqual(Array(81).fill(0));
    expect(parseGrid("1".repeat(80))).toBeNull();
    expect(parseGrid("a".repeat(81))).toBeNull();
    expect(filledCount(SOLVED)).toBe(81);
  });

  it("flags only rule violations, marking every cell of a repeated digit in a unit", () => {
    expect(isCompleteAndValid(SOLVED)).toBe(true);
    expect(conflictingCells(SOLVED).size).toBe(0);
    const grid = Array(81).fill(0);
    grid[0] = 5;
    grid[8] = 5; // same row
    grid[72] = 5; // same column as cell 0
    grid[40] = 5; // no clash
    expect([...conflictingCells(grid)].sort((a, b) => a - b)).toEqual([0, 8, 72]);
    // An empty cell never conflicts, and a different digit in the box doesn't either.
    grid[10] = 3;
    expect(conflictingCells(grid).has(10)).toBe(false);
    const broken = [...SOLVED];
    broken[1] = 1;
    expect(isCompleteAndValid(broken)).toBe(false);
  });

  it("checks that a board keeps the puzzle's givens", () => {
    const givens = Array(81).fill(0);
    givens[0] = 1;
    expect(respectsGivens(givens, SOLVED)).toBe(true);
    givens[0] = 2;
    expect(respectsGivens(givens, SOLVED)).toBe(false);
  });
});
