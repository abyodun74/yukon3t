import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/post-backgrounds";
import { TTT_COLORS, TTT_MARKS } from "@/lib/games/tictactoe/palette";

// Tic-Tac-Toe: 4.5:1 for each mark, the focus and the winning-line outline on a square; X and O told apart by shape
// (never colour alone); the draw-in tween off under reduced motion.

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const AA = 4.5;

describe("Tic-Tac-Toe colours", () => {
  it("are hex only", () => {
    for (const c of [...Object.values(TTT_COLORS), ...Object.values(TTT_MARKS).map((m) => m.color)]) expect(c).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("reach 4.5:1 for each mark, the focus and the line outline on a square", () => {
    for (const mark of Object.values(TTT_MARKS)) expect(contrastRatio(rgb(mark.color), rgb(TTT_COLORS.cell))).toBeGreaterThanOrEqual(AA);
    expect(contrastRatio(rgb(TTT_COLORS.focus), rgb(TTT_COLORS.cell))).toBeGreaterThanOrEqual(AA);
    expect(contrastRatio(rgb(TTT_COLORS.line), rgb(TTT_COLORS.cell))).toBeGreaterThanOrEqual(AA);
    expect(contrastRatio(rgb(TTT_COLORS.cell), rgb(TTT_COLORS.board))).toBeGreaterThanOrEqual(3);
  });

  it("tells X and O apart by shape, and the board draws both shapes", () => {
    expect(TTT_MARKS[1].shape).not.toBe(TTT_MARKS[2].shape);
    const board = readFileSync(path.join(process.cwd(), "src/components/games/tic-tac-toe-board.tsx"), "utf8");
    expect(board).toMatch(/shape === "ring"/);
    expect(board).toMatch(/<circle/);
    expect(board).toMatch(/<path/);
  });

  it("draws marks in with a tween that is off under reduced motion, with no touch-action, filter or container units", () => {
    const css = readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");
    const start = css.indexOf("/* Games hub: Tic-Tac-Toe");
    const section = css.slice(start, css.indexOf("/* Games hub: Jigsaw"));
    expect(start).toBeGreaterThan(-1);
    expect(section).toMatch(/@keyframes ttt-mark-in/);
    expect(section).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.ttt-mark-in \{\s*animation: none;/);
    expect(section).not.toMatch(/\d(cqh|cqw|cqi|cqb|cqmin|cqmax)\b/);
    expect(section).not.toMatch(/\bfilter\s*:/);
    expect(section).not.toMatch(/touch-action: none/);
  });
});
