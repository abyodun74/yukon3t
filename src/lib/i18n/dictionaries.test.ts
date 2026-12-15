import { describe, it, expect } from "vitest";
import { en } from "@/lib/i18n/en";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/i18n/locales";
import { feedCategoryValues, intentTagValues, reportReasonCategoryValues } from "@/lib/validation-constants";
import { NOTIFICATION_VERB, notificationHasActor } from "@/lib/notification-text";
import { GENERAL_INTERESTS } from "@/lib/interests";
import { GENERAL_CIRCLE_CATEGORIES } from "@/lib/circle-categories";
import { COLLAB_TYPES } from "@/lib/collab-types";
import { LANGUAGES } from "@/lib/languages";
import { EMOJI_STYLE_VALUES } from "@/lib/emoji-style";
import { RINGTONE_IDS } from "@/lib/ringtones";
import { interestName, languageName, vocabName } from "@/lib/i18n/language-names";

/** Every entry of a dictionary by its dotted path ("signIn.errors.locked", "shared.birthDate.months.0"). */
function flatten(value: unknown, path = "", out = new Map<string, unknown>()) {
  if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) flatten(child, path ? `${path}.${key}` : key, out);
  } else {
    out.set(path, value);
  }
  return out;
}

function placeholders(text: string) {
  return [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
}

// "one: … | other: …" entries (see plural() in locales.ts).
const PLURAL_CATEGORIES = ["zero", "one", "two", "few", "many", "other"];
function pluralForms(text: string): Map<string, string> | null {
  if (!/^(zero|one|two|few|many|other): /.test(text)) return null;
  return new Map(
    text.split("|").map((part) => {
      const colon = part.indexOf(":");
      return [part.slice(0, colon).trim(), part.slice(colon + 1).trim()] as const;
    }),
  );
}

const english = flatten(en);
const TRANSLATED = SUPPORTED_LOCALES.filter((locale) => locale !== "en");

// Entries that really are spelled the same in both languages. Anything else left identical to English is a miss.
const PRODUCT_NAME_TITLES = [
  "landing.circles.title",
  "landing.collabBoards.title",
  "shell.nav.circles",
  "shell.nav.collab",
  "shell.nav.collabBoards",
  "shell.nav.muse",
  "pages.search.circles",
  "circles.list.title",
  "collab.board.title",
  "feed.createPicker.muse",
];
// "{name}: {text}", with nothing in it to translate.
const NAME_THEN_TEXT = ["messages.inbox.from", "messages.thread.incoming"];
// "GIF", and the ", " between the names of a list.
const GIF_LABELS = ["messages.inbox.gif", "messages.thread.bubble.gif", "ui.comments.gifAlt"];
const LATIN_SCRIPT_SHARED = [...GIF_LABELS, "ui.listSeparator", "ui.report.reasons.SPAM"];
// Feature and brand names kept as they are: Ambient (like Muse), and two of the emoji sets.
const NAMES_KEPT = [
  "settings.ambient.heading",
  "settings.emoji.styles.google",
  "settings.emoji.styles.twitter",
  // The invite panel's WhatsApp button: the brand name.
  "invite.whatsApp",
];
// "Zoom", "Total", "Marimba", "Yoga" and "Fitness" are the words Spanish, French and Portuguese use too, and "min"
// their abbreviation of "minutes" in "{date} · {minutes} min".
const LATIN_LOANWORDS = [
  "ui.crop.zoom",
  "advertise.form.total",
  "settings.calls.ringtones.MARIMBA",
  "vocab.interests.Yoga",
  "vocab.interests.Fitness",
  "collab.session.recording",
];
// Post music (src/lib/post-music.ts): "Groove" (a track) and "Funky" (its mood) are the music words Spanish, French,
// German, Italian and Portuguese use too.
const MUSIC_LOANWORDS = ["feed.composer.music.names.groove", "feed.composer.music.moods.funky"];
// Games hub (src/lib/i18n/en/games.ts): "Sudoku" is the game's name in these languages too, and a cell's label
// "{position}, {digit}" has nothing in it to translate (Arabic uses its own comma).
const GAME_NAMES = ["games.names.sudoku"];
// Games hub Phase 5: "Snooker" is the game's name in these languages too, and "Pool" in Spanish and Swahili.
const SNOOKER_NAME = ["games.names.snooker"];
const POOL_NAME = ["games.names.pool"];
const POSITION_THEN_DIGIT = ["games.sudoku.cellEntry"];
// Four in a Row (Games hub Phase 3): "Circle: {name}" / "Collab: {name}" keep the product names and have nothing else to
// translate, and a legend line "{owner}: {mark}" is only placeholders (French puts a space before its colons); so is
// Tic-Tac-Toe's (Games hub Phase 9).
const FOUR_LABELS = [
  "games.four.legend",
  "games.four.together.spaceCircle",
  "games.four.together.spaceCollab",
  "games.ticTacToe.legend",
];
// Chess (Games hub Phase 4): a square's label "{square}, {piece}" is only placeholders (Arabic uses its own comma).
const CHESS_LABELS = ["games.chess.square"];
// Ghost Racing (Games hub Phase 8): a shared run's line "{name}: {track}" (and German/Italian "{track} in {space}") is
// only placeholders and a preposition shared with English; some car colours are the same word ("coral", "violet", "gold").
const RACING_LINE = ["games.racing.share.ghostLine"];
// Games hub Phase 10: "Blackjack" is the game's own name in most languages (and "Bowling" in French, German and
// Italian); "strike" and "spare" are the sport's own loanwords on a scoresheet in Spanish, French, Portuguese, Italian
// and Swahili (German capitalises them); a few single words happen to match ("six" in French, "Total" in French,
// "Computer" and "Frame {n}" in German / Italian / Portuguese, "Ace" in Swahili, "D" for diamantes in Spanish).
const BLACKJACK_NAME = ["games.names.blackjack"];
const BOWLING_NAME = ["games.names.bowling"];
const BOWLING_MARKS = ["games.bowling.sheet.strike", "games.bowling.sheet.spare"];
const SAME_AS_ENGLISH: Record<Exclude<Locale, "en">, string[]> = {
  es: [...BLACKJACK_NAME, ...BOWLING_MARKS, "games.blackjack.suitLetters.diamonds", "storyUpload.outbox.kinds.muse", ...RACING_LINE, "games.racing.carColors.coral",
    ...SNOOKER_NAME,
    ...POOL_NAME,
    ...FOUR_LABELS,
    ...CHESS_LABELS,
    ...GAME_NAMES,
    ...POSITION_THEN_DIGIT,
    ...MUSIC_LOANWORDS,
    ...PRODUCT_NAME_TITLES,
    ...NAME_THEN_TEXT,
    ...LATIN_SCRIPT_SHARED,
    ...NAMES_KEPT,
    ...LATIN_LOANWORDS,
    "settings.calls.ringtones.DIGITAL",
    "messages.hidden.pin",
    "messages.inbox.video",
    "messages.thread.bubble.video",
    "ui.report.reasons.PHISHING",
    "feed.categories.GENERAL",
    "shell.viewer.videoLabel",
    "vocab.collabTypes.Networking",
    // "No" (the export's answer to "Attended") is Spanish too.
    "ui.eventTools.csv.no",
  ],
  // French puts a space before the colon, so its "{name} : {text}" differs.
  fr: [...BLACKJACK_NAME, ...BOWLING_NAME, ...BOWLING_MARKS, "games.blackjack.ranks.six", "games.bowling.sheet.total", "storyUpload.outbox.kinds.story", "storyUpload.outbox.kinds.muse", "games.racing.carColors.violet",
    ...SNOOKER_NAME,
    ...GAME_NAMES,
    ...POSITION_THEN_DIGIT,
    ...CHESS_LABELS,
    // "Expert" (a Games hub level) and "Notes" (pencil marks) are French words too.
    "games.difficulties.expert",
    "games.sudoku.notes",
    // "point" / "points" (a Word Tiles group game's points per player) is the French word too.
    "games.wordTiles.group.points",
    ...MUSIC_LOANWORDS,
    "onboarding.bio",
    ...PRODUCT_NAME_TITLES,
    ...LATIN_SCRIPT_SHARED,
    "messages.fallback.message",
    "messages.inbox.title",
    "messages.inbox.photo",
    "messages.thread.bubble.photo",
    // "Message", "Messages", "Notifications", "Pause", "Standard", "FAQ", "Collaborations" and "participant(s)" are
    // French words too.
    "feed.people.message",
    "feed.post.pause",
    "muse.feed.pause",
    "pages.connections.message",
    "pages.home.standard",
    "pages.notifications.title",
    "pages.search.collaborations",
    "pages.search.participants",
    "shell.footer.faq",
    "shell.nav.faq",
    "shell.nav.messages",
    "shell.nav.notifications",
    ...NAMES_KEPT,
    ...LATIN_LOANWORDS,
    // "Bio", "Notifications", and these interests and language names, are spelled the same in French.
    "profile.edit.bio",
    "settings.notifications.heading",
    "vocab.interests.Architecture",
    "vocab.interests.Camping",
    "vocab.interests.Tennis",
    "vocab.interests.Podcasts",
    "vocab.interests.Agriculture",
    "vocab.interests.Aviation",
    "vocab.languages.Tagalog",
    "vocab.languages.Dari",
    // "Type", "Description", "Public", "Co-admin", "Participants", "Culture" and "Hackathons" are French words too.
    "circles.channels.type",
    "circles.channels.public",
    "circles.details.public",
    "circles.list.coAdmin",
    "circles.members.coAdmin",
    "shell.shareTarget.circleCoAdmin",
    "collab.form.type",
    "collab.form.fieldLabels.type",
    "collab.form.fieldLabels.description",
    "collab.participants.coAdmin",
    "collab.board.participants",
    "collab.detail.participantsHeading",
    "vocab.circleCategories.Culture",
    "vocab.collabTypes.Hackathons",
    // French and Portuguese call a Story "story" (as everywhere else in their dictionaries).
    "feed.createPicker.story",
    // A mobile phone number is "Mobile" in French too.
    "invite.phoneKinds.mobile",
    // "Occasions" (Settings -> Gifts) is the French word too.
    "settings.gifts.occasionsHeading",
  ],
  pt: [...BLACKJACK_NAME, ...BOWLING_MARKS, "games.bowling.sheet.frame", "storyUpload.outbox.kinds.story", "storyUpload.outbox.kinds.muse", ...RACING_LINE, "games.racing.carColors.coral",
    ...SNOOKER_NAME,
    ...FOUR_LABELS,
    ...CHESS_LABELS,
    ...GAME_NAMES,
    ...POSITION_THEN_DIGIT,
    ...MUSIC_LOANWORDS,
    "onboarding.bio",
    ...PRODUCT_NAME_TITLES,
    ...NAME_THEN_TEXT,
    ...LATIN_SCRIPT_SHARED,
    "messages.hidden.pin",
    // "Item {number}": "item" is the Portuguese word too.
    "messages.thread.composer.shoppingList.itemLabel",
    "messages.thread.checklist.itemField",
    "ui.online",
    "ui.report.reasons.PHISHING",
    ...NAMES_KEPT,
    ...LATIN_LOANWORDS,
    "profile.page.offline",
    "profile.edit.bio",
    "settings.calls.ringtones.DIGITAL",
    "vocab.interests.Podcasts",
    "vocab.languages.Dari",
    "vocab.collabTypes.Hackathons",
    "vocab.collabTypes.Networking",
    "feed.createPicker.story",
  ],
  ar: ["storyUpload.outbox.kinds.muse", ...RACING_LINE, ...PRODUCT_NAME_TITLES, ...NAME_THEN_TEXT, ...NAMES_KEPT, ...FOUR_LABELS],
  // German uses these English words as they are (loanwords, the months spelled alike, "Name", "Text", "Event",
  // "Option", "Details (optional)", "Online", "Story", "Challenges"...).
  de: [...BLACKJACK_NAME, ...BOWLING_NAME, "games.bowling.computer", "games.bowling.sheet.frame", "storyUpload.outbox.kinds.story", "storyUpload.outbox.kinds.muse", ...RACING_LINE, "games.racing.carColors.gold", "games.racing.share.mineLine",
    // "Tic-Tac-Toe" is the German name of the game too (Games hub Phase 9).
    "games.names.ticTacToe",
    ...SNOOKER_NAME,
    ...FOUR_LABELS,
    ...CHESS_LABELS,
    // "In {space}" is German / Italian too.
    "games.four.together.inSpace",
    ...GAME_NAMES,
    ...POSITION_THEN_DIGIT,
    ...MUSIC_LOANWORDS,
    // "Party" is German too (a post-music mood).
    "feed.composer.music.moods.party",
    ...PRODUCT_NAME_TITLES,
    ...NAME_THEN_TEXT,
    ...LATIN_SCRIPT_SHARED,
    ...NAMES_KEPT,
    "challenges.descriptionLabel",
    "challenges.heading",
    "challenges.liveButton",
    "challenges.titleLabel",
    "circles.channels.name",
    "circles.channels.typeText",
    "circles.create.name",
    "circles.create.steps.name",
    "circles.details.name",
    "feed.createPicker.story",
    "feed.intents.COMMUNITY",
    "feed.live.badge",
    "feed.quickActions.live",
    "feed.stories.upload.text",
    "gifts.items.high-five.name",
    "gifts.items.rose.name",
    "gifts.kinds.STICKER",
    "live.badge",
    "live.screenshot",
    "messages.hidden.pin",
    "messages.inbox.video",
    "messages.thread.bubble.video",
    "onboarding.bio",
    "onboarding.intents.COMMUNITY",
    "onboarding.optional",
    "pages.home.standard",
    "profile.edit.bio",
    "profile.page.offline",
    "settings.calls.ringtones.DIGITAL",
    "settings.calls.ringtones.MARIMBA",
    // April, August, September, November.
    "shared.birthDate.months.3",
    "shared.birthDate.months.7",
    "shared.birthDate.months.8",
    "shared.birthDate.months.10",
    "shell.nav.tabs",
    "shell.viewer.videoLabel",
    "ui.crop.zoom",
    "ui.eventTools.csv.event",
    "ui.eventTools.csv.name",
    "ui.events.inChannel",
    "ui.events.untitled",
    "ui.online",
    "ui.polls.description",
    "ui.polls.inChannel",
    "ui.polls.option",
    "ui.report.reasons.PHISHING",
    "vocab.circleCategories.Gaming",
    "vocab.collabTypes.Hackathons",
    "vocab.collabTypes.Job Shadowing",
    "vocab.collabTypes.Networking",
    "vocab.interests.Basketball",
    "vocab.interests.Camping",
    "vocab.interests.Comedy",
    "vocab.interests.Comics",
    "vocab.interests.Fitness",
    "vocab.interests.Gaming",
    "vocab.interests.Podcasts",
    "vocab.interests.Tennis",
    "vocab.interests.Wellness",
    "vocab.interests.Yoga",
    "vocab.languages.Dari",
    "vocab.languages.Tagalog",
  ],
  // Italian uses "Privacy", "Password", "Home", "Co-admin", "Co-host", "Badge", "Sticker", "Emoji" and "No" as they are.
  it: [...BLACKJACK_NAME, ...BOWLING_NAME, ...BOWLING_MARKS, "games.bowling.computer", "games.bowling.sheet.frame", "storyUpload.outbox.kinds.muse", "storyUpload.outbox.kinds.post", ...RACING_LINE, "games.racing.share.mineLine",
    ...SNOOKER_NAME,
    ...FOUR_LABELS,
    ...CHESS_LABELS,
    // "In {space}" is German / Italian too.
    "games.four.together.inSpace",
    ...GAME_NAMES,
    ...POSITION_THEN_DIGIT,
    ...MUSIC_LOANWORDS,
    ...PRODUCT_NAME_TITLES,
    ...NAME_THEN_TEXT,
    ...LATIN_SCRIPT_SHARED,
    ...NAMES_KEPT,
    "circles.channels.privacy",
    "circles.create.privacy",
    "circles.create.steps.privacy",
    "circles.details.privacy",
    "circles.list.coAdmin",
    "circles.members.coAdmin",
    "collab.participants.coAdmin",
    "collab.session.recording",
    "commentTools.picker.emojiTab",
    "feed.intents.COMMUNITY",
    "feed.live.badge",
    "gifts.kinds.BADGE",
    "gifts.kinds.STICKER",
    "gifts.profile.badgeLabel",
    "live.badge",
    "live.screenshot",
    "live.stage.roles.COHOST",
    "messages.hidden.pin",
    "messages.inbox.video",
    "messages.thread.bubble.video",
    "onboarding.bio",
    "onboarding.intents.COMMUNITY",
    "pages.home.standard",
    "profile.edit.bio",
    "profile.page.offline",
    "settings.calls.ringtones.MARIMBA",
    "settings.privacy.heading",
    "settings.signInMethod.password",
    "shell.footer.privacy",
    "shell.nav.home",
    "shell.shareTarget.circleCoAdmin",
    "shell.viewer.videoLabel",
    "signIn.password",
    "signUp.form.password",
    "ui.crop.zoom",
    "ui.eventTools.csv.no",
    "ui.events.inChannel",
    "ui.online",
    "ui.polls.inChannel",
    "ui.report.reasons.PHISHING",
    "vocab.collabTypes.Networking",
    "vocab.interests.Fitness",
    "vocab.interests.Tennis",
    "vocab.interests.Yoga",
    "vocab.languages.Dari",
    "vocab.languages.Tagalog",
  ],
  // Devanagari, so only the Latin-script names, "GIF", "PIN" and the list separator are shared.
  hi: ["storyUpload.outbox.kinds.muse", ...RACING_LINE, ...PRODUCT_NAME_TITLES, ...NAME_THEN_TEXT, ...GIF_LABELS, "ui.listSeparator", ...NAMES_KEPT, "messages.hidden.pin", ...POSITION_THEN_DIGIT, ...FOUR_LABELS, ...CHESS_LABELS],
  // Swahili uses "Video", "Story", "Emoji", "Yoga" and "Marimba" as they are.
  sw: [...BLACKJACK_NAME, ...BOWLING_MARKS, "games.blackjack.ranks.ace", "storyUpload.outbox.kinds.story", "storyUpload.outbox.kinds.muse", ...RACING_LINE,
    ...POOL_NAME,
    ...FOUR_LABELS,
    ...CHESS_LABELS,
    ...GAME_NAMES,
    ...POSITION_THEN_DIGIT,
    ...PRODUCT_NAME_TITLES,
    ...NAME_THEN_TEXT,
    ...GIF_LABELS,
    "ui.listSeparator",
    ...NAMES_KEPT,
    "commentTools.picker.emojiTab",
    "feed.createPicker.story",
    "messages.hidden.pin",
    "messages.inbox.video",
    "messages.thread.bubble.video",
    "settings.calls.ringtones.MARIMBA",
    "shell.viewer.videoLabel",
    "vocab.interests.Yoga",
  ],
};

describe("dictionaries", () => {
  it("has one per supported language", () => {
    expect(Object.keys(DICTIONARIES).sort()).toEqual([...SUPPORTED_LOCALES].sort());
    expect(DICTIONARIES.en).toBe(en);
  });

  it.each(SUPPORTED_LOCALES)("%s has exactly the English keys", (locale) => {
    expect([...flatten(DICTIONARIES[locale]).keys()].sort()).toEqual([...english.keys()].sort());
  });

  it.each(SUPPORTED_LOCALES)("%s has no empty or non-string entries", (locale) => {
    for (const [path, value] of flatten(DICTIONARIES[locale])) {
      expect(typeof value, path).toBe("string");
      expect((value as string).trim(), path).not.toBe("");
    }
  });

  it.each(SUPPORTED_LOCALES)("%s keeps every placeholder of the English string", (locale) => {
    const translated = flatten(DICTIONARIES[locale]);
    for (const [path, value] of english) {
      const forms = pluralForms(translated.get(path) as string);
      if (forms) {
        // A language may have more forms than English has, each with the same placeholders as an English form.
        const expected = placeholders([...pluralForms(value as string)!.values()][0]);
        for (const form of forms.values()) expect(placeholders(form), path).toEqual(expected);
      } else {
        expect(placeholders(translated.get(path) as string), path).toEqual(placeholders(value as string));
      }
    }
  });

  it.each(SUPPORTED_LOCALES)("%s gives every plural entry the forms its grammar needs", (locale) => {
    const translated = flatten(DICTIONARIES[locale]);
    // Spanish, French, Portuguese and Italian also have a "many" form, for whole millions only; "other" covers it.
    const needed = new Intl.PluralRules(locale).resolvedOptions().pluralCategories.filter(
      (category) => locale === "ar" || category !== "many",
    );
    let seen = 0;
    for (const [path, value] of english) {
      if (!pluralForms(value as string)) {
        expect(pluralForms(translated.get(path) as string), path).toBeNull();
        continue;
      }
      seen++;
      const forms = pluralForms(translated.get(path) as string);
      expect(forms, path).not.toBeNull();
      expect([...forms!.keys()].sort(), path).toEqual([...needed].sort());
      for (const [category, form] of forms!) {
        expect(PLURAL_CATEGORIES, path).toContain(category);
        expect(form, `${path} (${category})`).not.toBe("");
        // "#" is where the number goes. A form that spells its number out ("one member", "دقيقتين") may leave it out;
        // "other" covers a whole range of numbers and never can.
        if (category === "other") expect(form, path).toContain("#");
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it.each(TRANSLATED)("%s leaves nothing in English", (locale) => {
    const translated = flatten(DICTIONARIES[locale]);
    const same = [...english].filter(([path, value]) => translated.get(path) === value).map(([path]) => path);
    expect(same.sort()).toEqual([...SAME_AS_ENGLISH[locale]].sort());
  });

  it.each(SUPPORTED_LOCALES)("%s keeps product names as they are", (locale) => {
    const translated = flatten(DICTIONARIES[locale]);
    for (const [path, value] of english) {
      for (const name of ["YuKon3t", "Circle"]) {
        if ((value as string).includes(name)) expect(translated.get(path), path).toContain(name);
      }
    }
  });

  it("has a label for every intent", () => {
    expect(Object.keys(en.onboarding.intents).sort()).toEqual([...intentTagValues].sort());
  });

  it("has a label for every intent and feed category", () => {
    expect(Object.keys(en.feed.intents).sort()).toEqual([...intentTagValues].sort());
    const { all, ...categories } = en.feed.categories;
    expect(all).toBe("All");
    expect(Object.keys(categories).sort()).toEqual([...feedCategoryValues].sort());
  });

  it("has a sentence for every notification type, built on the app's own wording in English", () => {
    const types = en.pages.notifications.types;
    expect(Object.keys(types).sort()).toEqual(Object.keys(NOTIFICATION_VERB).sort());
    for (const [type, verb] of Object.entries(NOTIFICATION_VERB)) {
      const hasActor = notificationHasActor(type as keyof typeof NOTIFICATION_VERB);
      expect(types[type as keyof typeof types], type).toBe(hasActor ? `{name} ${verb}` : verb);
    }
  });

  it.each(SUPPORTED_LOCALES)("%s names the person in exactly the notifications that have one", (locale) => {
    const types = DICTIONARIES[locale].pages.notifications.types;
    for (const type of Object.keys(NOTIFICATION_VERB) as (keyof typeof NOTIFICATION_VERB)[]) {
      expect(types[type].includes("{name}"), type).toBe(notificationHasActor(type));
    }
  });

  it("has a label for every report reason", () => {
    expect(Object.keys(en.ui.report.reasons).sort()).toEqual([...reportReasonCategoryValues].sort());
  });

  it("has a name for every ringtone and emoji style", () => {
    expect(Object.keys(en.settings.calls.ringtones).sort()).toEqual([...RINGTONE_IDS].sort());
    expect(Object.keys(en.settings.emoji.styles).sort()).toEqual([...EMOJI_STYLE_VALUES].sort());
  });

  it("lists every general interest, under its stored name in English", () => {
    expect(Object.keys(en.vocab.interests)).toEqual([...GENERAL_INTERESTS]);
    for (const interest of GENERAL_INTERESTS) expect(en.vocab.interests[interest]).toBe(interest);
  });

  it("lists every general Circle category and every collaboration type, under its stored name in English", () => {
    expect(Object.keys(en.vocab.circleCategories)).toEqual([...GENERAL_CIRCLE_CATEGORIES]);
    for (const category of GENERAL_CIRCLE_CATEGORIES) expect(en.vocab.circleCategories[category]).toBe(category);
    expect(Object.keys(en.vocab.collabTypes)).toEqual([...COLLAB_TYPES]);
    for (const type of COLLAB_TYPES) expect(en.vocab.collabTypes[type]).toBe(type);
  });

  it.each(TRANSLATED)("%s shows a Circle category or collaboration type it has no name for as stored", (locale) => {
    const { circleCategories, collabTypes } = DICTIONARIES[locale].vocab;
    expect(vocabName("Bookkeeping", circleCategories)).toBe("Bookkeeping");
    expect(vocabName("constructor", collabTypes)).toBe("constructor");
    expect(vocabName("Travel", circleCategories)).toBe(circleCategories.Travel);
    expect(vocabName("Mentorship", collabTypes)).toBe(collabTypes.Mentorship);
  });

  it.each(TRANSLATED)("%s shows an interest it has no name for as stored", (locale) => {
    const interests = DICTIONARIES[locale].vocab.interests;
    expect(interestName("Bookkeeping", interests)).toBe("Bookkeeping");
    expect(interestName("toString", interests)).toBe("toString");
    expect(interestName("Travel", interests)).toBe(interests.Travel);
  });

  it.each(TRANSLATED)("%s names every spoken language, and words the listed ones itself", (locale) => {
    const extras = DICTIONARIES[locale].vocab.languages;
    for (const extra of Object.keys(extras)) expect(LANGUAGES as readonly string[], extra).toContain(extra);
    for (const language of LANGUAGES) {
      expect(languageName(language, locale, extras).trim(), language).not.toBe("");
      expect(languageName(language, "en", extras)).toBe(language);
    }
    expect(languageName("Mandarin Chinese", locale, extras)).toBe(extras["Mandarin Chinese"]);
    expect(languageName("Not a language", locale, extras)).toBe("Not a language");
  });
});
