import { describe, expect, it } from "vitest";
import {
  GAME_OVER_OUTCOMES,
  NOTICE_GAMES,
  decodeNotice,
  encodeNotice,
  noticeStandsAlone,
  noticeText,
  type Notice,
} from "@/lib/notification-notice";
import { MATCH_GAMES } from "@/lib/games/matches";
import { pagesEn } from "@/lib/i18n/en/pages";
import { violationKeysFromReasons } from "@/lib/moderation-labels";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";
import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";

const t = pagesEn.notifications.notices;

describe("encodeNotice / decodeNotice", () => {
  it("round-trips every kind", () => {
    const notices: Notice[] = [
      { kind: "video_flagged", categories: ["sexual", "violence/graphic"] },
      { kind: "video_flagged", categories: [] },
      { kind: "recording_failed" },
      { kind: "recording_flagged", categories: ["moderation_api_error"] },
      { kind: "recording_flagged", categories: [] },
      { kind: "new_members", others: 1 },
      { kind: "new_members", others: 42 },
      { kind: "birthday_wishes", others: 1 },
      { kind: "birthday_wishes", others: 12 },
      { kind: "gift_received", gift: "Diamond Heart" },
      { kind: "gift_received", gift: "Rose, \"red\": a:b" },
      { kind: "game_accepted_you_first" },
      { kind: "game_next_you_first" },
      { kind: "game_left_your_turn" },
      { kind: "game_player_left_your_turn" },
      { kind: "game_turn_bowling_quick" },
      ...NOTICE_GAMES.map((game): Notice => ({ kind: "game_turn", game })),
      ...NOTICE_GAMES.flatMap((game) => GAME_OVER_OUTCOMES.map((outcome): Notice => ({ kind: "game_over", game, outcome }))),
    ];
    for (const notice of notices) expect(decodeNotice(encodeNotice(notice))).toEqual(notice);
  });

  it("returns null for nothing or anything it doesn't know, so the stored message is shown", () => {
    expect(decodeNotice(null)).toBeNull();
    expect(decodeNotice(undefined)).toBeNull();
    expect(decodeNotice("")).toBeNull();
    expect(decodeNotice("something_new:x")).toBeNull();
    expect(decodeNotice("recording_failed:x")).toBeNull();
    expect(decodeNotice("new_members")).toBeNull();
    expect(decodeNotice("new_members:0")).toBeNull();
    expect(decodeNotice("new_members:-2")).toBeNull();
    expect(decodeNotice("new_members:1.5")).toBeNull();
    expect(decodeNotice("birthday_wishes")).toBeNull();
    expect(decodeNotice("birthday_wishes:0")).toBeNull();
    expect(decodeNotice("gift_received")).toBeNull();
    expect(decodeNotice("gift_received:not json")).toBeNull();
    expect(decodeNotice('gift_received:[""]')).toBeNull();
    expect(decodeNotice('gift_received:["a","b"]')).toBeNull();
    expect(decodeNotice("gift_received:[3]")).toBeNull();
  });
});

describe("noticeText", () => {
  it("dedupes categories that read the same and keeps their order", () => {
    const categories = violationKeysFromReasons(["frame@1s: self-harm/intent,violence", "audio: self-harm"]);
    expect(categories).toEqual(["self-harm", "violence"]);
    expect(noticeText({ kind: "video_flagged", categories }, t, ", ")).toBe(
      "A video you posted was flagged by our automated review (self-harm content, violent content) and is on hold pending a closer look.",
    );
  });

  it("words a category the dictionary doesn't have as English always has", () => {
    expect(noticeText({ kind: "video_flagged", categories: ["some_new/category"] }, t, ", ")).toContain(
      "(some new category)",
    );
  });
});

describe("noticeText for a new-members digest", () => {
  it("says one other person, or how many others", () => {
    expect(noticeText({ kind: "new_members", others: 1 }, t, ", ")).toBe("and 1 other person just joined YuKon3t");
    expect(noticeText({ kind: "new_members", others: 7 }, t, ", ")).toBe("and 7 others just joined YuKon3t");
    expect(noticeText({ kind: "birthday_wishes", others: 1 }, t, ", ")).toBe(
      "and 1 other person wished you a happy birthday",
    );
    expect(noticeText({ kind: "birthday_wishes", others: 3 }, t, ", ")).toBe("and 3 others wished you a happy birthday");
  });
});

describe("game turn notice variants", () => {
  const kinds = ["game_accepted_you_first", "game_next_you_first", "game_left_your_turn"] as const;

  it("round-trip as their bare kind", () => {
    for (const kind of kinds) {
      expect(encodeNotice({ kind })).toBe(kind);
      expect(decodeNotice(kind)).toEqual({ kind });
    }
  });

  it("decode anything else, a payload or a near miss included, as null (the row keeps its type's sentence)", () => {
    for (const kind of kinds) expect(decodeNotice(`${kind}:x`)).toBeNull();
    expect(decodeNotice(`${kinds[0]}:`)).toBeNull();
    expect(decodeNotice("game_some_new_variant")).toBeNull();
    expect(decodeNotice("GAME_ACCEPTED_YOU_FIRST")).toBeNull();
  });

  it("word each one in English after the actor's name", () => {
    expect(noticeText({ kind: "game_accepted_you_first" }, t, ", ")).toBe("accepted your game invite: you go first");
    expect(noticeText({ kind: "game_next_you_first" }, t, ", ")).toBe("started the next game of your best of three: you go first");
    expect(noticeText({ kind: "game_left_your_turn" }, t, ", ")).toBe("left your Word Tiles group game: it's your turn");
  });

  it.each(SUPPORTED_LOCALES)("word each one in %s: its own sentence, never the ordinary turn's, no placeholder left", (locale) => {
    const notices = DICTIONARIES[locale].pages.notifications;
    const texts = kinds.map((kind) => noticeText({ kind }, notices.notices, ", "));
    expect(new Set(texts).size).toBe(3);
    for (const text of texts) {
      expect(text.trim().length).toBeGreaterThan(10);
      expect(text).not.toMatch(/[{}]/);
      expect(text).not.toBe(notices.types.GAME_MATCH_TURN.replace("{name}", "").trim());
      if (locale !== "en") expect(kinds.map((kind) => noticeText({ kind }, t, ", "))).not.toContain(text);
    }
    expect(texts).toEqual([notices.notices.gameAcceptedYouFirst, notices.notices.gameNextYouFirst, notices.notices.gameLeftYourTurn]);
  });
});

describe("noticeText for a received gift", () => {
  it("names the gift after the sender's name", () => {
    expect(noticeText({ kind: "gift_received", gift: "Diamond Heart" }, t, ", ")).toBe("sent you a gift: Diamond Heart");
  });
});

describe("game turn and finish notices (per game)", () => {
  const ALL: Notice[] = [
    ...NOTICE_GAMES.map((game): Notice => ({ kind: "game_turn", game })),
    ...NOTICE_GAMES.flatMap((game) => GAME_OVER_OUTCOMES.map((outcome): Notice => ({ kind: "game_over", game, outcome }))),
  ];

  it("name every match game, and only those", () => {
    expect([...NOTICE_GAMES].sort()).toEqual([...MATCH_GAMES].sort());
  });

  it("encode the game (and the outcome) in messageData", () => {
    expect(encodeNotice({ kind: "game_turn", game: "chess" })).toBe("game_turn:chess");
    expect(encodeNotice({ kind: "game_over", game: "bowling", outcome: "yours" })).toBe("game_over:bowling:yours");
    expect(encodeNotice({ kind: "game_player_left_your_turn" })).toBe("game_player_left_your_turn");
  });

  it("decode an old row, an unknown game or outcome, or a malformed value as null: the row keeps the generic sentence", () => {
    // Rows stored before notices named the game have no messageData at all.
    expect(decodeNotice(null)).toBeNull();
    for (const bad of [
      "game_turn",
      "game_turn:",
      "game_turn:checkers",
      "game_turn:chess:yours",
      "game_turn:chess:",
      "game_over",
      "game_over:chess",
      "game_over:chess:won",
      "game_over:chess:yours:extra",
      "game_over:sudoku:draw",
      "GAME_TURN:chess",
      "game_player_left_your_turn:x",
    ]) {
      expect(decodeNotice(bad), bad).toBeNull();
    }
  });

  it("word each game's move and finish in English after the actor's name", () => {
    const turn = (game: (typeof NOTICE_GAMES)[number]) => noticeText({ kind: "game_turn", game }, t, ", ");
    expect(turn("chess")).toBe("made a move in your game of Chess");
    expect(turn("fourInARow")).toBe("dropped a disc in your game of Four in a Row");
    expect(turn("ticTacToe")).toBe("placed a mark in your game of Tic-Tac-Toe");
    expect(turn("pool")).toBe("took a shot in your game of Pool");
    expect(turn("snooker")).toBe("took a shot in your game of Snooker");
    expect(turn("wordTiles")).toBe("took their turn in your game of Word Tiles");
    expect(turn("bowling")).toBe("bowled their frame in your game of Bowling");
    expect(noticeText({ kind: "game_over", game: "chess", outcome: "theirs" }, t, ", ")).toBe("finished your game of Chess: it's theirs");
    expect(noticeText({ kind: "game_over", game: "pool", outcome: "yours" }, t, ", ")).toBe("finished your game of Pool: it's yours");
    expect(noticeText({ kind: "game_over", game: "ticTacToe", outcome: "draw" }, t, ", ")).toBe(
      "finished your game of Tic-Tac-Toe: it's a draw",
    );
    expect(noticeText({ kind: "game_over", game: "fourInARow", outcome: "ended" }, t, ", ")).toBe(
      "finished your game of Four in a Row without a result",
    );
    expect(noticeText({ kind: "game_player_left_your_turn" }, t, ", ")).toBe("A player left your Word Tiles group game: it's your turn");
  });

  it.each(SUPPORTED_LOCALES)("word every game x outcome in %s: filled, distinct, never the generic sentence", (locale) => {
    const notices = DICTIONARIES[locale].pages.notifications;
    const generic = notices.types.GAME_MATCH_TURN.replace("{name}", "").trim();
    const texts = ALL.map((notice) => noticeText(notice, notices.notices, ", "));
    expect(new Set(texts).size).toBe(ALL.length);
    for (const text of texts) {
      expect(text.trim().length).toBeGreaterThan(10);
      expect(text).not.toMatch(/[{}]/);
      expect(text).not.toBe(generic);
      if (locale !== "en") expect(ALL.map((notice) => noticeText(notice, t, ", "))).not.toContain(text);
    }
    // Each finish names its game the way that language's gameOf does.
    for (const game of NOTICE_GAMES) {
      for (const outcome of GAME_OVER_OUTCOMES) {
        expect(noticeText({ kind: "game_over", game, outcome }, notices.notices, ", ")).toContain(notices.notices.gameOf[game]);
      }
    }
  });

  describe("a resignation (game_over:<game>:resigned)", () => {
    const EN: Record<(typeof NOTICE_GAMES)[number], string> = {
      fourInARow: "resigned your game of Four in a Row: it's yours",
      chess: "resigned your game of Chess: it's yours",
      pool: "resigned your game of Pool: it's yours",
      snooker: "resigned your game of Snooker: it's yours",
      wordTiles: "resigned your game of Word Tiles: it's yours",
      ticTacToe: "resigned your game of Tic-Tac-Toe: it's yours",
      bowling: "resigned your game of Bowling: it's yours",
    };

    it("encodes and decodes for every match game, and only those", () => {
      for (const game of NOTICE_GAMES) {
        const notice: Notice = { kind: "game_over", game, outcome: "resigned" };
        expect(encodeNotice(notice)).toBe(`game_over:${game}:resigned`);
        expect(decodeNotice(`game_over:${game}:resigned`)).toEqual(notice);
      }
      for (const bad of [
        "game_over:sudoku:resigned",
        "game_over:memory:resigned",
        "game_over::resigned",
        "game_over:chess:resigned:extra",
        "game_over:chess:Resigned",
        "game_over:resigned",
        "game_turn:chess:resigned",
        "game_over:chess:forfeited",
      ]) {
        expect(decodeNotice(bad), bad).toBeNull();
      }
    });

    it("decodes as null in a bundle whose outcomes predate it, so an older app shows the generic sentence", () => {
      // An older decodeGameNotice: the same rules with the four outcomes it knew.
      const OLD = ["theirs", "yours", "draw", "ended"];
      const oldDecode = (data: string) => {
        const [kind, game, outcome, ...extra] = data.split(":");
        return kind === "game_over" && (NOTICE_GAMES as readonly string[]).includes(game) && OLD.includes(outcome) && !extra.length;
      };
      for (const game of NOTICE_GAMES) expect(oldDecode(encodeNotice({ kind: "game_over", game, outcome: "resigned" }))).toBe(false);
    });

    it("words each game in English after the resigner's name", () => {
      for (const game of NOTICE_GAMES) expect(noticeText({ kind: "game_over", game, outcome: "resigned" }, t, ", ")).toBe(EN[game]);
    });

    it.each(SUPPORTED_LOCALES)("words each game in %s: filled, its own game phrase, not the other outcomes' or English", (locale) => {
      const notices = DICTIONARIES[locale].pages.notifications.notices;
      for (const game of NOTICE_GAMES) {
        const text = noticeText({ kind: "game_over", game, outcome: "resigned" }, notices, ", ");
        expect(text).not.toMatch(/[{}]/);
        expect(text).toContain(notices.gameOf[game]);
        for (const other of GAME_OVER_OUTCOMES.filter((o) => o !== "resigned")) {
          expect(text).not.toBe(noticeText({ kind: "game_over", game, outcome: other }, notices, ", "));
        }
        if (locale !== "en") {
          expect(text).not.toBe(EN[game]);
          expect(text).not.toMatch(/resign/i);
        }
      }
      // The same placeholders as English.
      expect(notices.gameOverResigned.match(/\{\w+\}/g)).toEqual(t.gameOverResigned.match(/\{\w+\}/g));
    });

    it("reads differently in every language", () => {
      const texts = SUPPORTED_LOCALES.map((locale) => DICTIONARIES[locale].pages.notifications.notices.gameOverResigned);
      expect(new Set(texts).size).toBe(SUPPORTED_LOCALES.length);
    });
  });

  it.each(SUPPORTED_LOCALES)("word the nameless leave in %s as a whole sentence", (locale) => {
    const text = noticeText({ kind: "game_player_left_your_turn" }, DICTIONARIES[locale].pages.notifications.notices, ", ");
    expect(text).toBe(DICTIONARIES[locale].pages.notifications.notices.gamePlayerLeftYourTurn);
    expect(text).not.toBe(DICTIONARIES[locale].pages.notifications.notices.gameLeftYourTurn);
  });

  it("stand alone (no actor's name in front) only for the nameless leave", () => {
    expect(noticeStandsAlone({ kind: "game_player_left_your_turn" })).toBe(true);
    expect(noticeStandsAlone(null)).toBe(false);
    expect(noticeStandsAlone({ kind: "game_left_your_turn" })).toBe(false);
    for (const notice of ALL) expect(noticeStandsAlone(notice)).toBe(false);
  });
});

describe("a throw in a Bowling Quick game (game_turn_bowling_quick)", () => {
  it("round-trips as its bare kind and decodes a payload or near miss as null", () => {
    expect(encodeNotice({ kind: "game_turn_bowling_quick" })).toBe("game_turn_bowling_quick");
    expect(decodeNotice("game_turn_bowling_quick")).toEqual({ kind: "game_turn_bowling_quick" });
    expect(decodeNotice("game_turn_bowling_quick:x")).toBeNull();
    expect(decodeNotice("game_turn:bowlingQuick")).toBeNull();
    expect(decodeNotice("GAME_TURN_BOWLING_QUICK")).toBeNull();
  });

  it("says a throw in a quick game in English, not a frame", () => {
    expect(noticeText({ kind: "game_turn_bowling_quick" }, t, ", ")).toBe("took a throw in your quick game of Bowling");
  });

  it.each(SUPPORTED_LOCALES)("has its own sentence in %s, never the full game's frame sentence, no placeholder left", (locale) => {
    const notices = DICTIONARIES[locale].pages.notifications.notices;
    const text = noticeText({ kind: "game_turn_bowling_quick" }, notices, ", ");
    expect(text).toBe(notices.gameTurnBowlingQuick);
    expect(text.trim().length).toBeGreaterThan(10);
    expect(text).not.toMatch(/[{}]/);
    expect(text).not.toBe(notices.gameTurn.bowling);
    if (locale !== "en") expect(text).not.toBe(t.gameTurnBowlingQuick);
  });
});
