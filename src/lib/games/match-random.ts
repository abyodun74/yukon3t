import { createHmac, randomBytes } from "node:crypto";

// The server-only randomness of a shared match whose outcome must not be predictable from the browser (Word Tiles' bag
// and re-mixes, Games hub Phase 6; Bowling's release wobble, Bowling online): everything comes from
// GameMatch.secretSeed, 32 random bytes made when the match is created and never sent to a browser. Each label gets its
// own stream: HMAC-SHA256(secret, "<label>:<block>") read 4 bytes at a time, so knowing every number drawn so far tells
// nothing about the next label's numbers. Word Tiles reads it through word-tiles/match-random.ts (same function, same
// numbers). Server-only: importers are guard-tested (games-guards.test.ts). Tests: match-random.test.ts.

export type MatchRandom = (label: string) => () => number;

/** A new match secret: 32 random bytes as hex. */
export function newMatchSecret(): string {
  return randomBytes(32).toString("hex");
}

/** Whether a stored value looks like a secret this file made. */
export function isMatchSecret(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

export function matchRandom(secret: string): MatchRandom {
  const key = Buffer.from(secret, "hex");
  return (label) => {
    let block = 0;
    let bytes = Buffer.alloc(0);
    let offset = 0;
    return () => {
      if (offset + 4 > bytes.length) {
        bytes = createHmac("sha256", key).update(`${label}:${block++}`).digest();
        offset = 0;
      }
      const value = bytes.readUInt32BE(offset);
      offset += 4;
      return value / 4294967296;
    };
  };
}

/**
 * A replay-cache key for one match and its secret (the server's memory only): the match id plus a one-way tag of the
 * secret, so two matches (or one id reused with another secret, as in tests) never share an entry, and the key itself
 * never holds the secret.
 */
export function matchSecretCacheKey(matchId: string, secret: string): string {
  const tag = createHmac("sha256", Buffer.from(secret, "hex")).update("replay-cache").digest("hex").slice(0, 16);
  return `${matchId}:${tag}`;
}
