import { describe, expect, it } from "vitest";
import {
  DEALS_PER_LEVEL,
  DEAL_TICKET_DEVICE_MARGIN_MS,
  DEAL_TICKET_MAX_AGE_MS,
  dealNumber,
  dealSeed,
  dealView,
  isTicketUsable,
  minPlayMs,
  nextDeal,
  waitBeforeCheckMs,
} from "@/lib/games/deals";
import { hashString, nextRandom, seededRandom, shuffled } from "@/lib/games/seeded";
import { seededRandom as sudokuSeededRandom } from "@/lib/games/sudoku/generator";

// Seeded deals: ids in the shared puzzle-id grammar, a stable seed per game and id, and the next uncleared deal
// offered like Sudoku's next puzzle. Plus the shared generator they all use.

describe("seeded generator", () => {
  it("is mulberry32, the same one Sudoku's bank was made with", () => {
    const a = seededRandom(7);
    const b = sudokuSeededRandom(7);
    for (let i = 0; i < 20; i++) expect(a()).toBe(b());
    // Stepping with an explicit state gives the same sequence.
    let state = 7;
    const c = seededRandom(7);
    for (let i = 0; i < 20; i++) {
      const step = nextRandom(state);
      state = step.state;
      expect(step.value).toBe(c());
      expect(step.value >= 0 && step.value < 1).toBe(true);
      expect(Number.isInteger(step.state) && step.state >= 0 && step.state < 2 ** 32).toBe(true);
    }
    expect([...shuffled([1, 2, 3, 4, 5], seededRandom(1))].sort()).toEqual([1, 2, 3, 4, 5]);
    expect(hashString("a")).toBe(hashString("a"));
    expect(hashString("a")).not.toBe(hashString("b"));
  });
});

describe("deals", () => {
  it("names deals like puzzles and checks the level", () => {
    expect(DEALS_PER_LEVEL).toBe(99);
    expect(dealNumber("b07")).toBe(7);
    expect(dealNumber("e99")).toBe(99);
    for (const bad of ["b00", "b100", "x01", "b1", ""]) expect(dealNumber(bad)).toBeNull();
    expect(dealView("memory", "beginner", "b07")).toEqual({ id: "b07", difficulty: "beginner", seed: dealSeed("memory", "b07") });
    expect(dealView("memory", "expert", "b07")).toBeNull();
    expect(dealView("merge", "expert", "e00")).toBeNull();
  });

  it("gives each game and deal its own stable seed", () => {
    const seeds = new Set<number>();
    for (const game of ["memory", "merge"] as const) {
      for (const letter of ["b", "i", "e"]) {
        for (let n = 1; n <= DEALS_PER_LEVEL; n++) seeds.add(dealSeed(game, `${letter}${String(n).padStart(2, "0")}`));
      }
    }
    expect(seeds.size).toBe(2 * 3 * DEALS_PER_LEVEL);
    expect(dealSeed("merge", "b01")).toBe(dealSeed("merge", "b01"));
  });

  it("offers the next uncleared deal after the current one, wrapping, then replays once all are cleared", () => {
    expect(nextDeal("memory", "beginner", []).id).toBe("b01");
    expect(nextDeal("memory", "beginner", ["b01", "b02"]).id).toBe("b03");
    expect(nextDeal("memory", "beginner", [], "b05").id).toBe("b06");
    expect(nextDeal("memory", "beginner", [], "b99").id).toBe("b01");
    expect(nextDeal("memory", "beginner", ["b01"], "b99").id).toBe("b02");
    expect(nextDeal("memory", "intermediate", [], "b05").id).toBe("i01");
    const all = Array.from({ length: DEALS_PER_LEVEL }, (_, i) => `b${String(i + 1).padStart(2, "0")}`);
    expect(nextDeal("merge", "beginner", all, "b10").id).toBe("b11");
    expect(nextDeal("merge", "beginner", [], "b10").seed).toBe(dealSeed("merge", "b11"));
  });
});

describe("plausibility floor (shared by the server's check and the board's wait)", () => {
  it("is a constant minimum plus a time per flip (Memory) or move (Merge)", () => {
    expect(minPlayMs("memory", 0)).toBe(3000);
    expect(minPlayMs("memory", 12)).toBe(3000 + 12 * 250);
    expect(minPlayMs("merge", 1000)).toBe(3000 + 1000 * 150);
  });

  it("makes a board wait only for what's left of the floor since it got the deal", () => {
    const at = 1_000_000;
    expect(waitBeforeCheckMs("memory", 12, at, at)).toBe(6000);
    expect(waitBeforeCheckMs("memory", 12, at, at + 4000)).toBe(2000);
    expect(waitBeforeCheckMs("memory", 12, at, at + 60_000)).toBe(0);
    // A clock that went backwards never makes it wait longer than the floor itself.
    expect(waitBeforeCheckMs("merge", 10, at, at - 3_600_000)).toBe(minPlayMs("merge", 10));
  });

  it("keeps a saved ticket only while it can still check a game", () => {
    const now = 5_000_000_000;
    expect(isTicketUsable(now - 1000, now)).toBe(true);
    expect(isTicketUsable(now + 30_000, now)).toBe(true);
    expect(isTicketUsable(now + 120_000, now)).toBe(false);
    expect(isTicketUsable(now - (DEAL_TICKET_MAX_AGE_MS - DEAL_TICKET_DEVICE_MARGIN_MS) + 1, now)).toBe(true);
    expect(isTicketUsable(now - (DEAL_TICKET_MAX_AGE_MS - DEAL_TICKET_DEVICE_MARGIN_MS), now)).toBe(false);
    expect(isTicketUsable(Number.NaN, now)).toBe(false);
  });
});
