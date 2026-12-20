import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { FAQ_CONTENT } from "./content";
import { FAQ_IDS, FAQ_SECTION_IDS } from "./ids";
import { FAQ_MARKUP, answerLinks } from "./markup";
import { PRIVATE_AVATARS_NOTE } from "./content/private-avatars";
import { PRIVATE_CHAT_MEDIA_NOTE } from "./content/private-chat-media";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";

// The English FAQ is JSX in page.tsx, which a node test can't import (it reads the session). Its ids are read from
// the source instead: every `id: "…"` in the `sections` array, in order, sections first.
const pageSource = readFileSync(path.resolve(import.meta.dirname, "page.tsx"), "utf8");
const sectionsSource = pageSource.slice(pageSource.indexOf("const sections"), pageSource.indexOf("export default"));
const englishSectionIds = [...sectionsSource.matchAll(/^ {4}id: "([^"]+)",$/gm)].map((m) => m[1]);
const englishItemIds = [...sectionsSource.matchAll(/^ {8}id: "([^"]+)",$/gm)].map((m) => m[1]);
const englishLinks = [...sectionsSource.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]).sort();

const LANGUAGES = Object.keys(FAQ_CONTENT) as Array<keyof typeof FAQ_CONTENT>;

describe("FAQ ids", () => {
  it("lists exactly the sections and entries of the English page, in order", () => {
    expect(englishSectionIds).toEqual([...FAQ_SECTION_IDS]);
    expect(englishItemIds).toEqual([...FAQ_IDS]);
  });

  it("has no duplicates, and every id works as an anchor", () => {
    expect(new Set(FAQ_IDS).size).toBe(FAQ_IDS.length);
    for (const id of FAQ_IDS) expect(id, id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });
});

describe.each(LANGUAGES)("FAQ in %s", (language) => {
  const content = FAQ_CONTENT[language];

  it("has every section and every entry, and nothing else", () => {
    expect(Object.keys(content.sections).sort()).toEqual([...FAQ_SECTION_IDS].sort());
    expect(Object.keys(content.items).sort()).toEqual([...FAQ_IDS].sort());
  });

  it("has no empty text", () => {
    expect(content.heading.trim()).not.toBe("");
    expect(content.intro.trim()).not.toBe("");
    for (const id of FAQ_SECTION_IDS) expect(content.sections[id].trim(), id).not.toBe("");
    for (const id of FAQ_IDS) {
      expect(content.items[id].q.trim(), id).not.toBe("");
      expect(content.items[id].a.trim(), id).not.toBe("");
    }
  });

  it("uses only markup the page can draw", () => {
    for (const id of FAQ_IDS) {
      const { q, a } = content.items[id];
      // Questions are plain text.
      expect(q, id).not.toMatch(/[*`[\]]|\n/);
      // What is left once every well-formed token is taken out must hold no stray marker: an unclosed ** or `, a
      // link whose target isn't an internal path.
      const rest = a.replace(FAQ_MARKUP, "");
      expect(rest, id).not.toMatch(/[*`]|\]\(|\[[^\]]*\]/);
      // Paragraphs are separated by exactly one blank line: no other line break survives the split.
      for (const paragraph of a.split("\n\n")) expect(paragraph, id).not.toContain("\n");
    }
  });

  it("links to the same pages as the English", () => {
    const links = FAQ_IDS.flatMap((id) => answerLinks(content.items[id].a)).sort();
    expect(links).toEqual(englishLinks);
  });

  it("keeps the product names", () => {
    const all = FAQ_IDS.map((id) => `${content.items[id].q} ${content.items[id].a}`).join(" ");
    for (const name of ["YuKon3t", "Circles", "Collab Boards", "Muse", "Ambient", "Inner Circle"]) expect(all).toContain(name);
  });

  it("keeps every number the English answer about view-once media and hidden chats states", () => {
    // The figures these answers promise. A translation that drops or changes one is wrong whatever else it says.
    const figures: Array<[(typeof FAQ_IDS)[number], string[]]> = [
      ["send-photo-video-disappears-after", ["64", "14"]],
      ["save-chat-photo-video", ["60", "10"]],
      ["who-can-open-chat-media", ["30", "2", "15"]],
      ["hiding-chat", ["4", "8"]],
      ["open-hidden-chat-unhide-one", ["10"]],
      ["forgot-pin-happens-hidden-chats", ["5", "15"]],
      ["add-more-people-call", ["8"]],
      ["there-limit-long-call-last", ["12"]],
      ["says-account-locked-happened", ["4", "24"]],
      ["who-join-yukon3t", ["16", "17"]],
      ["ambient-2", ["8", "48"]],
      ["did-live-stream-end-its", ["30"]],
      ["difference-between-watching-joining-guest", ["10", "4"]],
      ["invite-people-on-stage-live", ["10", "15"]],
      ["which-video-formats-upload-everyone", ["2"]],
      ["need-sign-up", ["3", "20"]],
      ["pick-category-circle", ["5"]],
    ];
    for (const [id, numbers] of figures) {
      const found = content.items[id].a.match(/\d+/g) ?? [];
      for (const number of numbers) expect(found, `${id}: ${number}`).toContain(number);
    }
  });
});

describe("Play again in the games with someone (Phase B)", () => {
  const GAMES = ["play-four-in-a-row", "play-chess", "play-pool", "play-snooker", "play-word-tiles", "play-tic-tac-toe"] as const;
  const englishEntry = (id: string) => {
    const from = sectionsSource.indexOf(`id: "${id}"`);
    return sectionsSource.slice(from, sectionsSource.indexOf("\n      },\n", from));
  };

  it("names the button in every one of the six entries, in English and in every language, as the app labels it", () => {
    for (const id of GAMES) expect(englishEntry(id), id).toContain(`<strong>${DICTIONARIES.en.games.four.together.playAgain}</strong>`);
    for (const language of LANGUAGES) {
      const label = DICTIONARIES[language].games.four.together.playAgain;
      for (const id of GAMES) expect(FAQ_CONTENT[language].items[id].a, `${language} ${id}`).toContain(`**${label}**`);
    }
  });

  it("says in Four in a Row that the first move switches and a game that ended without a result can't be played again", () => {
    const four = englishEntry("play-four-in-a-row");
    expect(four).toContain("the first move goes to whoever");
    expect(four).toContain("not a week without");
    expect(four).toContain("A game started with Play again is a new game between the");
  });
});

describe("inviting connections to a game (Phase C)", () => {
  const englishEntry = (id: string) => {
    const from = sectionsSource.indexOf(`id: "${id}"`);
    return sectionsSource.slice(from, sectionsSource.indexOf("\n      },\n", from));
  };

  it("names the picker's connections option in Four in a Row, in English and in every language, as the app labels it", () => {
    expect(englishEntry("play-four-in-a-row")).toContain(`<strong>${DICTIONARIES.en.games.four.together.connectionsOption}</strong>`);
    expect(englishEntry("play-four-in-a-row")).not.toContain("You can only play someone");
    for (const language of LANGUAGES) {
      const label = DICTIONARIES[language].games.four.together.connectionsOption;
      expect(FAQ_CONTENT[language].items["play-four-in-a-row"].a, language).toContain(`**${label}**`);
    }
  });
});

describe("best of three (Phase D)", () => {
  const GAMES = ["play-four-in-a-row", "play-chess", "play-pool", "play-snooker", "play-word-tiles", "play-tic-tac-toe"] as const;
  const englishEntry = (id: string) => {
    const from = sectionsSource.indexOf(`id: "${id}"`);
    return sectionsSource.slice(from, sectionsSource.indexOf("\n      },\n", from));
  };

  it("names Best of three in all six game entries, and the invite choice and both buttons in Four in a Row, as the app labels them", () => {
    const en = DICTIONARIES.en.games.four.together;
    for (const id of GAMES) expect(englishEntry(id), id).toContain(`<strong>${en.bestOfThree}</strong>`);
    for (const label of [en.singleGame, en.seriesNext, en.seriesAgain]) expect(englishEntry("play-four-in-a-row")).toContain(`<strong>${label}</strong>`);
    expect(englishEntry("play-four-in-a-row")).toContain("never stored");
    expect(englishEntry("play-four-in-a-row").replace(/\s+/g, " ")).toContain("can no longer play each other");
    for (const language of LANGUAGES) {
      const tt = DICTIONARIES[language].games.four.together;
      for (const id of GAMES) expect(FAQ_CONTENT[language].items[id].a, `${language} ${id}`).toContain(`**${tt.bestOfThree}**`);
      for (const label of [tt.singleGame, tt.seriesNext, tt.seriesAgain]) {
        expect(FAQ_CONTENT[language].items["play-four-in-a-row"].a, `${language} ${label}`).toContain(`**${label}**`);
      }
      // Next game is named again where the entry says it isn't available once the two can no longer play.
      expect(FAQ_CONTENT[language].items["play-four-in-a-row"].a.split(`**${tt.seriesNext}**`).length - 1, language).toBe(2);
    }
  });

  it("no longer says flatly that nothing is added up or that there are no totals, in English", () => {
    for (const id of GAMES) {
      const entry = englishEntry(id).replace(/\s+/g, " ");
      expect(entry, id).not.toMatch(/no scores, totals or rankings|: nothing is added up/);
    }
  });
});

describe("private profile pictures note", () => {
  it("exists in every language, as plain text the page can draw", () => {
    for (const language of ["en", ...LANGUAGES] as const) {
      const note = PRIVATE_AVATARS_NOTE[language];
      expect(note.trim(), language).not.toBe("");
      expect(note, language).not.toMatch(/[*`[\]]|\n/);
    }
  });

  it("is attached to the profile-picture entry", () => {
    const entry = sectionsSource.slice(sectionsSource.indexOf('id: "save-someones-profile-picture"'));
    expect(entry.slice(0, entry.indexOf("a: ("))).toContain("privateAvatarsNote: true");
  });
});

describe("private chat media (CHAT_MEDIA_PRIVATE=all) FAQ text", () => {
  it("the save note exists in every language, as plain text the page can draw", () => {
    for (const language of ["en", ...LANGUAGES] as const) {
      const note = PRIVATE_CHAT_MEDIA_NOTE[language];
      expect(note.trim(), language).not.toBe("");
      expect(note, language).not.toMatch(/[*`[\]]|\n/);
    }
  });

  it("is shown only while new chat media really is private: the entry and the note are switch-gated", () => {
    const entry = sectionsSource.slice(sectionsSource.indexOf('id: "who-can-open-chat-media"'));
    expect(entry.slice(0, entry.indexOf("a: ("))).toContain("requiresPrivateChatMedia: true");
    const save = sectionsSource.slice(sectionsSource.indexOf('id: "save-chat-photo-video"'));
    expect(save.slice(0, save.indexOf("a: ("))).toContain("privateChatMediaNote: true");
    expect(pageSource).toContain('chatMediaPrivateScope(chatMediaPrivateMode(), isChatBucketConfigured()) === "all"');
  });

  it("says honestly that older files are not private yet, and that secret-chat media is not end-to-end encrypted", () => {
    const english = sectionsSource.slice(sectionsSource.indexOf('id: "who-can-open-chat-media"'), sectionsSource.indexOf('id: "when-open-chat-jump-straight"'));
    expect(english).toContain("sent before this");
    expect(english).toContain("not end-to-end encrypted");
    expect(english).toContain("screenshot");
  });
});

describe("Tic-Tac-Toe levels with someone (Phase E)", () => {
  const englishEntry = () => {
    const from = sectionsSource.indexOf('id: "play-tic-tac-toe"');
    return sectionsSource.slice(from, sectionsSource.indexOf("\n      },\n", from)).replace(/\s+/g, " ");
  };
  const together = (text: string) => text.slice(text.lastIndexOf("\n\n"));

  it("says who picks the level, the three boards, that the invitee sees it first, and the honest note on 3 x 3 and 4 x 4, in English", () => {
    const entry = englishEntry();
    const withSomeone = entry.slice(entry.indexOf("With someone:"));
    expect(withSomeone).toContain("Whoever invites chooses the level, which is the board");
    for (const text of ["Beginner (3 × 3, three in a row)", "Intermediate (4 × 4, three in a row)", "Expert (5 × 5, four in a row"]) expect(withSomeone).toContain(text);
    expect(withSomeone).toContain("sees the level before answering");
    expect(withSomeone).toContain("two careful players usually draw");
    expect(withSomeone).toContain("can always force a line, but the first move alternates every game");
    expect(withSomeone).toContain("so it evens out over games");
    expect(withSomeone).not.toContain("which is why the first move");
    expect(entry).not.toContain("always on the 5 × 5 board");
  });

  it("names the three levels and their boards in the with-someone part of every language's entry", () => {
    for (const language of LANGUAGES) {
      const part = together(FAQ_CONTENT[language].items["play-tic-tac-toe"].a);
      const g = DICTIONARIES[language].games;
      for (const level of ["beginner", "intermediate", "expert"] as const) expect(part, `${language} ${level}`).toContain(g.difficulties[level]);
      for (const board of ["3 × 3", "4 × 4", "5 × 5"]) expect(part, `${language} ${board}`).toContain(board);
      expect(part, language).toContain(`**${g.four.together.playAgain}**`);
    }
  });
});

describe("Bowling online: Quick game", () => {
  const englishEntry = () => {
    const from = sectionsSource.indexOf('id: "play-bowling"');
    return sectionsSource.slice(from, sectionsSource.indexOf("\n      },\n", from)).replace(/\s+/g, " ");
  };

  it("names the format choice as the app labels it and says how a quick game is decided, in English", () => {
    const entry = englishEntry();
    const bt = DICTIONARIES.en.games.bowling.together;
    for (const label of [bt.formatLabel, bt.formatFull, bt.formatQuick]) expect(entry).toContain(`<strong>${label}</strong>`);
    for (const text of ["three throws", "full rack of ten pins", "equal totals are a draw", "always a single game, never a best of three", "whether a game is a quick game"]) {
      expect(entry).toContain(text);
    }
  });

  it("has the Quick game paragraph, with the app's labels, in every language", () => {
    for (const language of LANGUAGES) {
      const bt = DICTIONARIES[language].games.bowling.together;
      const paragraph = FAQ_CONTENT[language].items["play-bowling"].a.split("\n\n").find((p) => p.startsWith(`**${bt.formatQuick}`));
      expect(paragraph, language).toBeDefined();
      for (const label of [bt.formatLabel, bt.formatFull, bt.formatQuick, DICTIONARIES[language].games.four.together.playAgain]) {
        expect(paragraph, `${language} ${label}`).toContain(`**${label}**`);
      }
    }
  });
});
