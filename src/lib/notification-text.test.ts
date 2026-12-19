import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { actorDisplayName } from "@/lib/notification-text";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";
import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";
import { decodeNotice, noticeText } from "@/lib/notification-notice";

describe("actorDisplayName", () => {
  it("is the actor's name when they have one", () => {
    expect(actorDisplayName("Bola", "Unknown")).toBe("Bola");
  });

  it.each(SUPPORTED_LOCALES)("is the reader's word for an unknown name when the actor has none (%s)", (locale) => {
    const unknown = DICTIONARIES[locale].ui.unknownName;
    expect(unknown.length).toBeGreaterThan(0);
    expect(actorDisplayName(null, unknown)).toBe(unknown);
    expect(actorDisplayName(undefined, unknown)).toBe(unknown);
  });

  it("puts a name in front of a notice row's sentence even for a nameless actor", () => {
    const t = DICTIONARIES.en.pages.notifications.notices;
    const notice = decodeNotice("game_accepted_you_first")!;
    const line = `${actorDisplayName(null, DICTIONARIES.en.ui.unknownName)} ${noticeText(notice, t, ", ")}`;
    expect(line).toBe("Unknown accepted your game invite: you go first");
  });
});

describe("the bell row", () => {
  const row = readFileSync(path.join(process.cwd(), "src/components/notification-row.tsx"), "utf8");

  it("names the actor through actorDisplayName in both the notice/message branch and the template branch", () => {
    expect(row.match(/\{actorDisplayName\(notification\.actor\.name, ui\.unknownName\)\}/g)).toHaveLength(2);
    // The bare name as a text child (the avatar's `name=` prop is not text shown in the row).
    expect(row).not.toMatch(/>\s*\{notification\.actor\.name\}\s*</);
    expect(row).not.toMatch(/notification\.actor\.name \?\?/);
  });
});
