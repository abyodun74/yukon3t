import { describe, expect, it } from "vitest";
import { isMatchSecret, matchRandom, matchSecretCacheKey, newMatchSecret } from "@/lib/games/match-random";
import { isWordTilesMatchSecret, newWordTilesMatchSecret, wordTilesMatchRandom } from "@/lib/games/word-tiles/match-random";

// The server-only randomness of a match (Word Tiles' bag, Bowling's release wobble): Word Tiles' numbers are pinned, so
// moving the HMAC stream to this neutral file changed none of its outputs; streams are per secret and per label.

const SECRET = "00".repeat(31) + "2a";

describe("match randomness", () => {
  it("gives Word Tiles exactly the numbers it gave before the move (pinned)", () => {
    const bag = wordTilesMatchRandom(SECRET)("bag");
    expect([bag(), bag(), bag()]).toEqual([0.22291551250964403, 0.5458114589564502, 0.8825028366409242]);
    const exchange = wordTilesMatchRandom(SECRET)("exchange:3");
    expect([exchange(), exchange(), exchange()]).toEqual([0.24524917383678257, 0.43427513050846756, 0.16306281322613358]);
    // The neutral stream is the same function, and a long stream (several HMAC blocks) agrees too.
    const a = wordTilesMatchRandom(SECRET)("bag");
    const b = matchRandom(SECRET)("bag");
    for (let i = 0; i < 40; i++) expect(a()).toBe(b());
  });

  it("makes 32-byte hex secrets, different every time, which both checks accept", () => {
    const one = newMatchSecret();
    const two = newWordTilesMatchSecret();
    expect(one).toMatch(/^[0-9a-f]{64}$/);
    expect(two).toMatch(/^[0-9a-f]{64}$/);
    expect(one).not.toBe(two);
    expect(isMatchSecret(one) && isWordTilesMatchSecret(one)).toBe(true);
    for (const bad of [null, undefined, "", "abc", "G".repeat(64), "A".repeat(64), 42]) {
      expect(isMatchSecret(bad)).toBe(false);
      expect(isWordTilesMatchSecret(bad)).toBe(false);
    }
  });

  it("depends on the secret and the label, and stays in [0, 1)", () => {
    const other = "11".repeat(32);
    const first = (secret: string, label: string) => matchRandom(secret)(label)();
    expect(first(SECRET, "release:0:0")).not.toBe(first(other, "release:0:0"));
    expect(first(SECRET, "release:0:0")).not.toBe(first(SECRET, "release:0:1"));
    expect(first(SECRET, "release:0:0")).not.toBe(first(SECRET, "release:1:0"));
    expect(first(SECRET, "release:0:0")).toBe(first(SECRET, "release:0:0"));
    const g = matchRandom(newMatchSecret())("x");
    for (let i = 0; i < 1000; i++) {
      const v = g();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it("keys a replay cache by match and secret without containing the secret", () => {
    const key = matchSecretCacheKey("cmatch1", SECRET);
    expect(key).toMatch(/^cmatch1:[0-9a-f]{16}$/);
    expect(key).not.toContain(SECRET);
    expect(matchSecretCacheKey("cmatch1", SECRET)).toBe(key);
    expect(matchSecretCacheKey("cmatch1", "11".repeat(32))).not.toBe(key);
    expect(matchSecretCacheKey("cmatch2", SECRET)).not.toBe(key);
  });
});
