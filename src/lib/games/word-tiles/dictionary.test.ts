import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { EN_DAWG, EN_SOURCE_LINES, EN_SOURCE_SHA256, EN_WORD_COUNT, EN_WORDS_SHA256 } from "@/lib/games/word-tiles/dictionary/en.generated";
import { dawgWords, decodeDawgText, makeDawg } from "@/lib/games/word-tiles/dawg";
import { buildDawgText, filterWords } from "@/lib/games/word-tiles/dawg-build";
import { ENGLISH_TILES } from "@/lib/games/word-tiles/language";
import { wordTilesDictionary } from "@/lib/games/word-tiles/dictionary-server";

// The committed Word Tiles dictionary artefact: it decodes, it is exactly what a fresh build of its own words gives
// (so nobody can edit it by hand or change the builder without re-running scripts/build-word-tiles-dictionary.ts), its
// word count and hash are the recorded ones, the licence note sits next to it, and lookups behave.

const ROOT = process.cwd();
const words = dawgWords(wordTilesDictionary());

describe("the English dictionary artefact", () => {
  it("decodes to the recorded words: count and SHA-256 of the list", () => {
    expect(words.length).toBe(EN_WORD_COUNT);
    expect(EN_WORD_COUNT).toBe(168551);
    expect(createHash("sha256").update(words.join("\n")).digest("hex")).toBe(EN_WORDS_SHA256);
    expect(EN_SOURCE_LINES).toBe(172823);
  });

  it("is exactly a fresh build of those words", () => {
    // The words a fresh filter keeps are themselves (2-15 letters A-Z, sorted, unique), and building them again gives
    // the committed text byte for byte.
    expect(filterWords(words, ENGLISH_TILES.alphabet, 2, 15)).toEqual(words);
    expect(buildDawgText(words, ENGLISH_TILES.alphabet)).toBe(EN_DAWG);
  }, 60_000);

  it("keeps only 2-15 letter words of A-Z", () => {
    expect(words.filter((w) => !/^[A-Z]{2,15}$/.test(w))).toEqual([]);
    expect(words.filter((w) => w.length === 15).length).toBeGreaterThan(1000);
  });

  it("has its licence and provenance note, which records the same source hash", () => {
    const note = path.join(ROOT, "src/lib/games/word-tiles/dictionary/WORD-LIST-LICENSE.md");
    expect(existsSync(note)).toBe(true);
    const text = readFileSync(note, "utf8");
    expect(text).toMatch(/public domain/i);
    expect(text).toMatch(/ENABLE/);
    expect(text).toContain(EN_SOURCE_SHA256);
    expect(text).toMatch(/herewith formally released into the Public Domain/);
    expect(readFileSync(path.join(ROOT, "scripts/build-word-tiles-dictionary.ts"), "utf8")).toContain(EN_SOURCE_SHA256);
  });

  it("looks words up", () => {
    const dict = wordTilesDictionary();
    for (const w of ["AA", "QAT", "ZAX", "CAT", "WORDS", "QUIXOTIC", "ZYZZYVAS", "KNICKKNACK", "RAZZMATAZZES"]) expect(dict.has(w), w).toBe(true);
    for (const w of ["", "A", "Q", "XQ", "CATZ", "QWERTYUIOP", "cat", "CAT1", "ABCDEFGHIJKLMNOP"]) expect(dict.has(w), w).toBe(false);
    // Prefixes of words aren't words unless they are.
    expect(dict.has("QUIXOTI")).toBe(false);
  });
});

describe("the DAWG format", () => {
  it("round-trips any small list and refuses malformed text", () => {
    const list = filterWords(["cat", "cats", "car", "cars", "dog", "do", "a", "zebra", "CAT"], ENGLISH_TILES.alphabet, 2, 15);
    expect(list).toEqual(["CAR", "CARS", "CAT", "CATS", "DO", "DOG", "ZEBRA"]);
    const text = buildDawgText(list, ENGLISH_TILES.alphabet);
    const dawg = makeDawg(decodeDawgText(text, 26), ENGLISH_TILES.alphabet, list.length);
    expect(dawgWords(dawg)).toEqual(list);
    expect(dawg.has("CA")).toBe(false);
    expect(dawg.has("DO")).toBe(true);
    expect(() => decodeDawgText("ab", 26)).toThrow();
    expect(() => decodeDawgText("a{zzz.", 26)).toThrow();
    expect(() => decodeDawgText("a#.", 26)).toThrow();
    expect(() => buildDawgText(["B", "A"], ENGLISH_TILES.alphabet)).toThrow();
  });
});
