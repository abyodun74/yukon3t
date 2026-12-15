import { describe, expect, it } from "vitest";
import { seededRandom } from "@/lib/games/seeded";
import { isComplete } from "@/lib/games/bowling/rules";
import { FULL_RACK } from "@/lib/games/bowling/physics";
import {
  ROLL_ANGLE_MAX,
  ROLL_ANGLE_MIN,
  ROLL_TOKEN_MAX_LENGTH,
  ROLL_X_MAX,
  ROLL_X_MIN,
  formatRoll,
  formatRolls,
  parseRoll,
  parseRolls,
  type Roll,
} from "@/lib/games/bowling/roll";
import { MAX_PLAYERS, isOver, leaders, newBowlingGame, playThrow, releaseWobble, totals, wobbleRange } from "@/lib/games/bowling/game";

// Throws as integer tokens (round trip, strict parsing, fuzz), the seeded release wobble (deterministic, within its
// range, wider for harder throws), and the 1-4 player game: turns by whole frames, fresh racks, a game over after ten
// frames each, and the winner of THAT game only (ties shared).

function randomRoll(rng: () => number): Roll {
  const int = (lo: number, hi: number) => lo + Math.floor(rng() * (hi - lo + 1));
  return { x: int(ROLL_X_MIN, ROLL_X_MAX), a: int(ROLL_ANGLE_MIN, ROLL_ANGLE_MAX), p: int(1, 100), h: int(-3, 3) };
}

describe("throw tokens", () => {
  it("round-trip every throw, with no -0 and the longest token within the cap", () => {
    expect(formatRoll({ x: -400, a: -600, p: 100, h: -3 })).toBe("x-400a-600p100h-3");
    expect("x-400a-600p100h-3".length).toBe(ROLL_TOKEN_MAX_LENGTH);
    expect(formatRoll({ x: -0, a: 0, p: 1, h: 0 })).toBe("x0a0p1h0");
    const rng = seededRandom(1);
    const rolls = Array.from({ length: 200 }, () => randomRoll(rng));
    expect(parseRolls(formatRolls(rolls), 200)).toEqual(rolls);
  });

  it("refuse anything out of range or malformed", () => {
    for (const bad of ["x401a0p50h0", "x0a601p50h0", "x0a0p0h0", "x0a0p101h0", "x0a0p50h4", "x-0a0p50h0", "x01a0p50h0", "x0a0p50", " x0a0p50h0", "x0a0p50h0 ", "X0a0p50h0"]) {
      expect(parseRoll(bad), bad).toBeNull();
    }
    expect(parseRolls("", 21)).toEqual([]);
    expect(parseRolls("x0a0p50h0  x0a0p50h0", 21)).toBeNull();
    expect(parseRolls(Array(22).fill("x0a0p50h0").join(" "), 21)).toBeNull();
  });

  it("fuzz: random strings never throw and parse only to in-range integers", () => {
    const rng = seededRandom(77);
    const alphabet = "xaph-0123456789 ";
    for (let i = 0; i < 5000; i++) {
      let s = "";
      const n = Math.floor(rng() * 24);
      for (let k = 0; k < n; k++) s += alphabet[Math.floor(rng() * alphabet.length)];
      const r = parseRolls(s, 21);
      if (r) for (const roll of r) expect(formatRoll(roll)).toMatch(/^x-?\d+a-?\d+p\d+h-?\d$/);
    }
  });
});

describe("the release wobble", () => {
  it("is seeded, stays within its range, keeps the curve, and grows with power", () => {
    const aimed = { x: 0, a: 0, p: 90, h: 2 };
    expect(releaseWobble(aimed, 5, 0, 3)).toEqual(releaseWobble(aimed, 5, 0, 3));
    expect(wobbleRange(100).angle).toBeGreaterThan(wobbleRange(10).angle);
    const rng = seededRandom(4);
    for (let i = 0; i < 500; i++) {
      const roll = randomRoll(rng);
      const r = releaseWobble(roll, i, i % 4, i % 21);
      const w = wobbleRange(roll.p);
      expect(Math.abs(r.a - roll.a)).toBeLessThanOrEqual(w.angle);
      expect(Math.abs(r.p - roll.p)).toBeLessThanOrEqual(w.power);
      expect(Math.abs(r.x - roll.x)).toBeLessThanOrEqual(w.x);
      expect(r.h).toBe(roll.h);
    }
  });
});

describe("a game for 1-4 players on one device", () => {
  it("takes turns by whole frames, racks fresh for each player, and ends after ten frames each", () => {
    for (let players = 1; players <= MAX_PLAYERS; players++) {
      const rng = seededRandom(players);
      let g = newBowlingGame(players, 1234 + players);
      let steps = 0;
      while (g.turn !== null) {
        const before = g.turn;
        const step = playThrow(g, randomRoll(rng))!;
        expect(step.thrown.player).toBe(before);
        expect(step.thrown.before).toBe(g.standing);
        g = step.game;
        if (g.turn !== null && g.turn !== before) expect(g.standing).toBe(FULL_RACK);
        steps++;
        expect(steps).toBeLessThanOrEqual(21 * players);
      }
      expect(isOver(g)).toBe(true);
      expect(g.counts.every((c) => isComplete(c))).toBe(true);
      expect(playThrow(g, { x: 0, a: 0, p: 50, h: 0 })).toBeNull();
      const t = totals(g);
      const top = Math.max(...t);
      expect(leaders(g)).toEqual(t.flatMap((v, i) => (v === top ? [i] : [])));
    }
  });

  it("is the same game from the same seed and throws", () => {
    const play = () => {
      const rng = seededRandom(42);
      let g = newBowlingGame(3, 999);
      while (g.turn !== null) g = playThrow(g, randomRoll(rng))!.game;
      return g;
    };
    expect(play()).toEqual(play());
    expect(leaders(newBowlingGame(2, 1))).toEqual([]);
  });
});
