import { beforeEach, describe, expect, it, vi } from "vitest";

// Where completeOnboarding lands an account (postOnboardingDestination, src/lib/post-onboarding-landing.ts): a NEW
// account (created on or after NEW_ACCOUNT_MUSE_LANDING_FROM, never onboarded) on Muse, everyone else on Home as
// before, a safe `next` first, and an already-complete profile on Discover with nothing written.
const userCreate = vi.fn();
const userUpdate = vi.fn();
const userUpdateMany = vi.fn();
const userFindUnique = vi.fn();
const userFindFirst = vi.fn();
const requireUser = vi.fn();
const redirect = vi.fn((url: string) => {
  throw new Error(`REDIRECT ${url}`);
});

vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      create: (...a: unknown[]) => userCreate(...a),
      update: (...a: unknown[]) => userUpdate(...a),
      updateMany: (...a: unknown[]) => userUpdateMany(...a),
      findUnique: (...a: unknown[]) => userFindUnique(...a),
      findFirst: (...a: unknown[]) => userFindFirst(...a),
    },
    $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
  },
}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => redirect(url) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ signOut: vi.fn() }));
vi.mock("@/lib/auth-guards", () => ({
  requireUser: () => requireUser(),
  requireAdmin: vi.fn(),
  getPasswordHash: vi.fn(),
  isPasswordResetRequired: vi.fn(),
}));
vi.mock("@/lib/bot-gate", () => ({ passesBotGate: async () => ({ ok: true }) }));
vi.mock("@/lib/bot-protection", () => ({ isBotSubmission: () => false }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => true }));
vi.mock("@/lib/client-ip", () => ({ getClientIp: async () => "203.0.113.1" }));
vi.mock("@/lib/passwords", () => ({ hashPassword: async () => "hash", verifyPassword: vi.fn() }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: async () => ({ ok: true }) }));
vi.mock("@/lib/i18n/server", () => ({ getLocale: async () => "en" }));
vi.mock("@/lib/pending-verification", () => ({
  issuePendingVerificationCookie: vi.fn(),
  readPendingVerification: vi.fn(),
  clearPendingVerificationCookie: vi.fn(),
}));
vi.mock("@/lib/session-token", () => ({ issueSessionCookie: vi.fn() }));
vi.mock("@/lib/user-locale", () => ({ rememberLocale: vi.fn() }));
vi.mock("@/lib/device-id", () => ({ getDeviceId: vi.fn(), getDeviceLabel: vi.fn() }));
vi.mock("@/lib/device-trust", () => ({ evaluateDevice: vi.fn(), trustDevice: vi.fn(), touchKnownDevice: vi.fn() }));
vi.mock("@/lib/device-challenge", () => ({
  createDeviceChallenge: vi.fn(),
  verifyDeviceChallenge: vi.fn(),
  issuePendingDeviceChallengeCookie: vi.fn(),
  readPendingDeviceChallengeCookie: vi.fn(),
  clearPendingDeviceChallengeCookie: vi.fn(),
}));
vi.mock("@/lib/account-media", () => ({ collectAccountMedia: vi.fn(), deleteAccountMedia: vi.fn() }));
vi.mock("@/lib/moderation", () => ({ moderateText: async () => ({ allowed: true }) }));
vi.mock("@/lib/embeddings", () => ({ updateUserEmbedding: vi.fn() }));
vi.mock("@/lib/trust", () => ({ recomputeTrustScore: vi.fn() }));
vi.mock("@/lib/hidden-chats", () => ({ getHiddenState: vi.fn(), isHiddenUnlocked: vi.fn() }));
vi.mock("@/lib/avatar-storage", () => ({ absoluteAvatarUrl: vi.fn() }));

import { completeOnboarding } from "./profile";
import { NEW_ACCOUNT_MUSE_LANDING_FROM } from "@/lib/post-onboarding-landing";

const CUT = NEW_ACCOUNT_MUSE_LANDING_FROM.getTime();
const ADULT = `${new Date().getFullYear() - 30}-01-01`;

function form(extra: Record<string, string> = {}) {
  const data = new FormData();
  data.set("name", "New Member");
  data.set("country", "Nigeria");
  data.append("languages", "English");
  data.append("interests", "Music");
  data.append("openToIntents", "FRIENDSHIP");
  data.set("birthDate", ADULT);
  for (const [k, v] of Object.entries(extra)) data.set(k, v);
  return data;
}

function user(over: Record<string, unknown>) {
  return {
    id: "u1",
    name: null,
    username: null,
    country: null,
    interests: [],
    birthDate: null,
    onboardedAt: null,
    birthdayAudience: "BOTH",
    emailVerified: new Date(CUT),
    phoneVerifiedAt: null,
    ...over,
  };
}

async function run(over: Record<string, unknown>, extra: Record<string, string> = {}) {
  requireUser.mockResolvedValue(user(over));
  return completeOnboarding(form(extra)).catch((err: Error) => err.message);
}

describe("completeOnboarding's landing", () => {
  beforeEach(() => {
    userUpdate.mockReset();
    userUpdate.mockResolvedValue({ id: "u1" });
    userUpdateMany.mockReset();
    userUpdateMany.mockResolvedValue({ count: 1 });
    requireUser.mockReset();
  });

  it("lands a new account on Muse", async () => {
    expect(await run({ createdAt: new Date(CUT + 1000) })).toBe("REDIRECT /muse?onboarded=1");
    expect(await run({ createdAt: new Date(CUT) })).toBe("REDIRECT /muse?onboarded=1");
    // The profile was still saved, with onboardedAt stamped.
    expect(userUpdate.mock.calls[0][0].data.onboardedAt).toBeInstanceOf(Date);
  });

  it("keeps an account created before the cut-over on Home, as before", async () => {
    expect(await run({ createdAt: new Date(CUT - 1) })).toBe("REDIRECT /home?onboarded=1");
  });

  it("keeps a re-onboarding (onboarded before) on Home", async () => {
    expect(await run({ createdAt: new Date(CUT + 1000), onboardedAt: new Date(CUT + 2000) })).toBe(
      "REDIRECT /home?onboarded=1",
    );
  });

  it("sends a new but unverified account Home", async () => {
    expect(await run({ createdAt: new Date(CUT + 1000), emailVerified: null })).toBe("REDIRECT /home?onboarded=1");
  });

  it("lets a safe next win and ignores an unsafe one", async () => {
    expect(await run({ createdAt: new Date(CUT + 1000) }, { next: "/messages/abc" })).toBe("REDIRECT /messages/abc");
    expect(await run({ createdAt: new Date(CUT + 1000) }, { next: "https://evil.example" })).toBe("REDIRECT /muse?onboarded=1");
    expect(await run({ createdAt: new Date(CUT + 1000) }, { next: "//evil.example" })).toBe("REDIRECT /muse?onboarded=1");
  });

  it("keeps a safe next on an error retry", async () => {
    requireUser.mockResolvedValue(user({ createdAt: new Date(CUT + 1000) }));
    const bad = form({ next: "/messages/abc" });
    bad.delete("interests");
    expect(await completeOnboarding(bad).catch((e: Error) => e.message)).toBe(
      "REDIRECT /onboarding?error=invalid&next=%2Fmessages%2Fabc",
    );
  });

  it("sends an already-complete profile to Discover and writes nothing, new or old", async () => {
    const complete = { name: "Ada", country: "Nigeria", interests: ["Music"] };
    expect(await run({ ...complete, createdAt: new Date(CUT + 1000) })).toBe("REDIRECT /discover");
    expect(await run({ ...complete, createdAt: new Date(CUT - 1000) })).toBe("REDIRECT /discover");
    expect(userUpdate).not.toHaveBeenCalled();
  });
});
