import { describe, expect, it } from "vitest";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";
import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";
import { UPLOAD_ERROR_CODES } from "@/lib/upload-errors";
import { postingErrors, postingRetrying, postingWaiting } from "@/lib/i18n/en/common";

// The posting-failure wording exists in every language and every composer reaches it (a missing sentence would fall to
// the generic "other" text, or show nothing).

const CODES = ["network", "stale_deployment", "timeout", "server_error", "unauthorized", "forbidden", "rate_limited", ...UPLOAD_ERROR_CODES];

describe("posting failure text", () => {
  it("english carries every code the classifier and the upload client can produce", () => {
    for (const code of CODES) expect(Object.keys(postingErrors), code).toContain(code);
  });

  it("only the real connection failure says the server could not be reached", () => {
    for (const code of CODES) {
      if (code === "network") continue;
      expect(postingErrors[code as keyof typeof postingErrors], code).not.toMatch(/reach the server/i);
    }
  });

  for (const locale of SUPPORTED_LOCALES) {
    const d = DICTIONARIES[locale];
    it(`${locale}: every composer has every code, plus the quiet retry lines`, () => {
      const maps: Record<string, Record<string, string>> = {
        "shell.shareTarget.uploadErrors": d.shell.shareTarget.uploadErrors,
        "shell.shareTarget.postErrors": d.shell.shareTarget.postErrors,
        "feed.stories.upload.errors": d.feed.stories.upload.errors,
        "collab.form.errors": d.collab.form.errors,
        "muse.composer.errors": d.muse.composer.errors,
        "postUpload.errors": d.postUpload.errors,
      };
      for (const [name, map] of Object.entries(maps)) {
        for (const code of CODES) expect(typeof map[code], `${locale} ${name} ${code}`).toBe("string");
      }
      expect(d.shell.shareTarget.retrying.length).toBeGreaterThan(5);
      expect(d.shell.shareTarget.waiting.length).toBeGreaterThan(5);
      expect(d.storyUpload.retrying.length).toBeGreaterThan(5);
      expect(d.muse.composer.waiting.length).toBeGreaterThan(5);
      expect(d.collab.form.retrying.length).toBeGreaterThan(5);
    });
  }

  it("the quiet lines are not empty", () => {
    expect(postingRetrying.length).toBeGreaterThan(5);
    expect(postingWaiting.length).toBeGreaterThan(5);
  });
});
