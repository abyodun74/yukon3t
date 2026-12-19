import { describe, expect, it } from "vitest";
import { CONNECTIONS_KEY, settleVenueChoice, spaceChoiceKey, venueOfChoice } from "@/components/games/racing-venue";
import type { MatchSpaceView } from "@/lib/games/matches";

// The Ghost Racing pickers' venue choice (racing-shared.tsx, racing-share.tsx): "Your connections" is always offered, so
// a choice that no longer names an offered Circle or Collab falls back to it instead of leaving the list loading.

const circle: MatchSpaceView = { kind: "CIRCLE", id: "ccircle00001", name: "Runners" };
const collab: MatchSpaceView = { kind: "COLLAB", id: "ccollab00001", name: "Garden plan" };

describe("settleVenueChoice", () => {
  it("starts on Your connections", () => {
    expect(settleVenueChoice("", [circle, collab])).toBe(CONNECTIONS_KEY);
    expect(settleVenueChoice("", [])).toBe(CONNECTIONS_KEY);
  });

  it("keeps a choice that is still offered", () => {
    expect(settleVenueChoice(CONNECTIONS_KEY, [])).toBe(CONNECTIONS_KEY);
    expect(settleVenueChoice(spaceChoiceKey(circle), [circle, collab])).toBe("CIRCLE:ccircle00001");
    expect(settleVenueChoice(spaceChoiceKey(collab), [circle, collab])).toBe("COLLAB:ccollab00001");
  });

  it("falls back to Your connections when the chosen Circle or Collab has gone, or the spaces failed to load", () => {
    expect(settleVenueChoice(spaceChoiceKey(circle), [collab])).toBe(CONNECTIONS_KEY);
    expect(settleVenueChoice(spaceChoiceKey(collab), [])).toBe(CONNECTIONS_KEY);
    // Same id, other kind, is another place.
    expect(settleVenueChoice("COLLAB:ccircle00001", [circle])).toBe(CONNECTIONS_KEY);
    expect(settleVenueChoice("garbage", [circle])).toBe(CONNECTIONS_KEY);
  });

  it("always settles on a choice that names a venue", () => {
    for (const spaces of [[], [circle], [collab], [circle, collab]]) {
      for (const current of ["", CONNECTIONS_KEY, spaceChoiceKey(circle), spaceChoiceKey(collab), "CIRCLE:gone"]) {
        expect(venueOfChoice(settleVenueChoice(current, spaces), spaces), `${current} in ${spaces.length}`).not.toBeNull();
      }
    }
  });
});

describe("venueOfChoice", () => {
  it("names the venue a choice points at, with no name or extra field", () => {
    expect(venueOfChoice(CONNECTIONS_KEY, [])).toEqual({ kind: "CONNECTION" });
    expect(venueOfChoice(spaceChoiceKey(circle), [circle, collab])).toEqual({ kind: "CIRCLE", id: "ccircle00001" });
    expect(venueOfChoice(spaceChoiceKey(collab), [circle, collab])).toEqual({ kind: "COLLAB", id: "ccollab00001" });
  });

  it("is null for a choice that names nothing offered", () => {
    expect(venueOfChoice(spaceChoiceKey(circle), [collab])).toBeNull();
    expect(venueOfChoice("", [circle])).toBeNull();
  });
});
