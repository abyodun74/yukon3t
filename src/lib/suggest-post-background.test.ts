import { describe, expect, it } from "vitest";
import {
  AUTO_APPLY_MAX_CHARS,
  AUTO_APPLY_MOODS,
  STORY_PALETTE,
  SUGGEST_MIN_CONTRAST,
  decideBackgroundSuggestion,
  dominantScript,
  draftEligible,
  hasSensitiveContent,
  isLinksOnly,
  isRtlText,
  lengthTier,
  normalizeForMatch,
  readMood,
  shouldReevaluate,
  storyContrast,
  suggestPostBackground,
  suggestStoryBackground,
  suggestableBackgrounds,
} from "@/lib/suggest-post-background";
import { MOODS, MOOD_EMOJI, MOOD_WORDS, SENSITIVE_WORDS, WORD_LANGUAGES } from "@/lib/suggest-background-words";
import {
  POST_BACKGROUND_KEYS,
  STYLED_LEGACY_MAX_CHARS,
  STYLED_POST_MAX_CHARS,
  isPostBackgroundKey,
  worstContrast,
} from "@/lib/post-backgrounds";

const SAMPLES: Record<(typeof WORD_LANGUAGES)[number], Record<string, string>> = {
  en: { birthday: "Happy birthday to my best friend", sad: "I miss him so much, I am crying", calm: "A quiet, peaceful evening by the sea", love: "I love you with all my heart" },
  es: { birthday: "Feliz cumpleaños a mi mejor amiga", sad: "Estoy muy triste hoy", calm: "Una tarde de paz y tranquilidad", love: "Te amo con todo mi corazón" },
  fr: { birthday: "Joyeux anniversaire ma chérie", sad: "Je suis très triste aujourd'hui", calm: "Une soirée de calme et de paix", love: "Je t'aime de tout mon cœur" },
  de: { birthday: "Alles Gute zum Geburtstag mein Freund", sad: "Ich bin heute so traurig", calm: "Ein ruhiger Abend voller Frieden", love: "Ich liebe dich von ganzem Herzen" },
  it: { birthday: "Buon compleanno a te amica mia", sad: "Oggi sono molto triste", calm: "Una sera di pace e calma", love: "Ti amo con tutto il cuore" },
  pt: { birthday: "Feliz aniversário minha amiga", sad: "Estou muito triste hoje", calm: "Uma noite de paz e calma", love: "Eu te amo de todo o coração" },
  sw: { birthday: "Siku njema ya kuzaliwa rafiki yangu", sad: "Nina huzuni leo", calm: "Jioni ya amani na utulivu", love: "Nakupenda kwa moyo wangu wote" },
  hi: { birthday: "जन्मदिन मुबारक हो मेरे दोस्त", sad: "आज मैं बहुत उदास हूँ", calm: "शांति और सुकून भरी शाम", love: "मुझे तुमसे बहुत प्यार है" },
  ar: { birthday: "عيد ميلاد سعيد يا صديقي", sad: "انا حزين جدا اليوم", calm: "مساء هادئ مليء بالسلام", love: "احبك من كل قلبي" },
};

describe("suggestPostBackground: determinism and stability", () => {
  const text = "What a lovely day to remember the people who matter most to me.";

  it("gives the same answer for the same text every time", () => {
    const first = suggestPostBackground(text);
    for (let i = 0; i < 50; i++) expect(suggestPostBackground(text)).toEqual(first);
  });

  it("gives the same answer for the same text and clock", () => {
    const clock = { hour: 23, month: 12, day: 24 };
    expect(suggestPostBackground(text, clock)).toEqual(suggestPostBackground(text, clock));
  });

  it("only ever returns a catalogue key that is suggestable and passes WCAG contrast", () => {
    const allowed = suggestableBackgrounds();
    for (const lang of WORD_LANGUAGES) {
      for (const mood of MOODS) {
        for (const word of MOOD_WORDS[lang][mood]) {
          for (const pad of ["", " and then some more words to make this a longer draft ".repeat(8)]) {
            const result = suggestPostBackground(`${word} ${pad}`);
            expect(result).not.toBeNull();
            expect(isPostBackgroundKey(result!.key)).toBe(true);
            expect(allowed.has(result!.key)).toBe(true);
            expect(worstContrast(result!.key)).toBeGreaterThanOrEqual(SUGGEST_MIN_CONTRAST);
          }
        }
      }
    }
  });

  it("every catalogue key it can pick passes the contrast bar (a failing preset would be dropped, not suggested)", () => {
    for (const key of suggestableBackgrounds()) {
      expect(worstContrast(key)).toBeGreaterThanOrEqual(SUGGEST_MIN_CONTRAST);
    }
    for (const key of POST_BACKGROUND_KEYS) expect(typeof key).toBe("string");
  });

  it("ignores the clock for text that carries a clear mood", () => {
    const base = suggestPostBackground("It is my birthday today")!;
    for (const hour of [0, 6, 13, 22]) {
      expect(suggestPostBackground("It is my birthday today", { hour, month: 12, day: 20 })!.key).toBe(base.key);
    }
  });

  it("uses the clock only when the text says nothing or ties", () => {
    const plain = "Meeting moved to the usual place next week, bring notes.";
    const noon = suggestPostBackground(plain, { hour: 13, month: 5, day: 4 })!;
    const night = suggestPostBackground(plain, { hour: 23, month: 5, day: 4 })!;
    const xmas = suggestPostBackground(plain, { hour: 13, month: 12, day: 22 })!;
    expect(noon.fromSignal).toBe(false);
    expect(night.key).toBe("midnight");
    expect(xmas.key).toBe("aurora");
    // a tie between two moods is broken by the hour, never by anything random
    const tied = "love and peace";
    expect(suggestPostBackground(tied, { hour: 23 })!.key).toBe(suggestPostBackground(tied, { hour: 23 })!.key);
  });

  it("uses a calmer solid preset for long text and the expressive one for short text", () => {
    const short = suggestPostBackground("Happy birthday!")!;
    const long = suggestPostBackground(`Happy birthday! ${"We had such a good time together. ".repeat(20)}`)!;
    expect(short.key).not.toBe(long.key);
    expect(lengthTier(10)).toBe("short");
    expect(lengthTier(150)).toBe("medium");
    expect(lengthTier(221)).toBe("long");
  });

  it("does not flicker while typing: re-evaluates only on a meaningful change", () => {
    expect(shouldReevaluate(null, "hello there friend")).toBe(true);
    expect(shouldReevaluate("hello there friend", "hello there friends")).toBe(false);
    expect(shouldReevaluate("hello there friend", "hello there friend, how are")).toBe(false);
    expect(shouldReevaluate("hello there friend", "hello there friend, I am so sad today")).toBe(true);
    expect(shouldReevaluate("hello there friend", `hello there friend${" x".repeat(40)}`)).toBe(true);
    expect(shouldReevaluate("a".repeat(100), "a".repeat(230))).toBe(true);
    expect(shouldReevaluate("same", "same")).toBe(false);
  });
});

describe("suggestPostBackground: guards", () => {
  it("returns nothing for empty, tiny and links-only drafts", () => {
    expect(suggestPostBackground("")).toBeNull();
    expect(suggestPostBackground("   \n ")).toBeNull();
    expect(suggestPostBackground("ok")).toBeNull();
    expect(suggestPostBackground("https://example.com/a/b?c=d")).toBeNull();
    expect(suggestPostBackground("https://a.example https://b.example\nwww.c.example")).toBeNull();
    expect(isLinksOnly("https://example.com")).toBe(true);
    expect(isLinksOnly("look https://example.com")).toBe(false);
    expect(isLinksOnly("plain text")).toBe(false);
  });

  it("a short draft with a mood word or emoji still gets one", () => {
    expect(suggestPostBackground("Congrats")).not.toBeNull();
    expect(suggestPostBackground("🎂")).not.toBeNull();
  });

  it("returns nothing for text longer than the styled maximum, and up to it is fine", () => {
    expect(suggestPostBackground("word ".repeat(STYLED_POST_MAX_CHARS))).toBeNull();
    expect(suggestPostBackground("a".repeat(STYLED_POST_MAX_CHARS + 1))).toBeNull();
    expect(suggestPostBackground("a".repeat(STYLED_POST_MAX_CHARS))).not.toBeNull();
  });

  it("is cheap on a huge draft (only the first characters are read)", () => {
    const big = "calm ".repeat(5000).slice(0, STYLED_POST_MAX_CHARS);
    const started = Date.now();
    for (let i = 0; i < 20; i++) suggestPostBackground(big);
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it("draftEligible refuses media, embeds, polls and events", () => {
    const plain = { hasMedia: false, hasEmbed: false, hasPoll: false, isEvent: false };
    expect(draftEligible(plain)).toBe(true);
    expect(draftEligible({ ...plain, hasMedia: true })).toBe(false);
    expect(draftEligible({ ...plain, hasEmbed: true })).toBe(false);
    expect(draftEligible({ ...plain, hasPoll: true })).toBe(false);
    expect(draftEligible({ ...plain, isEvent: true })).toBe(false);
  });
});

describe("mood lists", () => {
  it("every language has words for every mood", () => {
    expect(WORD_LANGUAGES).toHaveLength(9);
    for (const lang of WORD_LANGUAGES) {
      for (const mood of MOODS) {
        expect(MOOD_WORDS[lang][mood].length, `${lang}/${mood}`).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it("no word is listed under two moods (after normalisation), so the mood of a word is unambiguous", () => {
    const seen = new Map<string, string>();
    for (const lang of WORD_LANGUAGES) {
      for (const mood of MOODS) {
        for (const word of MOOD_WORDS[lang][mood]) {
          const key = normalizeForMatch(word);
          const previous = seen.get(key);
          expect(previous === undefined || previous === mood, `${lang}/${mood}/${word} also under ${previous}`).toBe(true);
          seen.set(key, mood);
        }
      }
    }
  });

  it("every listed word reads as its own mood", () => {
    for (const lang of WORD_LANGUAGES) {
      for (const mood of MOODS) {
        for (const word of MOOD_WORDS[lang][mood]) {
          expect(readMood(word).mood, `${lang}/${mood}/${word}`).toBe(mood);
        }
      }
    }
  });

  it("every emoji list reads as its own mood", () => {
    for (const mood of MOODS) {
      for (const ch of MOOD_EMOJI[mood]) expect(readMood(ch).mood, `${mood}/${ch}`).toBe(mood);
    }
  });

  it("sample sentences in all nine languages pick the right mood", () => {
    for (const lang of WORD_LANGUAGES) {
      for (const [mood, sentence] of Object.entries(SAMPLES[lang])) {
        expect(readMood(sentence).mood, `${lang}: ${sentence}`).toBe(mood);
      }
    }
  });

  it("matches whole words only (no hit inside a longer Latin word)", () => {
    expect(readMood("The partying parade carried on").signal).toBe(false);
    expect(readMood("standing in the carpenter's shop").signal).toBe(false);
  });

  it("handles Arabic attached prefixes and hamza spellings", () => {
    expect(readMood("والسعادة").mood).toBe("joy");
    expect(readMood("أحبك").mood).toBe("love");
    expect(readMood("بالتوفيق والنجاح").mood).toBe("motivation");
  });

  it("emoji and exclamation density nudge but do not decide alone", () => {
    expect(readMood("!!!").signal).toBe(false);
    expect(readMood("Wow!!! This is something").mood).toBeNull();
    expect(readMood("Great news!!! We did it, yay").mood).toBe("celebration");
    expect(readMood("❤️❤️").mood).toBe("love");
  });

  it("detects script and RTL", () => {
    expect(dominantScript("hello")).toBe("latin");
    expect(dominantScript("مرحبا بك")).toBe("arabic");
    expect(dominantScript("नमस्ते दोस्त")).toBe("devanagari");
    expect(isRtlText("مرحبا بك")).toBe(true);
    expect(isRtlText("hello")).toBe(false);
  });
});

describe("decideBackgroundSuggestion: auto-apply rules", () => {
  const base = {
    text: "Happy birthday to my best friend, have the best day!",
    eligible: true,
    hasBackground: false,
    dismissed: false,
    autoApplied: false,
    preferenceOn: true,
  };

  it("auto-applies short text-only drafts", () => {
    const decision = decideBackgroundSuggestion(base);
    expect(decision.action).toBe("auto-apply");
  });

  it("auto-applies up to exactly 220 characters and only suggests above it", () => {
    const at = `Happy birthday ${"x".repeat(AUTO_APPLY_MAX_CHARS - 15)}`;
    expect(at.length).toBe(STYLED_LEGACY_MAX_CHARS);
    expect(decideBackgroundSuggestion({ ...base, text: at }).action).toBe("auto-apply");
    expect(decideBackgroundSuggestion({ ...base, text: `${at}y` }).action).toBe("suggest");
  });

  it("never auto-applies longer text, and suggests nothing past the styled maximum", () => {
    const long = `Happy birthday ${"We had a great time. ".repeat(40)}`;
    expect(decideBackgroundSuggestion({ ...base, text: long }).action).toBe("suggest");
    expect(decideBackgroundSuggestion({ ...base, text: "a".repeat(STYLED_POST_MAX_CHARS + 1) }).action).toBe("none");
  });

  it("a dismissal sticks, as does a background already there or an earlier auto-apply", () => {
    expect(decideBackgroundSuggestion({ ...base, dismissed: true }).action).toBe("none");
    expect(decideBackgroundSuggestion({ ...base, hasBackground: true }).action).toBe("none");
    expect(decideBackgroundSuggestion({ ...base, autoApplied: true }).action).toBe("none");
  });

  it("does nothing when the preference is off or the draft is not plain text", () => {
    expect(decideBackgroundSuggestion({ ...base, preferenceOn: false }).action).toBe("none");
    expect(decideBackgroundSuggestion({ ...base, eligible: false }).action).toBe("none");
    expect(decideBackgroundSuggestion({ ...base, text: "https://example.com" }).action).toBe("none");
  });

  it("counts CRLF as one character like the textarea", () => {
    const text = `Happy birthday${"\r\n".repeat(200)}`;
    expect(decideBackgroundSuggestion({ ...base, text }).action).toBe("auto-apply");
  });
});

describe("Story color suggestion", () => {
  it("only suggests palette colors whose text passes WCAG contrast (never the green)", () => {
    for (const lang of WORD_LANGUAGES) {
      for (const mood of MOODS) {
        for (const word of MOOD_WORDS[lang][mood]) {
          const index = suggestStoryBackground(word)?.index ?? null;
          expect(index).not.toBeNull();
          expect(STORY_PALETTE[index!]).toBeDefined();
          expect(storyContrast(index!)).toBeGreaterThanOrEqual(SUGGEST_MIN_CONTRAST);
          expect(index).not.toBe(3);
        }
      }
    }
  });

  it("says nothing for text without a mood, empty text and links", () => {
    expect(suggestStoryBackground("Meeting moved to the usual place next week")).toBeNull();
    expect(suggestStoryBackground("")).toBeNull();
    expect(suggestStoryBackground("https://example.com")).toBeNull();
  });

  it("is deterministic", () => {
    expect(suggestStoryBackground("Happy birthday!")).toEqual(suggestStoryBackground("Happy birthday!"));
  });
});

describe("sensitive topics get no suggestion", () => {
  const ELECTION: Record<(typeof WORD_LANGUAGES)[number], string> = {
    en: "Congratulations to the president on the election",
    es: "Felicidades al presidente por las elecciones",
    fr: "Félicitations au président pour l'élection",
    de: "Glückwunsch an den Präsidenten zur Wahl",
    it: "Auguri al presidente per le elezioni",
    pt: "Parabéns ao presidente pelas eleições",
    sw: "Hongera kwa rais kwa uchaguzi",
    hi: "राष्ट्रपति को चुनाव की बधाई",
    ar: "مبروك للرئيس على الانتخابات",
  };
  const SURGERY: Record<(typeof WORD_LANGUAGES)[number], string> = {
    en: "Cancer surgery went well, so happy",
    es: "La cirugía salió bien, estoy feliz",
    fr: "La chirurgie s'est bien passée, je suis heureux",
    de: "Die Operation ist gut verlaufen, ich bin glücklich",
    it: "L'intervento è andato bene, sono felice",
    pt: "A cirurgia correu bem, estou feliz",
    sw: "Upasuaji umefanikiwa, nafurahi",
    hi: "सर्जरी सफल रही, मैं खुश हूँ",
    ar: "العملية نجحت وانا سعيد",
  };

  it.each(WORD_LANGUAGES)("%s: election and surgery texts yield nothing, even beside a happy word", (lang) => {
    for (const text of [ELECTION[lang], SURGERY[lang]]) {
      expect(hasSensitiveContent(text), text).toBe(true);
      expect(suggestPostBackground(text), text).toBeNull();
      expect(suggestStoryBackground(text), text).toBeNull();
      expect(
        decideBackgroundSuggestion({ text, eligible: true, hasBackground: false, dismissed: false, autoApplied: false, preferenceOn: true }),
      ).toEqual({ action: "none" });
    }
  });

  it("every sensitive word in every language blocks a suggestion", () => {
    for (const lang of WORD_LANGUAGES) {
      for (const word of SENSITIVE_WORDS[lang]) {
        expect(hasSensitiveContent(`so happy ${word} today`), `${lang}/${word}`).toBe(true);
        expect(suggestPostBackground(`so happy ${word} today`), `${lang}/${word}`).toBeNull();
      }
    }
  });

  it("no sensitive word is also a mood word", () => {
    const sensitive = new Set(WORD_LANGUAGES.flatMap((l) => SENSITIVE_WORDS[l].map(normalizeForMatch)));
    for (const lang of WORD_LANGUAGES) {
      for (const mood of MOODS) {
        for (const word of MOOD_WORDS[lang][mood]) expect(sensitive.has(normalizeForMatch(word)), `${lang}/${mood}/${word}`).toBe(false);
      }
    }
  });

  it("the party and election example gets nothing; sensitive emoji too", () => {
    expect(suggestPostBackground("Great party last night, remember to vote in the election!")).toBeNull();
    expect(suggestPostBackground("so happy today 💀")).toBeNull();
    expect(suggestPostBackground("our ribbon walk 🎗 all together")).toBeNull();
    expect(hasSensitiveContent("a lovely sunny day")).toBe(false);
  });

  it("whole words only: no hit inside a longer word", () => {
    expect(hasSensitiveContent("a warrior and a wartime story")).toBe(false);
    expect(hasSensitiveContent("war")).toBe(true);
  });

  it("ambiguous cheerful and faith words no longer decide a mood", () => {
    for (const word of ["party", "victory", "winner", "god", "lord", "grace", "mad", "sorry"]) {
      expect(readMood(word).signal, word).toBe(false);
    }
  });
});

describe("automatic application is limited to a few happy moods", () => {
  const decide = (text: string) =>
    decideBackgroundSuggestion({ text, eligible: true, hasBackground: false, dismissed: false, autoApplied: false, preferenceOn: true });

  it("only birthday, celebration, love, joy and greeting can auto-apply", () => {
    expect([...AUTO_APPLY_MOODS].sort()).toEqual(["birthday", "celebration", "greeting", "joy", "love"]);
    for (const mood of MOODS) {
      const word = MOOD_WORDS.en[mood][0];
      const decision = decide(`${word} ${word}`);
      expect(decision.action, `${mood}/${word}`).toBe(AUTO_APPLY_MOODS.has(mood) ? "auto-apply" : "suggest");
    }
  });

  it("recognises greetings as phrases in every language", () => {
    for (const lang of WORD_LANGUAGES) {
      for (const phrase of MOOD_WORDS[lang].greeting) expect(readMood(phrase).mood, `${lang}/${phrase}`).toBe("greeting");
    }
    expect(decide("Good morning everyone, have a lovely day").action).toBe("auto-apply");
  });

  it("grief and loss text gets no suggestion at all", () => {
    for (const text of [
      "RIP grandma, love you",
      "I love you mom, rest in peace",
      "Funeral today, thank you for the love",
      "Happy anniversary, we lost the baby",
      "Funeral tomorrow, my condolences to the family",
      "RIP",
    ]) {
      expect(hasSensitiveContent(text), text).toBe(true);
      expect(suggestPostBackground(text), text).toBeNull();
      expect(decide(text).action, text).toBe("none");
    }
  });

  it("grief phrases are caught in every language", () => {
    const samples: Record<string, string[]> = {
      en: ["He passed away last night", "In loving memory of dad", "My late husband would be proud", "Rest in peace friend", "we lost my uncle"],
      es: ["Descanse en paz abuelo", "Hoy es el funeral", "Perdimos a mi tío"],
      fr: ["Repose en paix papa", "Les obsèques sont demain", "Nous avons perdu notre ami"],
      de: ["Ruhe in Frieden Opa", "Die Beerdigung ist morgen", "Mein Beileid"],
      it: ["Riposa in pace nonno", "Il funerale è domani", "Abbiamo perso il nonno"],
      pt: ["Descanse em paz vovó", "Hoje é o velório", "Meu falecido pai"],
      sw: ["Pumzika kwa amani baba", "Mazishi ni kesho", "Tumempoteza rafiki"],
      hi: ["श्रद्धांजलि दादाजी को", "वे इस दुनिया में नहीं रहे", "अंतिम संस्कार कल है"],
      ar: ["رحمه الله جدي", "العزاء غدا", "في ذمة الله"],
    };
    for (const lang of WORD_LANGUAGES) {
      for (const text of samples[lang]) {
        expect(hasSensitiveContent(text), `${lang}/${text}`).toBe(true);
        expect(decide(text).action, `${lang}/${text}`).toBe("none");
      }
    }
  });

  it("happy text near grief words in ordinary use is not blocked by accident", () => {
    expect(hasSensitiveContent("Happy anniversary to us")).toBe(false);
    expect(hasSensitiveContent("Happy birthday to my best friend")).toBe(false);
  });

  it("loss phrases clear only for a clear thing, with nothing else sensitive in the text", () => {
    for (const text of [
      "we lost power",
      "We lost the game, happy birthday",
      "lost my keys",
      "I lost my keys",
      "I ve lost my phone",
      "We have lost wifi again",
      "Lost our flight reservation",
      "just lost the match",
      "we lost \u2764\ufe0f power",
      "we lost, \u2764 \u2764 power",
      "We LOST the GAME",
      "Nous avons perdu le match",
      "J ai perdu mes cl\u00e9s",
      "On a perdu le courant",
      "Abbiamo perso la gara",
      "Ho perso le chiavi",
      "Perdemos o jogo ontem",
      "Perdi as chaves do carro",
      "Perdi o T\u00e9l\u00e9phone",
    ]) {
      expect(hasSensitiveContent(text), text).toBe(false);
    }
  });

  it("loss phrases block for people, names, ambiguous nouns, a far person word and a dangling phrase", () => {
    for (const text of [
      "we lost him",
      "we lost the baby",
      "We lost power, my dad passed away",
      "we lost power and my father passed away",
      "lost my mom",
      "lost my connection to my brother",
      "lost my phone and my mom",
      "we lost a key figure in our community",
      "we lost our key member",
      "we lost a key player",
      "abbiamo perso la luce dei nostri occhi",
      "nous avons perdu une partie de notre famille",
      "perdemos a partida do vov\u00f4",
      "we lost Sam",
      "we lost Sam's phone",
      "we lost our friend",
      "lost my sister last night",
      "we've lost grandma",
      "we have lost a friend",
      "I lost grandma",
      "I lost him",
      "lost her",
      "lost his",
      "lost their",
      "J'ai perdu ma s\u0153ur",
      "ho perso",
      "perdi",
      "we lost",
      "I lost my",
      "we lost our dog",
      "we lost the game and then we lost grandma",
      "we lost power. We lost",
      "the player I lost was my nephew",
      "Nous avons perdu papa",
      "Abbiamo perso il nonno",
      "Perdi o pai",
      "Perdimos a mi t\u00edo",
      "Haben wir verloren",
    ]) {
      expect(hasSensitiveContent(text), text).toBe(true);
    }
    expect(decide("we lost power").action).not.toBe("none");
  });

  it("an emoji selector or a lone symbol never takes up a word slot", () => {
    const vs = String.fromCharCode(0xfe0f);
    expect(hasSensitiveContent(`we lost ${vs} ${vs} ${vs} power`)).toBe(false);
    expect(normalizeForMatch(`a${vs}b`)).toBe("ab");
  });

  it("every soft loss phrase is also a sensitive phrase, and no thing word is a person word", async () => {
    const words = await import("@/lib/suggest-background-words");
    for (const lang of WORD_LANGUAGES) {
      for (const phrase of words.SOFT_LOSS_PHRASES[lang] ?? []) expect(words.SENSITIVE_WORDS[lang], `${lang}/${phrase}`).toContain(phrase);
    }
    for (const w of words.THING_WORDS) expect(words.PERSON_WORDS, w).not.toContain(w);
    for (const banned of ["vote", "election", "elections", "voto", "élection", "key", "round", "partie", "partida", "luce", "partita", "sono", "chave", "chiave", "clé"]) {
      expect(words.THING_WORDS, banned).not.toContain(banned);
    }
  });

  it("memorial birthday posts and farewell phrases get nothing in every language", () => {
    for (const text of [
      "Happy birthday dad, I wish you were still here",
      "Happy birthday to my mom who is no longer with us",
      "Happy birthday grandpa, you are in heaven now",
      "Happy birthday, looking down on us from heaven",
      "Happy birthday, gone too soon",
      "Taken too soon, happy birthday",
      "We said goodbye to grandma today",
      "Goodbye to grandpa, happy birthday",
      "My late father would have loved this, happy birthday",
      "The late Mr Smith, happy birthday",
      "Feliz cumplea\u00f1os abuela, nos dejaste",
      "Feliz cumplea\u00f1os pap\u00e1, nos dej\u00f3",
      "Hemos perdido a nuestro t\u00edo",
      "Feliz cumplea\u00f1os, nos ha dejado",
      "Feliz cumplea\u00f1os, sentimos tu falta",
      "Joyeux anniversaire papa, tu nous manques",
      "Joyeux anniversaire, il nous manque",
      "Il a perdu la vie hier",
      "Il nous a quitt\u00e9s",
      "Joyeux anniversaire, il n'est plus l\u00e0",
      "Wir haben unseren Opa verloren",
      "Wir haben gestern unsere Oma verloren",
      "Er hat den Kampf verloren",
      "Alles Gute zum Geburtstag, wir vermissen dich",
      "Buon compleanno nonno, non c'\u00e8 pi\u00f9",
      "Buon compleanno, ci manchi",
      "Buon compleanno, ci ha lasciato",
      "Feliz anivers\u00e1rio v\u00f3, ela nos deixou",
      "Feliz anivers\u00e1rio pai, ele nos deixou",
      "Feliz anivers\u00e1rio, sentimos sua falta",
      "Feliz anivers\u00e1rio, saudades",
      "Siku njema ya kuzaliwa, ametuacha",
      "\u091c\u0928\u094d\u092e\u0926\u093f\u0928 \u092e\u0941\u092c\u093e\u0930\u0915, \u0935\u0947 \u0939\u092e\u093e\u0930\u0947 \u092c\u0940\u091a \u0928\u0939\u0940\u0902",
      "\u0639\u064a\u062f \u0645\u064a\u0644\u0627\u062f \u0633\u0639\u064a\u062f \u064a\u0627 \u0623\u0628\u064a\u060c \u0644\u0645 \u064a\u0639\u062f \u0645\u0639\u0646\u0627",
    ]) {
      expect(hasSensitiveContent(text), text).toBe(true);
      expect(decide(text).action, text).toBe("none");
    }
    expect(hasSensitiveContent("Happy birthday to my best friend")).toBe(false);
    expect(hasSensitiveContent("Wir haben das Spiel gewonnen, Geburtstag")).toBe(false);
  });

  it("a wistful or missing-you birthday is chip-only, never automatic", () => {
    for (const text of ["Happy birthday, I miss you", "Happy birthday, missing you today", "Feliz cumplea\u00f1os, te extra\u00f1o", "Happy birthday, we miss you"]) {
      expect(decide(text).action, text).not.toBe("auto-apply");
    }
  });

  it("thank-you messages are joy and can auto-apply; sensitive text still wins", () => {
    for (const text of ["Thank you so much", "Thank you all so much", "Thanks a lot", "Muchas gracias a todos", "Merci beaucoup", "Vielen Dank", "Grazie mille", "Muito obrigado", "Thank you so much for the birthday wishes"]) {
      expect(readMood(text).mood, text).not.toBeNull();
      expect(decide(text).action, text).toBe("auto-apply");
    }
    expect(readMood("Thank you so much").mood).toBe("joy");
    expect(hasSensitiveContent("Thank you for the condolences")).toBe(true);
    expect(decide("Thank you for the condolences").action).toBe("none");
  });

  it("plain won is not a negation; only won't is", () => {
    expect(readMood("We won the game! Congrats").autoSafe).toBe(true);
    expect(decide("We won the game! Congrats").action).toBe("auto-apply");
    expect(readMood("We won t be happy").autoSafe).toBe(false);
    expect(readMood("We won't be happy").autoSafe).toBe(false);
    expect(readMood("Wont be happy").autoSafe).toBe(false);
  });

  it("mixed or negated mood is chip-only, never automatic", () => {
    for (const text of [
      "Goodbye my love",
      "I hate this but love you",
      "I miss you so much my love",
      "Not happy at all, so sad and not grateful",
      "Not happy today",
      "Sorry, happy birthday",
    ]) {
      expect(decide(text).action, text).not.toBe("auto-apply");
    }
    expect(decide("Happy birthday to you").action).toBe("auto-apply");
  });

  it("a tie never favours a happy mood over sadness or anger", () => {
    for (const text of ["sad happy", "happy sad", "angry joy"]) {
      const reading = readMood(text);
      expect(["sad", "angry"], text).toContain(reading.mood);
      expect(reading.autoSafe, text).toBe(false);
    }
  });

  it("a happy mood must lead clearly over a chip-only mood to auto-apply", () => {
    expect(readMood("beautiful peaceful happy birthday").autoSafe).toBe(false);
  });

  it("a replaced text re-evaluates when sensitivity or auto-safety flips", () => {
    expect(shouldReevaluate("Happy birthday to you", "RIP grandma, love you")).toBe(true);
    expect(shouldReevaluate("Happy birthday to you", "Not happy birthday to you")).toBe(true);
  });

  it("neutral short text and faith, anger, calm, nature, motivation text are chip-only", () => {
    for (const text of ["Meeting moved to the usual place next week", "Pray for peace, amen", "I am so angry about this", "Peaceful quiet evening by the sea", "Hiking in the forest today", "Never give up, discipline wins"]) {
      expect(decide(text).action, text).toBe("suggest");
    }
  });

  it("a Story only changes color by itself for the same moods", () => {
    expect(suggestStoryBackground("Happy birthday!")!.autoEligible).toBe(true);
    expect(suggestStoryBackground("Pray for peace")!.autoEligible).toBe(false);
    expect(suggestStoryBackground("Funeral tomorrow")).toBeNull();
    expect(suggestStoryBackground("Goodbye my love")!.autoEligible).toBe(false);
  });
});
