import type { MatchSpaceView } from "@/lib/games/matches";

// Where a Ghost Racing run is listed or shared, as the two pickers (racing-shared.tsx, racing-share.tsx) choose it: the
// fixed first option "Your connections" or one of the person's Circles and Collabs, by `<kind>:<id>`.

/** The pickers' fixed first option: runs shared with connections (no Circle or Collab). */
export const CONNECTIONS_KEY = "CONNECTION";

export type GhostVenueChoice = { kind: "CONNECTION" } | { kind: MatchSpaceView["kind"]; id: string };

export const spaceChoiceKey = (space: Pick<MatchSpaceView, "kind" | "id">) => `${space.kind}:${space.id}`;

/**
 * The choice to keep once the spaces have (re)loaded: the current one while it is still offered, otherwise the fixed
 * "Your connections" option (also for nothing chosen yet, or a Circle or Collab that has gone since).
 */
export function settleVenueChoice(current: string, spaces: readonly Pick<MatchSpaceView, "kind" | "id">[]): string {
  if (current !== CONNECTIONS_KEY && spaces.some((s) => spaceChoiceKey(s) === current)) return current;
  return CONNECTIONS_KEY;
}

/** The venue a choice names, or null when it names nothing offered. */
export function venueOfChoice(choice: string, spaces: readonly MatchSpaceView[]): GhostVenueChoice | null {
  if (choice === CONNECTIONS_KEY) return { kind: "CONNECTION" };
  const space = spaces.find((s) => spaceChoiceKey(s) === choice);
  return space ? { kind: space.kind, id: space.id } : null;
}
