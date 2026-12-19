import { describe, expect, it } from "vitest";
import { decodeNotice, encodeNotice, noticeText, type Notice } from "@/lib/notification-notice";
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
