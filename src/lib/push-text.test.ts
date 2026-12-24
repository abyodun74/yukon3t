import { describe, expect, it, vi } from "vitest";
import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";
import { HIDDEN_CALLER_NAME, hiddenPushPayload } from "@/lib/hidden-chats-rules";
import { NOTIFICATION_VERB } from "@/lib/notification-text";
import { pushPreview } from "@/lib/e2ee/secret-chat";
import {
  activityLine,
  birthdayPush,
  groupByLocale,
  hiddenPush,
  incomingCallPush,
  messagePush,
  nameOrSomeone,
  noticeLine,
  noticePushLine,
  noticePushTitle,
  perLocale,
  ringCallerName,
  storedLocale,
} from "@/lib/push-text";
import { pushEn } from "@/lib/i18n/en/push";
import { GAME_OVER_OUTCOMES, NOTICE_GAMES, type Notice } from "@/lib/notification-notice";

const resolve = <T,>(payload: T | ((locale: "en") => T)) =>
  typeof payload === "function" ? (payload as (locale: "en") => T)("en") : payload;

describe("storedLocale", () => {
  it("reads a supported language and treats anything else as English", () => {
    expect(storedLocale("ar")).toBe("ar");
    expect(storedLocale("pt")).toBe("pt");
    expect(storedLocale(null)).toBe("en");
    expect(storedLocale(undefined)).toBe("en");
    expect(storedLocale("de")).toBe("de");
    expect(storedLocale("sw")).toBe("sw");
    expect(storedLocale("ja")).toBe("en");
    expect(storedLocale("AR")).toBe("en");
  });
});

describe("perLocale", () => {
  it("words a payload once per language however often it is asked for", () => {
    const build = vi.fn((locale: string) => ({ title: locale }));
    const payloadFor = perLocale(build);
    payloadFor("es");
    payloadFor("es");
    payloadFor("ar");
    payloadFor("es");
    expect(build).toHaveBeenCalledTimes(2);
    expect(payloadFor("ar")).toEqual({ title: "ar" });
  });

  it("hands a plain payload back as it is", () => {
    const payload = { title: "Ada" };
    expect(perLocale(payload)("fr")).toBe(payload);
  });
});

describe("groupByLocale", () => {
  it("groups by stored language, unknown ones with English, in first-seen order", () => {
    const tokens = [
      { id: "a", locale: "ar" },
      { id: "b", locale: null },
      { id: "c", locale: "ar" },
      { id: "d", locale: "xx" },
      { id: "e", locale: "es" },
    ];
    const groups = groupByLocale(tokens, (t) => t.locale);
    expect([...groups.keys()]).toEqual(["ar", "en", "es"]);
    expect(groups.get("ar")!.map((t) => t.id)).toEqual(["a", "c"]);
    expect(groups.get("en")!.map((t) => t.id)).toEqual(["b", "d"]);
  });
});

describe("English output is unchanged", () => {
  it("hidden-chat payload", () => {
    expect(hiddenPush("en")).toEqual(hiddenPushPayload());
    expect(hiddenPushPayload()).toEqual({ title: "YuKon3t", body: "You have a new notification", url: "/home" });
  });

  it("incoming call", () => {
    expect(resolve(incomingCallPush("VIDEO", "Ana", "call1"))).toEqual({
      title: "Incoming video call",
      body: "Ana is calling you",
      url: "/",
      tag: "call-call1",
    });
    expect(resolve(incomingCallPush("AUDIO", HIDDEN_CALLER_NAME, "call1")).body).toBe("Private call is calling you");
    expect(resolve(incomingCallPush("AUDIO", null, "call1")).body).toBe("Someone is calling you");
    expect(resolve(incomingCallPush("AUDIO", null, "call1")).title).toBe("Incoming voice call");
  });

  it("message", () => {
    const base = { senderName: "Ana", secret: false, mediaType: "NONE" as const, url: "/messages/c1" };
    expect(messagePush({ ...base, content: "hi" })("en")).toEqual({ title: "Ana", body: "hi", url: "/messages/c1" });
    expect(messagePush({ ...base, senderName: null, content: "hi" })("en").title).toBe("New message");
    expect(messagePush({ ...base, content: "x".repeat(300) })("en").body).toHaveLength(120);
    for (const mediaType of ["IMAGE", "VIDEO", "GIF", "AUDIO", "NONE"] as const) {
      for (const secret of [true, false]) {
        const params = { secret, content: secret ? "e2ee:v1:abc" : "hello", mediaType };
        expect(messagePush({ ...base, ...params })("en").body).toBe(pushPreview(params));
      }
    }
  });

  it("activity lines are NOTIFICATION_VERB", () => {
    for (const [type, line] of Object.entries(pushEn.activity)) {
      expect(line).toBe(NOTIFICATION_VERB[type as keyof typeof NOTIFICATION_VERB]);
    }
    expect(activityLine("POST_LIKE", "en")).toBe("liked your post");
  });

  it("system notices", () => {
    // Legacy bell rows only (the long-video review that wrote them is gone): they must still render.
    expect(noticeLine({ kind: "video_flagged", categories: ["sexual"] }, "en")).toBe(
      "A video you posted was flagged by our automated review (sexually explicit content) and is on hold pending a closer look.",
    );
    expect(noticeLine({ kind: "recording_failed" }, "en")).toBe(
      "Your live stream recording couldn't be posted to the Home Feed. The recording itself is still available to download from the stream's Recordings list.",
    );
    expect(noticeLine({ kind: "recording_flagged", categories: [] }, "en")).toBe(
      "Your live stream recording couldn't be posted to the Home Feed — our automated review flagged it. The recording itself is still available to download from the stream's Recordings list.",
    );
    expect(noticeLine({ kind: "recording_flagged", categories: ["hate", "profanity"] }, "en")).toBe(
      "Your live stream recording couldn't be posted to the Home Feed — our automated review flagged it (hateful content, profanity). The recording itself is still available to download from the stream's Recordings list.",
    );
  });
});

describe.each(SUPPORTED_LOCALES)("%s", (locale) => {
  const t = DICTIONARIES[locale].push;

  it("hidden-chat payload is one neutral line in the recipient's language", () => {
    expect(hiddenPush(locale)).toEqual({ title: "YuKon3t", body: t.hiddenBody, url: "/home" });
  });

  it("a ring names a hidden caller only by the stand-in, and a nameless one as Someone", () => {
    expect(ringCallerName(HIDDEN_CALLER_NAME, locale)).toBe(t.privateCall);
    expect(ringCallerName(null, locale)).toBe(t.someone);
    expect(ringCallerName("Ana", locale)).toBe("Ana");
    expect(nameOrSomeone(null, locale)).toBe(t.someone);
  });

  it("the incoming-call push for a hidden caller carries no name and nothing else that differs", () => {
    const hidden = (incomingCallPush("VIDEO", HIDDEN_CALLER_NAME, "call1") as (l: typeof locale) => { title: string; body: string; url: string })(locale);
    const named = (incomingCallPush("VIDEO", "Ana", "call1") as (l: typeof locale) => { title: string; body: string; url: string })(locale);
    expect(hidden.body).toBe(t.call.callingPrivate);
    expect(hidden.body).not.toContain("Ana");
    expect(hidden.title).toBe(named.title);
    expect(hidden.url).toBe(named.url);
  });

  it("a secret chat's text never reaches the push, and reads like any unreadable message", () => {
    const base = { senderName: "Ana", mediaType: "NONE" as const, url: "/messages/c1" };
    const secret = messagePush({ ...base, secret: true, content: "e2ee:v1:abc" })(locale);
    const ciphertextElsewhere = messagePush({ ...base, secret: false, content: "e2ee:v1:abc" })(locale);
    expect(secret.body).toBe(t.message.unreadable);
    expect(ciphertextElsewhere.body).toBe(t.message.unreadable);
    expect(secret.body).not.toContain("e2ee");
  });

  it("media messages read the same in a secret chat and an ordinary one", () => {
    const base = { senderName: "Ana", content: "", url: "/messages/c1" };
    for (const mediaType of ["IMAGE", "VIDEO", "GIF", "AUDIO"] as const) {
      expect(messagePush({ ...base, mediaType, secret: true })(locale).body).toBe(
        messagePush({ ...base, mediaType, secret: false })(locale).body,
      );
    }
  });

  it("a story reply says so, quoting the reply under the sender's name, like the old bespoke push", () => {
    const base = { senderName: "Ana", secret: false, mediaType: "NONE" as const, url: "/messages/c1", storyReply: true };
    const named = messagePush({ ...base, content: "love it" })(locale);
    expect(named).toEqual({ title: "Ana", body: t.storyReply.body.replace("{text}", "love it"), url: "/messages/c1" });
    expect(messagePush({ ...base, senderName: null, content: "love it" })(locale).title).toBe(t.storyReply.title);
    const long = messagePush({ ...base, content: "x".repeat(300) })(locale).body;
    expect(long).toBe(t.storyReply.body.replace("{text}", "x".repeat(120)));
    expect(messagePush({ ...base, content: "e2ee:v1:abc" })(locale).body).not.toContain("e2ee");
  });

  it("a system notice names every category it was given", () => {
    const line = noticeLine({ kind: "video_flagged", categories: ["violence", "profanity"] }, locale);
    const categories = DICTIONARIES[locale].pages.notifications.notices.categories;
    expect(line).toContain(categories.violence);
    expect(line).toContain(categories.profanity);
  });
});

describe("birthdayPush", () => {
  it("names one person, and counts the rest when several share a day", () => {
    expect(birthdayPush(["Ada"], "en")).toEqual({ title: "Ada", body: "has a birthday today" });
    expect(birthdayPush([null], "en")).toEqual({ title: "Someone", body: "has a birthday today" });
    expect(birthdayPush(["Ada", "Bo"], "en")).toEqual({
      title: "Birthdays today",
      body: "Ada and 1 other person have birthdays today",
    });
    expect(birthdayPush(["Ada", "Bo", "Cy", "Di"], "en").body).toBe("Ada and 3 others have birthdays today");
  });

  it.each(SUPPORTED_LOCALES)("leaves no placeholder unfilled in %s, with Western digits", (locale) => {
    for (const names of [["Ada"], ["Ada", "Bo"], ["Ada", "Bo", "Cy", "Di", "Ed"]]) {
      const { title, body } = birthdayPush(names, locale);
      expect(`${title} ${body}`).not.toMatch(/[{}]/);
      expect(`${title} ${body}`).toContain("Ada");
      expect(body).not.toMatch(/[٠-٩]/);
    }
    expect(birthdayPush(["Ada", "Bo", "Cy", "Di", "Ed"], locale).body).toContain("4");
  });
});

describe("noticePushLine (a turn notice variant's push line)", () => {
  const kinds = ["game_accepted_you_first", "game_next_you_first", "game_left_your_turn"] as const;

  it("keeps the English bell sentence as is, lowercase like the ordinary turn push", () => {
    expect(activityLine("GAME_MATCH_TURN", "en")).toBe("played their move in your game");
    expect(noticePushLine({ kind: "game_accepted_you_first" }, "GAME_MATCH_TURN", "en")).toBe("accepted your game invite: you go first");
  });

  it("capitalises it where the ordinary turn push is capitalised", () => {
    expect(noticePushLine({ kind: "game_accepted_you_first" }, "GAME_MATCH_TURN", "de")).toBe("Hat deine Spieleinladung angenommen: Du fängst an");
    expect(noticePushLine({ kind: "game_accepted_you_first" }, "GAME_MATCH_TURN", "es")).toBe("Aceptó tu invitación a jugar: empiezas tú");
    expect(noticePushLine({ kind: "game_left_your_turn" }, "GAME_MATCH_TURN", "fr")).toBe(
      "A quitté votre partie à plusieurs de Tuiles de mots : c'est à vous de jouer",
    );
  });

  it.each(SUPPORTED_LOCALES)("is the bell sentence with its first letter cased like the ordinary turn push in %s", (locale) => {
    const ordinary = activityLine("GAME_MATCH_TURN", locale);
    const capitalised = ordinary.charAt(0) !== ordinary.charAt(0).toLocaleLowerCase(locale);
    for (const kind of kinds) {
      const bell = noticeLine({ kind }, locale);
      const push = noticePushLine({ kind }, "GAME_MATCH_TURN", locale);
      expect(push.slice(1)).toBe(bell.slice(1));
      expect(push.charAt(0)).toBe(capitalised ? bell.charAt(0).toLocaleUpperCase(locale) : bell.charAt(0));
      expect(push).not.toBe(ordinary);
    }
  });
});

describe("noticePushLine for a move or a finished game (game_turn / game_over)", () => {
  const notices: Notice[] = [
    ...NOTICE_GAMES.map((game): Notice => ({ kind: "game_turn", game })),
    ...NOTICE_GAMES.flatMap((game) => GAME_OVER_OUTCOMES.map((outcome): Notice => ({ kind: "game_over", game, outcome }))),
    { kind: "game_player_left_your_turn" },
  ];

  it("reads per game in English, lowercase like the ordinary turn push", () => {
    expect(noticePushLine({ kind: "game_turn", game: "chess" }, "GAME_MATCH_TURN", "en")).toBe("made a move in your game of Chess");
    expect(noticePushLine({ kind: "game_turn", game: "bowling" }, "GAME_MATCH_TURN", "en")).toBe("bowled their frame in your game of Bowling");
    expect(noticePushLine({ kind: "game_over", game: "pool", outcome: "yours" }, "GAME_MATCH_TURN", "en")).toBe(
      "finished your game of Pool: it's yours",
    );
  });

  it("is capitalised where the ordinary turn push is", () => {
    expect(noticePushLine({ kind: "game_turn", game: "fourInARow" }, "GAME_MATCH_TURN", "de")).toBe(
      "Hat in eurer Partie Vier in einer Reihe eine Scheibe fallen lassen",
    );
    expect(noticePushLine({ kind: "game_over", game: "chess", outcome: "draw" }, "GAME_MATCH_TURN", "fr")).toBe(
      "A terminé votre partie d'échecs sur un match nul",
    );
    expect(noticePushLine({ kind: "game_turn", game: "ticTacToe" }, "GAME_MATCH_TURN", "sw")).toBe(
      "Ameweka alama katika mchezo wenu wa Tiki-Taki-Tou",
    );
  });

  it("words a resignation per game, capitalised where the ordinary turn push is", () => {
    const resigned = (game: (typeof NOTICE_GAMES)[number], locale: Parameters<typeof noticePushLine>[2]) =>
      noticePushLine({ kind: "game_over", game, outcome: "resigned" }, "GAME_MATCH_TURN", locale);
    expect(resigned("chess", "en")).toBe("resigned your game of Chess: it's yours");
    expect(resigned("chess", "de")).toBe("Hat eure Partie Schach aufgegeben: Du hast gewonnen");
    expect(resigned("chess", "fr")).toBe("A abandonné votre partie d'échecs : vous l'emportez");
    expect(resigned("chess", "es")).toBe("Se rindió en tu partida de ajedrez: es tuya");
    expect(resigned("chess", "pt")).toBe("Desistiu, e você venceu sua partida de xadrez");
    expect(resigned("chess", "it")).toBe("Ha abbandonato la vostra partita a scacchi: è tua");
    expect(resigned("chess", "sw")).toBe("Amejitoa kwenye mchezo wenu wa Sataranji: mchezo huu ni wako");
    expect(resigned("chess", "ar")).toBe("انسحب من لعبة الشطرنج بينكما: هذه اللعبة لك");
    expect(resigned("chess", "hi")).toBe("ने आपके साथ शतरंज का गेम बीच में छोड़ दिया: जीत आपकी हुई");
  });

  it.each(SUPPORTED_LOCALES)("is the bell sentence cased like the ordinary turn push in %s, never the generic line", (locale) => {
    const ordinary = activityLine("GAME_MATCH_TURN", locale);
    const capitalised = ordinary.charAt(0) !== ordinary.charAt(0).toLocaleLowerCase(locale);
    for (const notice of notices) {
      const bell = noticeLine(notice, locale);
      const push = noticePushLine(notice, "GAME_MATCH_TURN", locale);
      expect(push.slice(1)).toBe(bell.slice(1));
      if (notice.kind !== "game_player_left_your_turn") {
        expect(push.charAt(0)).toBe(capitalised ? bell.charAt(0).toLocaleUpperCase(locale) : bell.charAt(0));
      }
      expect(push).not.toBe(ordinary);
      expect(push).not.toMatch(/[{}]/);
    }
  });

  it.each(SUPPORTED_LOCALES)("titles only a notice that names nobody, with the game's name in %s", (locale) => {
    expect(noticePushTitle({ kind: "game_player_left_your_turn" }, locale)).toBe(DICTIONARIES[locale].games.names.wordTiles);
    expect(noticePushTitle({ kind: "game_left_your_turn" }, locale)).toBeNull();
    expect(noticePushTitle({ kind: "game_turn", game: "chess" }, locale)).toBeNull();
  });
});
