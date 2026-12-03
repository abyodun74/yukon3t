import { describe, expect, it } from "vitest";
import { CLUBS, clubById, isClubId, kickerFor, opponentClub } from "@/lib/games/soccer/teams";
import { contrastRatio } from "@/lib/games/soccer/palette";

// The invented clubs: unique ids, names, initials and shirt numbers; readable shirt numbers on every kit (WCAG 4.5:1,
// so a player is told apart by number, not colour); the opponent is never the player's own club.

describe("clubs", () => {
  it("are unique and complete", () => {
    expect(CLUBS.length).toBeGreaterThanOrEqual(6);
    for (const key of ["id", "name", "short", "initials"] as const) {
      expect(new Set(CLUBS.map((c) => c[key])).size).toBe(CLUBS.length);
    }
    const allNames = CLUBS.flatMap((c) => [...c.kickers.map((p) => p.name), c.keeper.name]);
    expect(new Set(allNames).size).toBe(allNames.length);
    for (const club of CLUBS) {
      expect(club.kickers).toHaveLength(5);
      const numbers = [...club.kickers.map((p) => p.number), club.keeper.number];
      expect(new Set(numbers).size).toBe(numbers.length);
      for (const n of numbers) expect(Number.isInteger(n) && n >= 1 && n <= 99).toBe(true);
      expect(clubById(club.id)).toBe(club);
      expect(isClubId(club.id)).toBe(true);
      expect(kickerFor(club, 5)).toBe(club.kickers[0]);
    }
    expect(isClubId("nope")).toBe(false);
  });

  it("keeps every shirt number readable on its shirt (4.5:1)", () => {
    for (const club of CLUBS) {
      expect(contrastRatio(club.kit.number, club.kit.shirt), club.id).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(club.kit.keeperNumber, club.kit.keeperShirt), club.id).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("never gives the computer the player's own club", () => {
    for (const club of CLUBS) for (let seed = 0; seed < 50; seed++) expect(opponentClub(club.id, seed * 7919).id).not.toBe(club.id);
  });
});
