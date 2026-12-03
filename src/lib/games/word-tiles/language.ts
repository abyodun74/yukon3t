// Word Tiles languages (Games hub Phase 6), pure and client-safe. ENGLISH ONLY for now (owner decision): one tile set
// and one dictionary. Everything language-specific lives behind WordTilesLanguage, so adding a language later is a new
// entry here (alphabet, tile counts and values, word lengths), a new dictionary artefact built by
// scripts/build-word-tiles-dictionary.ts from a freely licensed list (with its licence note next to it) and its loader in
// dictionary-client.ts / dictionary-server.ts; the rules, the computer and the boards take the tile set and dictionary as
// arguments and never name a letter themselves. Limits of the current formats (documented in CLAUDE.md): one tile = one
// letter, an alphabet of at most 26 letters for the dictionary text format, and move tokens write a tile as its letter
// (a language with two-letter tiles would need tile codes there). Tests: rules.test.ts, dictionary.test.ts.
//
// The English tile set is OUR OWN, not the commercial game's: 100 tiles (98 letters + 2 blanks). Counts and values were
// derived from the letter frequencies of the 2-8 letter words of the dictionary itself (counts roughly proportional to
// frequency^0.85 over 98 tiles, at least one of each letter; values roughly 1.45 x (-log2(share) - 3.2), at least 1),
// then adjusted by hand for play: S held to 5 because the word list is full of plurals and S hooks are strong, vowels
// kept to 36 so racks don't clog with them, Q (which has no QU tile) 9 rather than higher so it stays playable, and K at
// 6 with a single tile. Total face value 199 (rules.test.ts pins the whole set). A rack using all seven tiles earns the full-rack bonus, 40.

export const WORD_TILES_LANGUAGES = ["en"] as const;
export type WordTilesLanguage = (typeof WORD_TILES_LANGUAGES)[number];

/** The rack size: seven tiles. */
export const RACK_SIZE = 7;

/** The tile a blank is written as in a rack or the bag. */
export const BLANK = "?";

export type TileSet = {
  language: WordTilesLanguage;
  /** Upper-case letters in dictionary order (letter index = position). */
  alphabet: string;
  /** Tiles of each letter, by letter index. */
  counts: readonly number[];
  /** Face value of each letter, by letter index (a blank is always 0). */
  values: readonly number[];
  /** Blank tiles (each stands for any letter, chosen when played, worth 0). */
  blanks: number;
  /** Shortest and longest word the dictionary keeps (15 = the board's width). */
  minWord: number;
  maxWord: number;
  /** Bonus for playing all seven rack tiles in one move. */
  fullRackBonus: number;
  /** The vowels (the computer's rack-balance heuristic, bot.ts). */
  vowels: string;
};

const EN_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
// A  B  C  D  E   F  G  H  I  J  K  L  M  N  O  P  Q  R  S  T  U  V  W  X  Y  Z
const EN_COUNTS = [8, 2, 3, 4, 11, 2, 2, 3, 7, 1, 1, 5, 3, 6, 7, 3, 1, 7, 5, 6, 3, 2, 2, 1, 2, 1];
const EN_VALUES = [1, 4, 3, 2, 1, 4, 3, 3, 1, 9, 6, 1, 3, 1, 1, 3, 9, 1, 1, 1, 2, 5, 4, 7, 4, 8];

export const ENGLISH_TILES: TileSet = {
  language: "en",
  alphabet: EN_ALPHABET,
  counts: EN_COUNTS,
  values: EN_VALUES,
  blanks: 2,
  minWord: 2,
  maxWord: 15,
  fullRackBonus: 40,
  vowels: "AEIOU",
};

export const TILE_SETS: Readonly<Record<WordTilesLanguage, TileSet>> = { en: ENGLISH_TILES };

/** Face value of a tile (a letter; a blank or anything else is 0). */
export function tileValue(set: TileSet, tile: string): number {
  const i = set.alphabet.indexOf(tile);
  return i < 0 ? 0 : set.values[i];
}

/** Every tile of a full bag in a fixed order (letters in alphabet order, then the blanks), before any shuffle. */
export function fullBag(set: TileSet): string {
  let out = "";
  for (let i = 0; i < set.alphabet.length; i++) out += set.alphabet[i].repeat(set.counts[i]);
  return out + BLANK.repeat(set.blanks);
}

/** Sum of the face values of a rack (what an unplayed rack is worth at the end). */
export function rackValue(set: TileSet, rack: string): number {
  let sum = 0;
  for (const tile of rack) sum += tileValue(set, tile);
  return sum;
}
