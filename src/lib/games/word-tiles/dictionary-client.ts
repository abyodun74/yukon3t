import { decodeDawgText, makeDawg, type Dawg } from "@/lib/games/word-tiles/dawg";
import { TILE_SETS, type WordTilesLanguage } from "@/lib/games/word-tiles/language";

// The Word Tiles dictionary for the browser: the same committed artefact as the server's (dictionary-server.ts), loaded
// with a dynamic import so it is its own chunk, fetched only when a Word Tiles board mounts (never with the hub or any
// other page) and served compressed like every script chunk (same origin, so the CSP needs nothing new). Decoded once
// per page load. A failed load is retried on the next call.

let pending: Promise<Dawg> | null = null;

export function loadWordTilesDictionary(language: WordTilesLanguage = "en"): Promise<Dawg> {
  if (!pending) {
    pending = import("@/lib/games/word-tiles/dictionary/en.generated")
      .then((mod) => {
        const alphabet = TILE_SETS[language].alphabet;
        return makeDawg(decodeDawgText(mod.EN_DAWG, alphabet.length), alphabet, mod.EN_WORD_COUNT);
      })
      .catch((err: unknown) => {
        pending = null;
        throw err;
      });
  }
  return pending;
}
