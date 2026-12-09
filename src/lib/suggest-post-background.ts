/*
 * "Suggest a suitable background" for a text post (Feed) or a text Story. Deterministic, pure, no network, no AI and
 * no analytics: cheap signals from the draft itself (length tier, mood words in the nine app languages, mood emoji,
 * exclamation / question density, script) pick one preset of the EXISTING catalogue (post-backgrounds.ts). The same
 * text always gives the same answer; the clock (time of day, holiday season) is an optional input that only breaks
 * ties or fills in when the text says nothing, and is never read implicitly.
 *
 * Only a catalogue key comes out of here, and only keys whose text color passes the WCAG 4.5:1 test; the server still
 * validates the key exactly as before (postBackgroundKeySchema), nothing here is trusted by it.
 */

import {
  POST_BACKGROUND_KEYS,
  STYLED_LEGACY_MAX_CHARS,
  STYLED_POST_MAX_CHARS,
  contrastRatio,
  worstContrast,
  type PostBackgroundKey,
} from "@/lib/post-backgrounds";
import {
  MOODS,
  MOOD_EMOJI,
  MOOD_WORDS,
  NEGATION_WORDS,
  SENSITIVE_EMOJI,
  SENSITIVE_WORDS,
  SOFT_LOSS_PHRASES,
  BARE_LOSS_VERBS,
  SENSITIVE_GAPS,
  WISTFUL_PHRASES,
  THING_WORDS,
  PERSON_WORDS,
  WORD_LANGUAGES,
  type Mood,
} from "@/lib/suggest-background-words";

export { MOODS, WORD_LANGUAGES, type Mood };

/** A draft shorter than this (after links are dropped) gets no suggestion unless a mood word or emoji is in it. */
export const SUGGEST_MIN_CHARS = 8;
/** Auto-apply (when the preference is on) is for text up to this many characters; longer text only gets a chip. */
export const AUTO_APPLY_MAX_CHARS = STYLED_LEGACY_MAX_CHARS;
/**
 * The only moods whose suggestion may be applied automatically (and only for text up to AUTO_APPLY_MAX_CHARS, when the
 * person has left the text box): clearly happy occasions. Every other mood (faith, grief, anger, motivation, nature,
 * calm, holiday) and every length-tier fallback is a one-tap chip suggestion only.
 */
export const AUTO_APPLY_MOODS: ReadonlySet<Mood> = new Set<Mood>(["birthday", "celebration", "love", "joy", "greeting"]);
/** Only this many leading characters are analysed (cheap on a 30,000-character draft). */
const ANALYSE_CHARS = 2000;
/** Minimum WCAG contrast of a suggestable preset's text color (same bar as post-backgrounds.test.ts). */
export const SUGGEST_MIN_CONTRAST = 4.5;

export type LengthTier = "short" | "medium" | "long";

export function lengthTier(length: number): LengthTier {
  if (length <= 90) return "short";
  if (length <= STYLED_LEGACY_MAX_CHARS) return "medium";
  return "long";
}

/** Preset per mood: [short and medium text, long text (calmer, easier to read at length)]. */
const MOOD_PRESETS: Record<Mood, readonly [PostBackgroundKey, PostBackgroundKey]> = {
  birthday: ["gold", "peach"],
  greeting: ["sky", "mint"],
  faith: ["glow", "violet"],
  love: ["crimson", "blush"],
  celebration: ["neon", "candy"],
  sad: ["midnight", "ink"],
  angry: ["ember", "ink"],
  holiday: ["aurora", "mint"],
  motivation: ["royal", "sky"],
  joy: ["sunflower", "peach"],
  nature: ["forest", "mint"],
  calm: ["ocean", "sky"],
};

/** What the text says nothing about: by length tier, then a quiet-hours / holiday-season tint when a clock is given. */
const NEUTRAL_PRESETS: Record<LengthTier, PostBackgroundKey> = { short: "violet", medium: "royal", long: "ink" };

/** The order moods win a tie in when nothing else decides (the more specific occasion first). */
const MOOD_PRIORITY: readonly Mood[] = MOODS;

export type SuggestClock = {
  /** Local hour 0-23. */
  hour?: number;
  /** Local month 1-12. */
  month?: number;
  /** Local day of month 1-31. */
  day?: number;
};

/** Moods that suit the hour, in preference order, only ever used to choose between moods that already tie. */
function clockPreference(clock: SuggestClock | undefined): readonly Mood[] {
  if (!clock) return [];
  const out: Mood[] = [];
  if (clock.month === 12 && clock.day !== undefined && clock.day >= 18 && clock.day <= 26) out.push("holiday");
  if (clock.hour !== undefined) {
    if (clock.hour >= 21 || clock.hour < 5) out.push("calm", "sad", "faith", "love");
    else if (clock.hour < 12) out.push("joy", "motivation", "nature");
  }
  return out;
}

export function isHolidaySeason(clock: SuggestClock | undefined): boolean {
  return clock?.month === 12 && clock.day !== undefined && clock.day >= 18 && clock.day <= 26;
}

export function isQuietHours(clock: SuggestClock | undefined): boolean {
  return clock?.hour !== undefined && (clock.hour >= 22 || clock.hour < 5);
}

// ---------------------------------------------------------------------------------------------------------------
// Matching

const STRIP_MARKS = new RegExp(`[${String.fromCharCode(0x300)}-${String.fromCharCode(0x36f)}${String.fromCharCode(0x64b)}-${String.fromCharCode(0x65f)}${String.fromCharCode(0x640)}]`, "g");
const ALEF_VARIANTS = new RegExp(`[${String.fromCharCode(0x622)}${String.fromCharCode(0x623)}${String.fromCharCode(0x625)}]`, "g");
const ALEF_MAKSURA = new RegExp(String.fromCharCode(0x649), "g");
const TEH_MARBUTA = new RegExp(String.fromCharCode(0x629), "g");

/** Lowercase, composed, with Latin accents and Arabic marks removed (Devanagari vowel signs are kept). */
// Emoji / text presentation selectors and zero-width spaces: never part of a word, never a word of their own.
const INVISIBLE_MARKS = new RegExp("[" + String.fromCharCode(0xfe0e, 0xfe0f, 0x200b) + "]", "g");

export function normalizeForMatch(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFD")
    .replace(STRIP_MARKS, "")
    .replace(INVISIBLE_MARKS, "")
    .replace(ALEF_VARIANTS, String.fromCharCode(0x627))
    .replace(ALEF_MAKSURA, String.fromCharCode(0x64a))
    .replace(TEH_MARBUTA, String.fromCharCode(0x647))
    .normalize("NFC");
}

const ARABIC_PREFIXES = ["وال", "بال", "كال", "فال", "لل", "ال", "و", "ب", "ل", "ف", "ك"] as const;

function normalizeWord(word: string): string {
  return normalizeForMatch(word);
}

let wordIndex: Map<string, Mood> | null = null;
let phraseIndex: { phrase: string; mood: Mood }[] | null = null;

/** Normalised single word -> mood, built once. A word listed under two moods keeps the first by priority. */
function words(): Map<string, Mood> {
  if (wordIndex) return wordIndex;
  const map = new Map<string, Mood>();
  for (const mood of MOOD_PRIORITY) {
    for (const lang of WORD_LANGUAGES) {
      for (const word of MOOD_WORDS[lang][mood]) {
        const key = normalizeWord(word);
        if (!key.includes(" ") && !map.has(key)) map.set(key, mood);
      }
    }
  }
  wordIndex = map;
  return map;
}

/** Listed entries of two or more words ("good morning"), normalised and matched on word boundaries. */
function phrases(): { phrase: string; mood: Mood }[] {
  if (phraseIndex) return phraseIndex;
  const list: { phrase: string; mood: Mood }[] = [];
  for (const mood of MOOD_PRIORITY) {
    for (const lang of WORD_LANGUAGES) {
      for (const word of MOOD_WORDS[lang][mood]) {
        const key = normalizeWord(word);
        if (key.includes(" ")) list.push({ phrase: ` ${key} `, mood });
      }
    }
  }
  phraseIndex = list;
  return list;
}

type SensitiveIndex = { gaps: RegExp[]; bare: string[]; words: Set<string>; phrases: string[]; soft: string[]; things: Set<string>; people: Set<string> };
let sensitiveIndex: SensitiveIndex | null = null;
function sensitiveEntries(): SensitiveIndex {
  if (sensitiveIndex) return sensitiveIndex;
  const set = new Set<string>();
  const list: string[] = [];
  const soft = new Set<string>();
  for (const lang of WORD_LANGUAGES) for (const entry of SOFT_LOSS_PHRASES[lang] ?? []) soft.add(` ${normalizeWord(entry)} `);
  const softList: string[] = [];
  for (const lang of WORD_LANGUAGES) {
    for (const entry of SENSITIVE_WORDS[lang]) {
      const key = normalizeWord(entry);
      if (soft.has(` ${key} `)) softList.push(` ${key} `);
      else if (!key.includes(" ")) set.add(key);
      else list.push(` ${key} `);
    }
  }
  sensitiveIndex = {
    gaps: SENSITIVE_GAPS.map(([a, b]) => new RegExp(` ${normalizeWord(a)}( \\S+){1,3} ${normalizeWord(b)} `)),
    bare: BARE_LOSS_VERBS.map((v) => ` ${normalizeWord(v)} `),
    words: set,
    phrases: list,
    soft: softList,
    things: new Set(THING_WORDS.map(normalizeWord)),
    people: new Set(PERSON_WORDS.map(normalizeWord)),
  };
  return sensitiveIndex;
}

let negationIndex: Set<string> | null = null;
function negationWords(): Set<string> {
  if (negationIndex) return negationIndex;
  const set = new Set<string>();
  for (const lang of WORD_LANGUAGES) for (const word of NEGATION_WORDS[lang]) set.add(normalizeWord(word));
  negationIndex = set;
  return set;
}

const URL_PATTERN = /(?:https?:\/\/|www\.)\S+/gi;
const TOKEN_SPLIT = /[^\p{L}\p{M}\p{N}]+/u;
const HAS_WORD_CHAR = /[\p{L}\p{N}]/u;
/** Word tokens of a normalised text: a lone mark or symbol left over from an emoji never counts as a word. */
function wordTokens(normalized: string): string[] {
  return normalized.split(TOKEN_SPLIT).filter((t) => HAS_WORD_CHAR.test(t));
}

export type Script = "latin" | "arabic" | "devanagari" | "other";

/** The dominant script of the letters in a text (cheap; used for Arabic prefix handling and exposed for tests). */
export function dominantScript(text: string): Script {
  let latin = 0;
  let arabic = 0;
  let devanagari = 0;
  let other = 0;
  for (const ch of text.slice(0, ANALYSE_CHARS)) {
    const cp = ch.codePointAt(0)!;
    if (cp >= 0x0600 && cp <= 0x06ff) arabic++;
    else if (cp >= 0x0900 && cp <= 0x097f) devanagari++;
    else if (/\p{L}/u.test(ch)) {
      if (cp < 0x0250 || (cp >= 0x1e00 && cp <= 0x1eff)) latin++;
      else other++;
    }
  }
  const max = Math.max(latin, arabic, devanagari, other);
  if (max === 0) return "other";
  if (max === arabic) return "arabic";
  if (max === devanagari) return "devanagari";
  if (max === latin) return "latin";
  return "other";
}

/** Right-to-left text (mostly Arabic script). */
export function isRtlText(text: string): boolean {
  return dominantScript(text) === "arabic";
}

function arabicCandidates(token: string): string[] {
  const out = [token];
  for (const prefix of ARABIC_PREFIXES) {
    if (token.startsWith(prefix) && token.length - prefix.length >= 3) {
      const rest = token.slice(prefix.length);
      out.push(rest);
      if (rest.startsWith("ال") && rest.length - 2 >= 3) out.push(rest.slice(2));
      break;
    }
  }
  return out;
}

/** Text with links removed, trimmed, CRLF as one character (the textarea's own count). */
function cleaned(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(URL_PATTERN, " ").trim();
}

/** True when the draft is only links (no words, digits or emoji once the links are removed). */
export function isLinksOnly(text: string): boolean {
  const rest = text.replace(URL_PATTERN, " ");
  if (rest.length === text.length) return false;
  return !/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(rest);
}

type Scores = Record<Mood, number>;

function emptyScores(): Scores {
  return Object.fromEntries(MOODS.map((m) => [m, 0])) as Scores;
}

let emojiIndex: Map<string, Mood> | null = null;
function emojis(): Map<string, Mood> {
  if (emojiIndex) return emojiIndex;
  const map = new Map<string, Mood>();
  for (const mood of MOOD_PRIORITY) {
    for (const ch of MOOD_EMOJI[mood]) {
      if (!map.has(ch)) map.set(ch, mood);
    }
  }
  emojiIndex = map;
  return map;
}

/**
 * True when the draft touches a sensitive topic (death, serious illness, violence, abuse, politics, elections, war...):
 * no background is then suggested or applied automatically. Whole words in all nine languages (Arabic prefixes
 * handled) plus a few emoji; scans the whole draft (it is at most STYLED_POST_MAX_CHARS long when this is asked).
 */
export function hasSensitiveContent(text: string): boolean {
  const body = text.replace(URL_PATTERN, " ");
  for (const ch of body) {
    if (SENSITIVE_EMOJI.includes(ch)) return true;
  }
  const { words: set, phrases: list, soft, bare, gaps, things, people } = sensitiveEntries();
  const script = dominantScript(body);
  const tokens = wordTokens(normalizeForMatch(body));
  for (const raw of tokens) {
    const candidates = script === "arabic" ? arabicCandidates(raw) : [raw];
    for (const candidate of candidates) if (set.has(candidate)) return true;
  }
  // Multi-word entries ("rest in peace", "we lost") on the normalised token stream.
  const stream = ` ${tokens.join(" ")} `;
  for (const phrase of list) if (stream.includes(phrase)) return true;
  for (const gap of gaps) if (gap.test(stream)) return true;
  // Loss phrases ("we lost", "I lost", "lost my"): grief unless one of the next three words is clearly a thing (power,
  // keys, the game), none of the next six is a person word or a possessive, and the phrase does not end the text.
  // Every occurrence has to clear. A bare loss verb only blocks when a person word follows within six words.
  const peopleAfter = (after: string[]) => after.slice(0, 6).some((w) => people.has(w));
  for (const phrase of soft) {
    let at = stream.indexOf(phrase);
    while (at !== -1) {
      const rest = stream.slice(at + phrase.length - 1).trim();
      const after = rest === "" ? [] : rest.split(" ");
      const near = after.slice(0, 3);
      if (!near.some((w) => things.has(w)) || near.includes("s") || peopleAfter(after)) return true;
      at = stream.indexOf(phrase, at + 1);
    }
  }
  for (const verb of bare) {
    let at = stream.indexOf(verb);
    while (at !== -1) {
      const rest = stream.slice(at + verb.length - 1).trim();
      if (rest !== "" && peopleAfter(rest.split(" "))) return true;
      at = stream.indexOf(verb, at + 1);
    }
  }
  return false;
}

export type MoodReading = {
  /** The winning mood, or null when the text carries no signal. */
  mood: Mood | null;
  /** Whether a keyword or emoji (not just punctuation) was found. */
  signal: boolean;
  scores: Scores;
  /** True only when the draft is clear enough to decorate without a tap (see AUTO_APPLY_MOODS and readMood). */
  autoSafe: boolean;
};

/** How many words before a mood word a negation / apology marker still counts as "near" it. */
const NEGATION_WINDOW = 3;

/**
 * Reads the mood of a text. Pure and deterministic; `clock` only breaks ties, and a tie never favours a happy mood
 * over sadness or anger. `autoSafe` is true only when the winner is an AUTO_APPLY_MOODS mood, no sad / angry / faith
 * word or emoji is present, the happy mood leads any other mood clearly (at least twice its score, or the others are
 * absent) and no negation / apology marker stands within three words before a mood word.
 */
export function readMood(text: string, clock?: SuggestClock): MoodReading {
  const scores = emptyScores();
  const body = cleaned(text).slice(0, ANALYSE_CHARS);
  const index = words();
  const markers = negationWords();
  const script = dominantScript(body);
  const tokens = wordTokens(normalizeForMatch(body));
  const hitAt: number[] = [];
  const markerAt: number[] = [];
  let keywordHits = 0;
  tokens.forEach((raw, i) => {
    if (markers.has(raw) || (raw === "won" && tokens[i + 1] === "t")) markerAt.push(i);
    const candidates = script === "arabic" ? arabicCandidates(raw) : [raw];
    for (const candidate of candidates) {
      const mood = index.get(candidate);
      if (mood) {
        if (scores[mood] < 6) scores[mood] += 2;
        keywordHits++;
        hitAt.push(i);
        break;
      }
    }
  });
  // Multi-word entries ("good morning"): matched on the normalised token stream.
  const stream = ` ${tokens.join(" ")} `;
  for (const { phrase, mood } of phrases()) {
    const at = stream.indexOf(phrase);
    if (at !== -1) {
      if (scores[mood] < 6) scores[mood] += 2;
      keywordHits++;
      const before = stream.slice(0, at).trim();
      hitAt.push(before === "" ? 0 : before.split(" ").length);
    }
  }
  let emojiHits = 0;
  const emojiMap = emojis();
  for (const ch of body) {
    const cp = ch.codePointAt(0);
    if (cp === 0xfe0f || cp === 0x200d) continue;
    const mood = emojiMap.get(ch);
    if (mood) {
      if (scores[mood] < 9) scores[mood] += 3;
      emojiHits++;
    }
  }
  const signal = keywordHits + emojiHits > 0;
  const raw: Scores = { ...scores };

  // Punctuation density: only a nudge, never a signal on its own.
  const bangs = (body.match(/[!！❗]/g) ?? []).length;
  const questions = (body.match(/[?？؟]/g) ?? []).length;
  if (bangs >= 2) {
    scores.joy += 1;
    scores.celebration += 1;
    scores.angry += 1;
  }
  if (questions >= 2) scores.calm += 1;

  let best = 0;
  for (const mood of MOODS) best = Math.max(best, scores[mood]);
  // Punctuation alone (no word or emoji) is a hint too faint to colour a post by itself.
  if (best === 0 || !signal) return { mood: null, signal: false, scores, autoSafe: false };
  const tied = MOOD_PRIORITY.filter((m) => scores[m] === best);
  let mood: Mood = tied[0];
  if (tied.length > 1) {
    const grim = tied.find((m) => m === "sad" || m === "angry");
    const pref = clockPreference(clock).find((m) => tied.includes(m));
    if (grim) mood = grim;
    else if (pref) mood = pref;
  }

  let others = 0;
  for (const m of MOODS) if (!AUTO_APPLY_MOODS.has(m)) others = Math.max(others, raw[m]);
  const wistful = WISTFUL_PHRASES.some((w) => stream.includes(` ${normalizeWord(w)} `));
  const negated = wistful || hitAt.some((i) => markerAt.some((j) => j < i && i - j <= NEGATION_WINDOW));
  const autoSafe =
    AUTO_APPLY_MOODS.has(mood) &&
    raw[mood] > 0 &&
    raw.sad === 0 &&
    raw.angry === 0 &&
    raw.faith === 0 &&
    (others === 0 || raw[mood] >= 2 * others) &&
    !negated;
  return { mood, signal, scores, autoSafe };
}

// ---------------------------------------------------------------------------------------------------------------
// Feed suggestion

let suggestable: ReadonlySet<PostBackgroundKey> | null = null;

/** The presets the helper may ever return: every catalogue key whose text color passes WCAG 4.5:1 at its worst point. */
export function suggestableBackgrounds(): ReadonlySet<PostBackgroundKey> {
  suggestable ??= new Set(POST_BACKGROUND_KEYS.filter((key) => worstContrast(key, 20) >= SUGGEST_MIN_CONTRAST));
  return suggestable;
}

export type BackgroundSuggestion = {
  key: PostBackgroundKey;
  mood: Mood | null;
  /** True when a word or emoji of the draft chose it (false = the length-tier fallback). */
  fromSignal: boolean;
  /** True when this suggestion may be applied without a tap (AUTO_APPLY_MOODS only; never a fallback). */
  autoEligible: boolean;
};

/** Normalised draft length: trimmed, CRLF as one, links counted (they are part of the post). */
export function draftLength(text: string): number {
  return text.replace(/\r\n?/g, "\n").trim().length;
}

/**
 * The preset suggested for a text-only draft, or null for none (too short and no signal, links only, over the styled
 * maximum). Deterministic for a given (text, clock).
 */
export function suggestPostBackground(text: string, clock?: SuggestClock): BackgroundSuggestion | null {
  const length = draftLength(text);
  if (length === 0 || length > STYLED_POST_MAX_CHARS) return null;
  if (isLinksOnly(text)) return null;
  if (hasSensitiveContent(text)) return null;
  const reading = readMood(text, clock);
  if (!reading.signal && cleaned(text).length < SUGGEST_MIN_CHARS) return null;
  const tier = lengthTier(length);
  const allowed = suggestableBackgrounds();
  let key: PostBackgroundKey;
  if (reading.mood) {
    key = MOOD_PRESETS[reading.mood][tier === "long" ? 1 : 0];
  } else if (tier !== "long" && isHolidaySeason(clock)) {
    key = MOOD_PRESETS.holiday[0];
  } else if (tier !== "long" && isQuietHours(clock)) {
    key = "midnight";
  } else {
    key = NEUTRAL_PRESETS[tier];
  }
  if (!allowed.has(key)) key = NEUTRAL_PRESETS[tier];
  if (!allowed.has(key)) return null;
  return {
    key,
    mood: reading.mood,
    fromSignal: reading.signal,
    autoEligible: reading.autoSafe,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Story suggestion (the Story text composer has its own six-color palette; see story-upload-modal.tsx)

/** The Story composer's palette in order: background and text color. Mirrors TEXT_STORY_BACKGROUNDS there (tested). */
export const STORY_PALETTE: readonly { bg: string; fg: string }[] = [
  { bg: "#14181a", fg: "#ffffff" },
  { bg: "#3654ff", fg: "#ffffff" },
  { bg: "#e0245e", fg: "#ffffff" },
  { bg: "#17bf63", fg: "#ffffff" },
  { bg: "#f9a825", fg: "#14181a" },
  { bg: "#ffffff", fg: "#14181a" },
];

function hexRgb(hex: string): number[] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

/** WCAG contrast of a Story palette entry's text on its background. */
export function storyContrast(index: number): number {
  const entry = STORY_PALETTE[index];
  return entry ? contrastRatio(hexRgb(entry.bg), hexRgb(entry.fg)) : 0;
}

/** Story palette index per mood. The green (3) is never used: its white text is below 4.5:1. */
const STORY_MOOD_INDEX: Record<Mood, number> = {
  birthday: 4,
  greeting: 1,
  faith: 0,
  love: 2,
  celebration: 1,
  sad: 0,
  angry: 0,
  holiday: 1,
  motivation: 1,
  joy: 4,
  nature: 5,
  calm: 1,
};

export type StorySuggestion = { index: number; mood: Mood; autoEligible: boolean };

/** The Story palette color suggested for a text slide, or null when the text says nothing or is sensitive. */
export function suggestStoryBackground(text: string, clock?: SuggestClock): StorySuggestion | null {
  const length = draftLength(text);
  if (length === 0 || isLinksOnly(text)) return null;
  if (hasSensitiveContent(text)) return null;
  const reading = readMood(text, clock);
  if (!reading.signal || !reading.mood) return null;
  const index = STORY_MOOD_INDEX[reading.mood];
  if (storyContrast(index) < SUGGEST_MIN_CONTRAST) return null;
  return { index, mood: reading.mood, autoEligible: reading.autoSafe };
}

// ---------------------------------------------------------------------------------------------------------------
// Eligibility and the apply / suggest decision

export type DraftFlags = {
  /** Photos, a picked/native video, an embed, a GIF (anything but plain text). */
  hasMedia: boolean;
  hasEmbed: boolean;
  hasPoll: boolean;
  isEvent: boolean;
};

/** A background may be suggested only for a plain text draft. */
export function draftEligible(flags: DraftFlags): boolean {
  return !flags.hasMedia && !flags.hasEmbed && !flags.hasPoll && !flags.isEvent;
}

export type SuggestDecision =
  | { action: "none" }
  | { action: "suggest"; key: PostBackgroundKey }
  | { action: "auto-apply"; key: PostBackgroundKey };

/**
 * What the composer should do for the current (settled) text:
 * - nothing when the preference is off, the draft isn't plain text, a background is already there, the person removed or
 *   chose one for this draft (`dismissed`), or one was already auto-applied;
 * - auto-apply only for a high-confidence happy mood (AUTO_APPLY_MOODS) in text of at most AUTO_APPLY_MAX_CHARS (220)
 *   characters;
 * - a one-tap suggestion for everything else (other moods, fallbacks, longer text up to the styled maximum).
 * The caller decides WHEN auto-apply may happen (never while the text box is focused).
 */
export function decideBackgroundSuggestion(input: {
  text: string;
  eligible: boolean;
  hasBackground: boolean;
  dismissed: boolean;
  autoApplied: boolean;
  preferenceOn: boolean;
  clock?: SuggestClock;
}): SuggestDecision {
  if (!input.preferenceOn || !input.eligible || input.hasBackground || input.dismissed || input.autoApplied) {
    return { action: "none" };
  }
  const suggestion = suggestPostBackground(input.text, input.clock);
  if (!suggestion) return { action: "none" };
  return suggestion.autoEligible && draftLength(input.text) <= AUTO_APPLY_MAX_CHARS
    ? { action: "auto-apply", key: suggestion.key }
    : { action: "suggest", key: suggestion.key };
}

/**
 * Whether a changed draft deserves a fresh suggestion (no flicker while typing): the first text always does; after
 * that only a change of mood, of length tier, or of at least 40 characters.
 */
export function shouldReevaluate(previous: string | null, next: string, clock?: SuggestClock): boolean {
  if (previous === null) return true;
  if (previous === next) return false;
  const a = draftLength(previous);
  const b = draftLength(next);
  if (Math.abs(a - b) >= 40) return true;
  if (lengthTier(a) !== lengthTier(b)) return true;
  const before = readMood(previous, clock);
  const after = readMood(next, clock);
  if (hasSensitiveContent(previous) !== hasSensitiveContent(next)) return true;
  if (before.autoSafe !== after.autoSafe) return true;
  return after.signal && before.mood !== after.mood;
}
