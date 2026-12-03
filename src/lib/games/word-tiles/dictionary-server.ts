import { EN_DAWG, EN_WORD_COUNT } from "@/lib/games/word-tiles/dictionary/en.generated";
import { decodeDawgText, makeDawg, type Dawg } from "@/lib/games/word-tiles/dawg";
import { TILE_SETS, type WordTilesLanguage } from "@/lib/games/word-tiles/language";

// The Word Tiles dictionary for server code (the solo check in actions/games.ts and the match referee in
// matches-data.ts): the committed artefact, imported statically and decoded once per server instance (a linear pass,
// a few milliseconds). Only server code imports this file (games-guards.test.ts): a browser bundle must never pull the
// half-megabyte artefact in statically; the Word Tiles screen loads it on demand (dictionary-client.ts).

const cache = new Map<WordTilesLanguage, Dawg>();

export function wordTilesDictionary(language: WordTilesLanguage = "en"): Dawg {
  const hit = cache.get(language);
  if (hit) return hit;
  const alphabet = TILE_SETS[language].alphabet;
  const dawg = makeDawg(decodeDawgText(EN_DAWG, alphabet.length), alphabet, EN_WORD_COUNT);
  cache.set(language, dawg);
  return dawg;
}
