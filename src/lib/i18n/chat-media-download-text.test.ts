import { describe, expect, it } from "vitest";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";
import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";

// The chat photo/video Download control (chat-media-download-button.tsx) is worded in every language.
const KEYS = ["label", "photo", "video", "saving", "saved", "started", "shared", "shareFailed", "denied", "failed", "rateLimited", "notSaveable", "unavailable"] as const;

describe("messages.thread.bubble.download", () => {
  it("covers all nine languages", () => {
    expect(SUPPORTED_LOCALES).toHaveLength(9);
  });

  for (const locale of SUPPORTED_LOCALES) {
    it(`${locale}: every string is present and non-empty`, () => {
      const download = DICTIONARIES[locale].messages.thread.bubble.download;
      for (const key of KEYS) {
        expect(typeof download[key], `${locale}.${key}`).toBe("string");
        expect(download[key].trim().length, `${locale}.${key}`).toBeGreaterThan(0);
      }
    });
    if (locale !== "en") {
      it(`${locale}: is translated, not English`, () => {
        const download = DICTIONARIES[locale].messages.thread.bubble.download;
        const en = DICTIONARIES.en.messages.thread.bubble.download;
        expect(download.photo).not.toBe(en.photo);
        expect(download.saved).not.toBe(en.saved);
        expect(download.denied).not.toBe(en.denied);
      });
    }
  }
});
