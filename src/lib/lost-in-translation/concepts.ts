// SERVER-ONLY: the concepts of Lost in Translation (rules: src/lib/lost-in-translation.ts). Imported only by
// src/lib/lost-in-translation-data.ts and the other files in this folder (lost-in-translation.test.ts enforces it): the
// per-language text holds every accepted answer and both clue facets, and a browser must only ever get its own facet.

/** Every concept, by level (1 everyday objects, 2 abstract concepts, 3 idioms, 4 proverbs, 5 cross-language traps). */
export const LIT_CONCEPTS = [
  { key: "umbrella", level: 1 },
  { key: "key", level: 1 },
  { key: "mirror", level: 1 },
  { key: "pillow", level: 1 },
  { key: "jealousy", level: 2 },
  { key: "hope", level: 2 },
  { key: "curiosity", level: 2 },
  { key: "courage", level: 2 },
  // Level 3: the target is the idiom's meaning, as one key word.
  { key: "heavyRain", level: 3 },
  { key: "expensive", level: 3 },
  { key: "idleness", level: 3 },
  { key: "secret", level: 3 },
  // Level 4: the target is the key word of the proverb's moral.
  { key: "practice", level: 4 },
  { key: "appearances", level: 4 },
  { key: "unity", level: 4 },
  { key: "patience", level: 4 },
  // Level 5: a false friend sits in the clues, and the obvious "translation" of it is wrong.
  { key: "pregnant", level: 5 },
  { key: "library", level: 5 },
  { key: "currently", level: 5 },
  { key: "factory", level: 5 },
] as const;

export type LitConceptKey = (typeof LIT_CONCEPTS)[number]["key"];

type Three = readonly [string, string, string];

/**
 * One concept in one language. `answers[0]` is the word shown once the round is solved; the rest are common variants
 * (other spellings, a regional word, the verb or adjective form). Facets `a` and `b` are three clues each, written the
 * way a speaker of that language would put it: never containing an answer in any language, and each facet alone
 * leaving the concept open until the other facet is added.
 */
export type LitConceptText = { answers: readonly string[]; a: Three; b: Three };

export type LitLocaleText = Record<LitConceptKey, LitConceptText>;
