import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/post-backgrounds";
import { CHESS_COLORS, CHESS_MOVE_MS, CHESS_PIECE_COLORS, CHESS_SQUARES } from "@/lib/games/chess/palette";

// Chess colours: every piece stands out 3:1 (non-text) on every square colour by its fill or its outline; every
// two-tone mark (picked up, move dot, capture, check) has a tone at 3:1 on every square; edge labels are 4.5:1 text;
// pieces differ by shape (six different silhouettes), not colour alone; a move slides in a short tween that is off
// under reduced motion, and the board's CSS keeps to the motion and layout rules.

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const ratio = (a: string, b: string) => contrastRatio(rgb(a), rgb(b));
const squares = Object.values(CHESS_SQUARES);

describe("Chess colours", () => {
  it("are hex only", () => {
    for (const c of [
      ...squares,
      ...Object.values(CHESS_COLORS),
      ...Object.values(CHESS_PIECE_COLORS).flatMap((p) => [p.fill, p.line]),
    ]) {
      expect(c).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("show every piece at 3:1 on every square, by its fill or its outline", () => {
    for (const [side, piece] of Object.entries(CHESS_PIECE_COLORS)) {
      for (const square of squares) {
        expect(Math.max(ratio(piece.fill, square), ratio(piece.line, square)), `${side} on ${square}`).toBeGreaterThanOrEqual(3);
      }
    }
    // Black's fill alone, and White's outline alone, already reach 3:1 everywhere.
    for (const square of squares) {
      expect(ratio(CHESS_PIECE_COLORS.black.fill, square)).toBeGreaterThanOrEqual(3);
      expect(ratio(CHESS_PIECE_COLORS.white.line, square)).toBeGreaterThanOrEqual(3);
    }
  });

  it("give every two-tone mark a tone at 3:1 on every square", () => {
    const marks: [string, string][] = [
      [CHESS_COLORS.ink, CHESS_COLORS.glow], // picked up
      [CHESS_COLORS.ink, CHESS_COLORS.halo], // move dot / capture ring / last-move corner
      [CHESS_COLORS.check, CHESS_COLORS.halo], // check
    ];
    for (const [a, b] of marks) {
      for (const square of squares) expect(Math.max(ratio(a, square), ratio(b, square)), `${a}/${b} on ${square}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("make the edge labels and dialog text 4.5:1", () => {
    expect(ratio(CHESS_COLORS.labelOnLight, CHESS_SQUARES.light)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(CHESS_COLORS.labelOnDark, CHESS_SQUARES.dark)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(CHESS_COLORS.labelOnLight, CHESS_SQUARES.lastLight)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(CHESS_COLORS.ink, CHESS_SQUARES.lastDark)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(CHESS_COLORS.text, "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });

  it("draws six different piece silhouettes, without copied artwork or text", () => {
    const pieces = readFileSync(path.join(process.cwd(), "src/components/games/chess-pieces.tsx"), "utf8");
    const paths = [...pieces.matchAll(/^  (pawn|knight|bishop|rook|queen|king): "([^"]+)"/gm)];
    expect(paths.map((m) => m[1]).sort()).toEqual(["bishop", "king", "knight", "pawn", "queen", "rook"]);
    expect(new Set(paths.map((m) => m[2])).size).toBe(6);
    expect(pieces).not.toMatch(/<text[\s>]/);
  });

  it("slides a move in a short tween, off under reduced motion, within the motion and layout rules", () => {
    expect(CHESS_MOVE_MS).toBeLessThanOrEqual(250);
    const css = readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");
    const start = css.indexOf("/* Games hub: Chess");
    expect(start).toBeGreaterThan(-1);
    expect(start).toBeLessThan(css.indexOf("/* ---------- Gift universes"));
    const section = css.slice(start, css.indexOf("/* Games hub: Merge"));
    expect(section).toContain(`${CHESS_MOVE_MS}ms`);
    expect(section).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.chess-piece-moved \{\s*animation: none;/);
    expect(section).not.toMatch(/\d(cqh|cqw|cqi|cqb|cqmin|cqmax)\b/);
    expect(section).not.toMatch(/\bfilter\s*:/);
    expect(section).not.toMatch(/touch-action: none/);
  });
});
