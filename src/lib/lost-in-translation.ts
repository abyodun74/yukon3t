// Lost in Translation: a cooperative word game two connected people play from their 1:1 chat. Each round has a hidden
// concept (an everyday object, an abstract idea, an idiom's meaning, a proverb's moral, a cross-language trap). Each
// player gets three clues in their own app language, and the two get DIFFERENT clue facets, so neither can solve it
// alone: they talk it through in the chat. Either may answer, in any of the app's languages; a right answer completes
// the round for both. Three rounds make a game, from the pair's current level; finishing one moves the pair up a
// level together. Progress belongs to the pair (LostInTranslationPair): no scores, no record of who answered.
//
// Pure and client-safe: the rules and the browser's view. The concepts themselves (accepted answers, every clue) live
// in the server-only src/lib/lost-in-translation/ modules, read by src/lib/lost-in-translation-data.ts only
// (lost-in-translation.test.ts enforces it).

/** Levels: 1 everyday objects, 2 abstract concepts, 3 idioms, 4 proverbs, 5 cross-language traps. */
export const LIT_LEVELS = 5;
/** Rounds in one game, all from the same level. */
export const LIT_ROUNDS = 3;
/** Clues each player sees per round. */
export const LIT_CLUES_PER_FACET = 3;
/** Longest answer accepted as typed (before normalising). */
export const LIT_ANSWER_MAX = 60;

/** The two clue facets of a concept. Each player of a round sees one; together they point at the concept. */
export type LitFacet = "a" | "b";

/** A pair is stored once, under its lower user id first. */
export function litPairKey(userId: string, otherId: string): { userAId: string; userBId: string } {
  return userId < otherId ? { userAId: userId, userBId: otherId } : { userAId: otherId, userBId: userId };
}

/**
 * Which facet a player sees in a round. The pair's userA gets facet a in odd rounds and b in even ones, userB the
 * other, so the two always differ and neither always holds the same kind of clue.
 */
export function litFacetFor(isUserA: boolean, round: number): LitFacet {
  return isUserA === (round % 2 === 1) ? "a" : "b";
}

/** The level after finishing a game at `level`; the last level is played again once reached. */
export function litNextLevel(level: number): number {
  return Math.min(level + 1, LIT_LEVELS);
}

// Leading articles (and English "to") dropped from a typed answer, so "the umbrella", "l'ombrello" and "der Schirm"
// match like the bare word. Only as a first word followed by something else.
const LEADING_WORDS = new Set([
  "the", "a", "an", "to",
  "el", "la", "los", "las", "un", "una", "unos", "unas",
  "le", "les", "l", "une", "des", "du",
  "o", "os", "as", "um", "uma",
  "il", "lo", "i", "gli", "uno",
  "der", "die", "das", "den", "dem", "ein", "eine", "einen",
]);

/**
 * An answer as it is compared, in any of the app's languages: lower case; Latin accents dropped (and German ß as ss);
 * Arabic short vowels, tatweel and hamza seats dropped, alef forms, teh marbuta and alef maqsura unified, a leading
 * "ال" dropped when at least three letters follow (so "الآن" is not read as "أن"); Devanagari nukta dropped and chandrabindu read as anusvara (the vowel signs themselves are kept); a
 * leading article dropped; then nothing but letters, their marks and digits kept, so spaces, hyphens, apostrophes and
 * punctuation never matter. Stored answers go through the same function, so the two always agree.
 */
export function normalizeLitAnswer(raw: string): string {
  let text = raw
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\u00df/g, "ss")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u064b-\u065f\u0670\u0640]/g, "")
    .replace(/[\u0622\u0623\u0625\u0671]/g, "\u0627")
    .replace(/\u0629/g, "\u0647")
    .replace(/\u0649/g, "\u064a")
    .replace(/\u093c/g, "")
    .replace(/\u0901/g, "\u0902");
  const words = text.split(/[\s'\u2019`-]+/).filter(Boolean);
  if (words.length > 1 && LEADING_WORDS.has(words[0])) words.shift();
  text = words.join("").replace(/[^\p{L}\p{M}\p{N}]/gu, "");
  if (text.startsWith("\u0627\u0644") && text.length >= 5) text = text.slice(2);
  return text.normalize("NFC");
}

/**
 * The three concepts of a new game from its level's pool: ones the pair hasn't finished first, in random order. When
 * fewer than three are left the pool starts over: the rest are drawn from the level's finished ones, and the level's
 * keys are cleared from the pair's finished list (the new game's own concepts go back on it as they are finished).
 */
export function drawGameConcepts(
  levelKeys: readonly string[],
  finishedKeys: readonly string[],
  random: () => number = Math.random,
): { conceptKeys: string[]; finishedKeys: string[] } {
  const finished = new Set(finishedKeys);
  const fresh = shuffle(levelKeys.filter((key) => !finished.has(key)), random);
  if (fresh.length >= LIT_ROUNDS) return { conceptKeys: fresh.slice(0, LIT_ROUNDS), finishedKeys: [...finishedKeys] };
  const refill = shuffle(levelKeys.filter((key) => finished.has(key)), random);
  const level = new Set(levelKeys);
  return {
    conceptKeys: [...fresh, ...refill].slice(0, LIT_ROUNDS),
    finishedKeys: finishedKeys.filter((key) => !level.has(key)),
  };
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** `finishedKeys` with `key` added once. */
export function withFinished(finishedKeys: readonly string[], key: string): string[] {
  return finishedKeys.includes(key) ? [...finishedKeys] : [...finishedKeys, key];
}

export type LitStatus = "OPEN" | "COMPLETED" | "ENDED";

/** What every message query that reaches a chat thread selects for a game card: no concept, nothing per person. */
export const LIT_CARD_SELECT = {
  select: { id: true as const, status: true as const, level: true as const, round: true as const },
};

/** A game card as the chat thread renders it (what LIT_CARD_SELECT reads). */
export type LitCardData = { id: string; status: LitStatus; level: number; round: number };

/**
 * What the browser gets for a game: where the pair is, and in an open game only the viewer's own three clues in their
 * own language. `solved` holds the words of the rounds already found, in the viewer's language. Never another facet,
 * never an unsolved concept or its answers.
 */
export type LitGameView = {
  gameId: string;
  status: LitStatus;
  level: number;
  round: number;
  clues: string[];
  solved: string[];
  /** The pair's level now: the next game's level once this one is completed. */
  pairLevel: number;
};

export type LitError =
  | "invalid"
  | "rate_limited"
  | "unavailable"
  | "not_found"
  | "hidden_locked"
  | "secret_chat"
  | "already_open"
  | "stale";
