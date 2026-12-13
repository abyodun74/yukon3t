import { describe, expect, it } from "vitest";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";
import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";
import { UPLOAD_ERROR_CODES } from "@/lib/upload-errors";

// The posting outbox's wording (tray, offline hints, calm offline screen) exists in every language.

const STRINGS = [
  "label", "waitingOffline", "backgroundSending", "waiting", "retryingSoon", "uploading", "sending", "failedTitle", "retry", "discard",
  "retryLabel", "discardLabel", "memoryOnly", "memoryOnlyQuota", "dropped", "dismiss", "offlineHint", "limit", "signedOut", "saved", "savedNow",
] as const;
const ERRORS = ["network", "stale_deployment", "timeout", "server_error", "unauthorized", "forbidden", "rate_limited", ...UPLOAD_ERROR_CODES, "too_large", "moderation", "invalid", "frameFailed", "device_check", "other"];

describe("posting outbox text", () => {
  for (const locale of SUPPORTED_LOCALES) {
    const d = DICTIONARIES[locale];
    const o = d.storyUpload.outbox;
    it(`${locale}: every string, kind and error is present`, () => {
      for (const key of STRINGS) expect(typeof o[key], `${locale} ${key}`).toBe("string");
      for (const key of STRINGS) expect((o[key] as string).trim().length, `${locale} ${key}`).toBeGreaterThan(0);
      for (const kind of ["story", "muse", "post", "collab"] as const) expect(o.kinds[kind].length, `${locale} ${kind}`).toBeGreaterThan(0);
      for (const code of ERRORS) expect(typeof (o.errors as Record<string, string>)[code], `${locale} error ${code}`).toBe("string");
    });
    it(`${locale}: the button labels keep their {kind} placeholder`, () => {
      expect(o.retryLabel).toContain("{kind}");
      expect(o.discardLabel).toContain("{kind}");
    });
    it(`${locale}: the offline screen has a title and a body`, () => {
      expect(d.shell.error.offlineTitle.length).toBeGreaterThan(3);
      expect(d.shell.error.offlineBody.length).toBeGreaterThan(10);
    });
  }
});
