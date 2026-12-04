import { beforeEach, describe, expect, it, vi } from "vitest";

// The return path (src/lib/return-path.ts) through the password sign-up / sign-in actions: each hop keeps it (the
// signed cookie, faked here as one slot) and the finished sign-in takes it once; without one it is Home as before,
// the App Review demo account included.
const evaluateDevice = vi.fn();
const store = { path: null as string | null };
vi.mock("@/lib/return-path-server", async () => {
  const { safeReturnPath } = await import("@/lib/return-path");
  return {
    rememberReturnPath: async (raw: unknown) => {
      const safe = safeReturnPath(raw);
      if (safe) store.path = safe;
    },
    takeReturnPath: async () => {
      const path = store.path;
      store.path = null;
      return path;
    },
  };
});
vi.mock("@/lib/login-lockout-server", () => ({
  clearAllLoginFailures: vi.fn(),
  clearLoginFailures: vi.fn(),
  isLoginLocked: async () => false,
  recordLoginFailure: vi.fn(),
}));
vi.mock("@/lib/app-review-demo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/app-review-demo")>()),
  matchesAppReviewDemoPassword: () => true,
  appReviewDemoPassword: () => "a-long-demo-password-1234",
}));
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
vi.mock("@/lib/passwords", () => ({ hashPassword: async () => "hash", verifyPassword: async () => true }));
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
vi.mock("@/lib/device-id", () => ({ getDeviceId: async () => "device-1", getDeviceLabel: async () => "Phone" }));
vi.mock("@/lib/device-trust", () => ({
  evaluateDevice: (...a: unknown[]) => evaluateDevice(...a),
  trustDevice: vi.fn(),
  touchKnownDevice: vi.fn(),
}));
vi.mock("@/lib/device-challenge", () => ({
  createDeviceChallenge: async () => ({ id: "ch1" }),
  verifyDeviceChallenge: async () => ({ ok: true }),
  issuePendingDeviceChallengeCookie: vi.fn(),
  readPendingDeviceChallengeCookie: async () => ({ sub: "u1", deviceId: "device-1", challengeId: "ch1" }),
  clearPendingDeviceChallengeCookie: vi.fn(),
}));
vi.mock("@/lib/account-media", () => ({ collectAccountMedia: vi.fn(), deleteAccountMedia: vi.fn() }));
vi.mock("@/lib/moderation", () => ({ moderateText: async () => ({ allowed: true }) }));
vi.mock("@/lib/embeddings", () => ({ updateUserEmbedding: vi.fn() }));
vi.mock("@/lib/trust", () => ({ recomputeTrustScore: vi.fn() }));
vi.mock("@/lib/hidden-chats", () => ({ getHiddenState: vi.fn(), isHiddenUnlocked: vi.fn() }));
vi.mock("@/lib/avatar-storage", () => ({ absoluteAvatarUrl: vi.fn() }));

import { confirmLoginDeviceChallenge, loginWithPassword, signUpWithPassword } from "./password-auth";

const ACCOUNT = {
  id: "u1",
  email: "a@example.com",
  username: "ada",
  passwordHash: "hash",
  passwordResetRequiredAt: null,
  status: "ACTIVE",
  isGuestPreview: false,
  isAppReviewDemo: false,
  emailVerified: new Date("2026-12-01T00:00:00Z"),
  phoneVerifiedAt: null,
  pendingVerificationMethod: null,
  failedLoginAttempts: 0,
  lockedUntil: null,
  locale: "en",
};

function loginForm(next?: string) {
  const data = new FormData();
  data.set("identifier", "ada");
  data.set("password", "longenough1");
  if (next !== undefined) data.set("next", next);
  return data;
}

async function login(account: Record<string, unknown>, next?: string) {
  userFindFirst.mockResolvedValue({ ...ACCOUNT, ...account });
  return loginWithPassword(loginForm(next)).catch((err: Error) => err.message);
}

describe("password sign-in and the return path", () => {
  beforeEach(() => {
    store.path = null;
    userFindFirst.mockReset();
    userFindUnique.mockReset();
    evaluateDevice.mockReset();
    evaluateDevice.mockResolvedValue({ status: "known" });
  });

  it("goes back to the page the visitor came from, and uses it once", async () => {
    expect(await login({}, "/messages/abc")).toBe("REDIRECT /messages/abc");
    expect(store.path).toBeNull();
    expect(await login({})).toBe("REDIRECT /home");
  });

  it("lands on Home without one, and ignores an unsafe one", async () => {
    expect(await login({})).toBe("REDIRECT /home");
    expect(await login({}, "https://evil.example")).toBe("REDIRECT /home");
    expect(await login({}, "//evil.example")).toBe("REDIRECT /home");
    expect(await login({}, "/onboarding")).toBe("REDIRECT /home");
  });

  it("keeps it across the verify screens: a later sign-in without the field still returns there", async () => {
    expect(await login({ emailVerified: null, pendingVerificationMethod: "EMAIL" }, "/post/p1")).toBe(
      "REDIRECT /verify-email",
    );
    expect(store.path).toBe("/post/p1");
    expect(await login({})).toBe("REDIRECT /post/p1");
  });

  it("keeps it across the new-device check, which then returns there", async () => {
    evaluateDevice.mockResolvedValue({ status: "unrecognized" });
    expect(await login({}, "/circles/c1")).toBe("REDIRECT /sign-in/verify-device");
    expect(store.path).toBe("/circles/c1");
    userFindUnique.mockResolvedValue(ACCOUNT);
    const code = new FormData();
    code.set("code", "123456");
    expect(await confirmLoginDeviceChallenge(code).catch((err: Error) => err.message)).toBe("REDIRECT /circles/c1");
    expect(store.path).toBeNull();
  });

  it("leaves the App Review demo account's sign-in as it was (Home, no device check)", async () => {
    evaluateDevice.mockResolvedValue({ status: "unrecognized" });
    expect(await login({ isAppReviewDemo: true })).toBe("REDIRECT /home");
    expect(evaluateDevice).not.toHaveBeenCalled();
  });
});

describe("password sign-up and the return path", () => {
  beforeEach(() => {
    store.path = null;
    for (const fn of [userCreate, userFindUnique, userFindFirst]) fn.mockReset();
    userFindUnique.mockResolvedValue(null);
    userFindFirst.mockResolvedValue(null);
    userCreate.mockResolvedValue({ id: "new" });
  });

  function signUpForm(next?: string) {
    const data = new FormData();
    data.set("username", "new_member");
    data.set("email", "new@example.com");
    data.set("password", "longenough1");
    data.set("birthDate", `${new Date().getFullYear() - 30}-01-01`);
    data.set("verificationMethod", "EMAIL");
    if (next !== undefined) data.set("next", next);
    return data;
  }

  it("remembers the page for after verification and sign-in", async () => {
    const result = await signUpWithPassword({ fieldErrors: {}, formError: null }, signUpForm("/u/someone")).catch(
      (err: Error) => err.message,
    );
    expect(result).toBe("REDIRECT /verify-email");
    expect(store.path).toBe("/u/someone");
  });

  it("remembers nothing unsafe", async () => {
    await signUpWithPassword({ fieldErrors: {}, formError: null }, signUpForm("//evil.example")).catch(() => null);
    expect(store.path).toBeNull();
  });
});
