import { describe, expect, it } from "vitest";
import { seededRandom } from "@/lib/games/seeded";
import { FRAMES, MAX_BALLS, finalTotal, isComplete, nextBall, scoreSheet, splitFrames } from "@/lib/games/bowling/rules";

// Ten-pin scoring (Games hub Phase 10): the textbook cases (300, all 9-spares = 190, all gutters = 0, a known mixed
// game), marks, running totals known only once their bonus balls are in, the tenth frame's extra balls, and fuzz:
// random legal games always total 0..300 and are complete after exactly the right number of balls; illegal counts are
// refused.

describe("ten-pin scoring", () => {
  it("a perfect game is 300 in 12 balls", () => {
    const counts = new Array(12).fill(10);
    expect(isComplete(counts)).toBe(true);
    expect(finalTotal(counts)).toBe(300);
    const sheet = scoreSheet(counts);
    expect(sheet.frames.map((f) => f.total)).toEqual([30, 60, 90, 120, 150, 180, 210, 240, 270, 300]);
    expect(sheet.frames[9].marks).toEqual(["X", "X", "X"]);
    expect(isComplete(counts.slice(0, 11))).toBe(false);
  });

  it("all 9-spares with a 9 fill is 190; all gutters is 0", () => {
    const spares = [...Array.from({ length: 10 }, () => [9, 1]).flat(), 9];
    expect(finalTotal(spares)).toBe(190);
    expect(scoreSheet(spares).frames[0].marks).toEqual(["9", "/"]);
    const gutters = new Array(20).fill(0);
    expect(finalTotal(gutters)).toBe(0);
    expect(scoreSheet(gutters).frames[0].marks).toEqual(["-", "-"]);
  });

  it("scores a textbook mixed game", () => {
    // X, 7/, 9-, X, -8, 8/, -6, X, X, X 8 1  => 167
    const counts = [10, 7, 3, 9, 0, 10, 0, 8, 8, 2, 0, 6, 10, 10, 10, 8, 1];
    expect(isComplete(counts)).toBe(true);
    expect(scoreSheet(counts).frames.map((f) => f.total)).toEqual([20, 39, 48, 66, 74, 84, 90, 120, 148, 167]);
    expect(finalTotal(counts)).toBe(167);
  });

  it("knows a frame's total only once its bonus balls are thrown", () => {
    expect(scoreSheet([10]).frames[0].total).toBeNull();
    expect(scoreSheet([10, 10]).frames[0].total).toBeNull();
    expect(scoreSheet([10, 10, 4]).frames[0].total).toBe(24);
    expect(scoreSheet([6, 4]).frames[0].total).toBeNull();
    expect(scoreSheet([6, 4, 3]).frames[0].total).toBe(13);
    expect(finalTotal([10, 10])).toBeNull();
  });

  it("says which ball comes next and whether the rack is fresh, including the tenth frame", () => {
    expect(nextBall([])).toEqual({ frame: 0, ball: 0, freshRack: true });
    expect(nextBall([3])).toEqual({ frame: 0, ball: 1, freshRack: false });
    expect(nextBall([10])).toEqual({ frame: 1, ball: 0, freshRack: true });
    const nine = new Array(18).fill(0);
    expect(nextBall([...nine, 10])).toEqual({ frame: 9, ball: 1, freshRack: true });
    expect(nextBall([...nine, 10, 4])).toEqual({ frame: 9, ball: 2, freshRack: false });
    expect(nextBall([...nine, 6, 4])).toEqual({ frame: 9, ball: 2, freshRack: true });
    expect(nextBall([...nine, 6, 3])).toBeNull();
  });

  it("refuses counts that aren't a legal game", () => {
    expect(splitFrames([11])).toBeNull();
    expect(splitFrames([6, 5])).toBeNull();
    expect(splitFrames([-1])).toBeNull();
    expect(splitFrames([...new Array(18).fill(0), 10, 6, 5])).toBeNull();
    expect(splitFrames(new Array(22).fill(0))).toBeNull();
  });

  it("fuzz: random legal games are complete after the right number of balls and total 0..300", { timeout: 30_000 }, () => {
    const rng = seededRandom(10);
    for (let g = 0; g < 1500; g++) {
      const counts: number[] = [];
      while (!isComplete(counts)) {
        const next = nextBall(counts)!;
        const standing = next.freshRack ? 10 : 10 - counts[counts.length - 1];
        // Lean towards strikes and spares sometimes, so the tenth frame's extra balls come up often.
        const r = rng();
        counts.push(r < 0.25 ? standing : Math.floor(rng() * (standing + 1)));
        expect(counts.length).toBeLessThanOrEqual(MAX_BALLS);
      }
      const total = finalTotal(counts)!;
      expect(total).toBeGreaterThanOrEqual(0);
      expect(total).toBeLessThanOrEqual(300);
      const sheet = scoreSheet(counts);
      expect(sheet.frames).toHaveLength(FRAMES);
      expect(sheet.complete).toBe(true);
      const runs = sheet.frames.map((f) => f.total!);
      for (let i = 1; i < runs.length; i++) expect(runs[i]).toBeGreaterThanOrEqual(runs[i - 1]);
      expect(nextBall(counts)).toBeNull();
    }
  });
});
