import { createHmac, randomBytes } from "node:crypto";
import type { WordTilesRandom } from "@/lib/games/word-tiles/rules";

// The randomness of a shared Word Tiles match (Games hub Phase 6), SERVER-ONLY: the bag's order and every exchange's
// re-mix come from GameMatch.secretSeed, 32 random bytes made when the invite is created and never sent to a browser.
// Each label ("bag", "exchange:<turn>") gets its own stream: HMAC-SHA256(secret, "<label>:<block>") read 4 bytes at a
// time, so knowing one's own racks (or the whole public game) tells nothing about the order of the tiles still in the
// bag. Only matches-data.ts imports this file (matches-guards.test.ts). Tests: matches.test.ts ("word tiles").

/** A new match secret: 32 random bytes as hex. */
export function newWordTilesMatchSecret(): string {
  return randomBytes(32).toString("hex");
}

/** Whether a stored value looks like a secret this file made. */
export function isWordTilesMatchSecret(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

export function wordTilesMatchRandom(secret: string): WordTilesRandom {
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
