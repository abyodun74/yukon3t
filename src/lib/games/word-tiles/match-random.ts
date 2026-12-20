import { isMatchSecret, matchRandom, newMatchSecret } from "@/lib/games/match-random";
import type { WordTilesRandom } from "@/lib/games/word-tiles/rules";

// The randomness of a shared Word Tiles match (Games hub Phase 6), SERVER-ONLY: the bag's order and every exchange's
// re-mix come from GameMatch.secretSeed, 32 random bytes made when the invite is created and never sent to a browser.
// Each label ("bag", "exchange:<turn>") gets its own stream: HMAC-SHA256(secret, "<label>:<block>") read 4 bytes at a
// time, so knowing one's own racks (or the whole public game) tells nothing about the order of the tiles still in the
// bag. The stream itself lives in the neutral ../match-random.ts (Bowling online uses it too); the numbers are exactly
// the ones this file always gave (pinned in match-random.test.ts). Importers are guard-tested (games-guards.test.ts).
// Tests: matches.test.ts ("word tiles").

/** A new match secret: 32 random bytes as hex. */
export function newWordTilesMatchSecret(): string {
  return newMatchSecret();
}

/** Whether a stored value looks like a secret this file made. */
export function isWordTilesMatchSecret(value: unknown): value is string {
  return isMatchSecret(value);
}

export function wordTilesMatchRandom(secret: string): WordTilesRandom {
  return matchRandom(secret);
}
