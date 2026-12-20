// A Bowling match's format (Bowling online: Quick game), pure and client-safe, kept apart from the match adapter
// (match.ts) so the invite picker and the validation import these few constants without the physics.
// - "full": the ten-frame game (every Bowling match made before Quick games; stored as GameMatch.level NULL);
// - "quick": a Quick game, three throws each at a full rack, the pins added up, always a single game (stored as
//   GameMatch.level BOWLING_QUICK_LEVEL; the migration's CHECK allows it on a single two-player Bowling game only).

export const BOWLING_MATCH_FORMATS = ["full", "quick"] as const;
export type BowlingMatchFormat = (typeof BOWLING_MATCH_FORMATS)[number];

/** GameMatch.level of a Quick game; NULL = the full game. */
export const BOWLING_QUICK_LEVEL = "quick";

/** Throws each player gets in a Quick game. */
export const BOWLING_QUICK_THROWS = 3;

/** A match's format from its stored level: a Quick game for exactly BOWLING_QUICK_LEVEL, the full game for anything else. */
export function bowlingFormatOf(level: string | null | undefined): BowlingMatchFormat {
  return level === BOWLING_QUICK_LEVEL ? "quick" : "full";
}
