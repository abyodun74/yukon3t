import { describe, expect, it } from "vitest";
import {
  DEFAULT_ONBOARDED_LANDING,
  NEW_ACCOUNT_LANDING,
  NEW_ACCOUNT_MUSE_LANDING_FROM,
  isNewAccountForMuseLanding,
  onboardingErrorPath,
  postOnboardingDestination,
  safeOnboardingNext,
} from "@/lib/post-onboarding-landing";

const CUT = NEW_ACCOUNT_MUSE_LANDING_FROM.getTime();
const VERIFIED = { emailVerified: new Date(CUT), phoneVerifiedAt: null };

describe("isNewAccountForMuseLanding", () => {
  it("starts at the owner-set release moment", () => {
    expect(NEW_ACCOUNT_MUSE_LANDING_FROM.toISOString()).toBe("2026-12-05T00:00:00.000Z");
    // 1ms either side of the release moment, as absolute instants.
    expect(isNewAccountForMuseLanding({ createdAt: new Date("2026-12-04T23:59:59.999Z"), onboardedAt: null })).toBe(false);
    expect(isNewAccountForMuseLanding({ createdAt: new Date("2026-12-05T00:00:00.000Z"), onboardedAt: null })).toBe(true);
    expect(isNewAccountForMuseLanding({ createdAt: new Date("2026-12-05T00:00:00.001Z"), onboardedAt: null })).toBe(true);
  });

  it("is true exactly from the cut-over on", () => {
    expect(isNewAccountForMuseLanding({ createdAt: new Date(CUT), onboardedAt: null })).toBe(true);
    expect(isNewAccountForMuseLanding({ createdAt: new Date(CUT + 1), onboardedAt: null })).toBe(true);
    expect(isNewAccountForMuseLanding({ createdAt: new Date(CUT - 1), onboardedAt: null })).toBe(false);
  });

  it("is false for an account that was onboarded before, however new", () => {
    expect(isNewAccountForMuseLanding({ createdAt: new Date(CUT + 1000), onboardedAt: new Date(CUT + 2000) })).toBe(
      false,
    );
  });

  it("treats a missing onboardedAt as never onboarded", () => {
    expect(isNewAccountForMuseLanding({ createdAt: new Date(CUT + 1000) })).toBe(true);
  });

  it("falls back to 'not new' without a usable creation date", () => {
    expect(isNewAccountForMuseLanding({ onboardedAt: null })).toBe(false);
    expect(isNewAccountForMuseLanding({ createdAt: null, onboardedAt: null })).toBe(false);
    expect(isNewAccountForMuseLanding({ createdAt: new Date("nope"), onboardedAt: null })).toBe(false);
  });
});

describe("safeOnboardingNext", () => {
  it("keeps a same-origin in-app path with its query", () => {
    expect(safeOnboardingNext("/messages/abc")).toBe("/messages/abc");
    expect(safeOnboardingNext("/circles/my-circle?tab=events")).toBe("/circles/my-circle?tab=events");
  });

  it("refuses open-redirect attempts", () => {
    for (const raw of [
      "https://evil.example/x",
      "//evil.example/x",
      "/\\evil.example",
      "\\\\evil.example",
      "javascript:alert(1)",
      "data:text/html,hi",
      "evil.example",
      "/x\nLocation: https://evil.example",
      "",
      null,
      undefined,
      42,
      ["/home"],
      `/${"a".repeat(600)}`,
    ]) {
      expect(safeOnboardingNext(raw)).toBeNull();
    }
  });

  it("refuses the sign-in / onboarding flow and document-load paths", () => {
    for (const raw of [
      "/",
      "/home",
      "/onboarding",
      "/onboarding?next=/muse",
      "/sign-in",
      "/sign-in/verify-device",
      "/sign-up/verify-phone",
      "/verify-email?verified=1",
      "/forgot-password",
      "/reset-password",
      "/try",
      "/api/auth/callback/resend",
    ]) {
      expect(safeOnboardingNext(raw)).toBeNull();
    }
  });

  it("doesn't confuse a prefix with a different page", () => {
    expect(safeOnboardingNext("/sign-inx")).toBe("/sign-inx");
    expect(safeOnboardingNext("/apiary")).toBe("/apiary");
  });
});

describe("postOnboardingDestination", () => {
  const newUser = { createdAt: new Date(CUT + 60_000), onboardedAt: null, ...VERIFIED };
  const oldUser = { createdAt: new Date(CUT - 60_000), onboardedAt: null, ...VERIFIED };

  it("sends a new verified account to Muse", () => {
    expect(postOnboardingDestination(newUser)).toBe(NEW_ACCOUNT_LANDING);
    expect(NEW_ACCOUNT_LANDING).toBe("/muse?onboarded=1");
  });

  it("counts a phone-verified account as verified", () => {
    expect(postOnboardingDestination({ ...newUser, emailVerified: null, phoneVerifiedAt: new Date(CUT) })).toBe("/muse?onboarded=1");
  });

  it("keeps the old landing for an account created before the cut-over", () => {
    expect(postOnboardingDestination(oldUser)).toBe(DEFAULT_ONBOARDED_LANDING);
    expect(DEFAULT_ONBOARDED_LANDING).toBe("/home?onboarded=1");
  });

  it("keeps the old landing for a re-onboarding (onboardedAt already set)", () => {
    expect(postOnboardingDestination({ ...newUser, onboardedAt: new Date(CUT + 120_000) })).toBe(
      DEFAULT_ONBOARDED_LANDING,
    );
  });

  it("sends a new but unverified account Home (Muse refuses unverified viewers)", () => {
    expect(postOnboardingDestination({ ...newUser, emailVerified: null, phoneVerifiedAt: null })).toBe(
      DEFAULT_ONBOARDED_LANDING,
    );
  });

  it("lets a safe explicit destination win, for new and old accounts", () => {
    expect(postOnboardingDestination(newUser, "/messages/abc")).toBe("/messages/abc");
    expect(postOnboardingDestination(oldUser, "/circles/x")).toBe("/circles/x");
  });

  it("ignores an unsafe or flow destination and falls back to the rule", () => {
    expect(postOnboardingDestination(newUser, "https://evil.example")).toBe("/muse?onboarded=1");
    expect(postOnboardingDestination(newUser, "//evil.example")).toBe("/muse?onboarded=1");
    expect(postOnboardingDestination(newUser, "/onboarding")).toBe("/muse?onboarded=1");
    // Home is the default landing, never a return path: a new account still gets Muse.
    expect(postOnboardingDestination(newUser, "/home")).toBe("/muse?onboarded=1");
    expect(postOnboardingDestination(oldUser, "/sign-in")).toBe(DEFAULT_ONBOARDED_LANDING);
  });

  it("always answers a relative same-origin path", () => {
    for (const next of [undefined, "/x", "https://evil.example", "//evil.example", "/\\evil"]) {
      for (const user of [newUser, oldUser]) {
        const target = postOnboardingDestination(user, next);
        expect(target.startsWith("/")).toBe(true);
        expect(target.startsWith("//")).toBe(false);
      }
    }
  });
});

describe("onboardingErrorPath", () => {
  it("keeps a safe next across the retry, drops an unsafe one", () => {
    expect(onboardingErrorPath("invalid")).toBe("/onboarding?error=invalid");
    expect(onboardingErrorPath("moderation", "/messages/a?b=1")).toBe(
      "/onboarding?error=moderation&next=%2Fmessages%2Fa%3Fb%3D1",
    );
    expect(onboardingErrorPath("underage", "https://evil.example")).toBe("/onboarding?error=underage");
  });
});
