import { describe, expect, it, vi } from "vitest";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";
import type { MatchVenueView } from "@/lib/games/matches";

vi.mock("@/app/actions/game-matches", () => ({}));
vi.mock("@/components/games/games-text", () => ({ useGamesText: () => null }));

const { venueHeader, venueName } = await import("@/components/games/match-parts");

const circle: MatchVenueView = { kind: "CIRCLE", id: "ckcircle00000000000000001", name: "Book Club" };
const collab: MatchVenueView = { kind: "COLLAB", id: "ckcollab00000000000000001", name: "Garden plans" };
const connection: MatchVenueView = { kind: "CONNECTION", id: null, name: null };

describe("a match's venue in its header and lines (Phase C)", () => {
  it("keeps the Circle and Collab header exactly as before, and gives a game between connections its own phrase, in every language", () => {
    for (const [language, dictionary] of Object.entries(DICTIONARIES)) {
      const tt = dictionary.games.four.together;
      expect(venueHeader(circle, tt), language).toBe(tt.inSpace.replace("{space}", "Book Club"));
      expect(venueHeader(collab, tt), language).toBe(tt.inSpace.replace("{space}", "Garden plans"));
      expect(venueHeader(connection, tt), language).toBe(tt.betweenConnections);
      expect(tt.betweenConnections.trim(), language).not.toBe("");
      expect(tt.betweenConnections, language).not.toContain("{");
      // Never the "In Connections" construction.
      expect(venueHeader(connection, tt), language).not.toBe(tt.inSpace.replace("{space}", tt.spaceConnections));
      expect(venueName(circle, tt), language).toBe("Book Club");
      expect(venueName(connection, tt), language).toBe(tt.spaceConnections);
    }
    expect(venueHeader(connection, DICTIONARIES.en.games.four.together)).toBe("Between connections");
    expect(venueHeader(circle, DICTIONARIES.en.games.four.together)).toBe("In Book Club");
  });
});
