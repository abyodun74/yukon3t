import { beforeEach, describe, expect, it, vi } from "vitest";

// startCoinCheckout (src/app/actions/coin-store.ts): the gate, the native-app refusal, who may buy, the limiter and the
// limits, and that the Checkout is built from the SERVER's pack (nothing from the browser but a pack id). No database,
// no Stripe.

class AuthError extends Error {}
let currentUser: Record<string, unknown> | "auth_error";
let userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36";
let giftsOpen = false;

const checkRateLimit = vi.fn(async () => true);
const reserveCoinPurchase = vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => ({ outcome: "reserved", purchaseId: "cp1" }));
const createCoinCheckoutSession = vi.fn<(...a: unknown[]) => Promise<{ url: string | null; sessionId: string }>>(async () => ({ url: "https://checkout.example/pay", sessionId: "cs_1" }));
const updateMany = vi.fn(async () => ({ count: 1 }));
const captureError = vi.fn(async () => {});
let paymentsConfigured = true;

vi.mock("next/headers", () => ({ headers: async () => ({ get: (k: string) => (k === "user-agent" ? userAgent : null) }) }));
vi.mock("@/lib/auth-guards", () => ({
  AuthError,
  requireUser: async () => {
    if (currentUser === "auth_error") throw new AuthError("no");
    return currentUser;
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: { coinPurchase: { updateMany: (...a: unknown[]) => (updateMany as (...a: unknown[]) => unknown)(...a) } } }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: (...a: unknown[]) => (checkRateLimit as (...a: unknown[]) => unknown)(...a) }));
vi.mock("@/lib/coin-checkout", () => ({ reserveCoinPurchase: (...a: unknown[]) => reserveCoinPurchase(...a) }));
vi.mock("@/lib/error-tracking", () => ({ captureError: (...a: unknown[]) => (captureError as (...a: unknown[]) => unknown)(...a) }));
vi.mock("@/lib/stripe", () => ({
  isPaymentsConfigured: () => paymentsConfigured,
  isStripeTaxEnabled: () => false,
  createCoinCheckoutSession: (...a: unknown[]) => createCoinCheckoutSession(...a),
}));
vi.mock("@/lib/gifts", async (original) => ({
  ...(await original<typeof import("@/lib/gifts")>()),
  giftsEnabledFor: (u: { isAdmin: boolean; isGuestPreview?: boolean } | null) => Boolean(u && !u.isGuestPreview && (giftsOpen || u.isAdmin)),
}));

const { startCoinCheckout } = await import("./coin-store");

const DAY = 24 * 60 * 60 * 1000;
function user(over: Record<string, unknown> = {}) {
  return {
    id: "u1",
    email: "buyer@example.test",
    isAdmin: false,
    isGuestPreview: false,
    isAppReviewDemo: false,
    status: "ACTIVE",
    emailVerified: new Date("2026-01-01"),
    birthDate: new Date("1990-01-01"),
    createdAt: new Date(Date.now() - 30 * DAY),
    coinStoreBlocked: false,
    ...over,
  };
}

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv("COIN_STORE", "all");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://yukon3t.example");
  for (const m of [checkRateLimit, reserveCoinPurchase, createCoinCheckoutSession, updateMany, captureError]) m.mockClear();
  currentUser = user();
  giftsOpen = true;
  paymentsConfigured = true;
  userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36";
  reserveCoinPurchase.mockResolvedValue({ outcome: "reserved", purchaseId: "cp1" });
  createCoinCheckoutSession.mockResolvedValue({ url: "https://checkout.example/pay", sessionId: "cs_1" });
});

describe("startCoinCheckout", () => {
  it("builds the Checkout from the server's pack and answers its URL", async () => {
    expect(await startCoinCheckout("pack_1100")).toEqual({ url: "https://checkout.example/pay" });
    expect(reserveCoinPurchase).toHaveBeenCalledWith("u1", expect.objectContaining({ id: "pack_1100", coins: 1100, webPriceMinor: 999 }), expect.any(Date));
    expect(createCoinCheckoutSession).toHaveBeenCalledWith(
      expect.objectContaining({ purchaseId: "cp1", userId: "u1", customerEmail: "buyer@example.test", pack: expect.objectContaining({ coins: 1100, webPriceMinor: 999 }), taxEnabled: false }),
    );
    expect(updateMany).toHaveBeenCalledWith({ where: { id: "cp1", status: "PENDING" }, data: { stripeSessionId: "cs_1" } });
  });

  it("takes only a pack id: any other shape, price or coin count from the browser is invalid", async () => {
    for (const bad of [undefined, null, "", "pack_9", { id: "pack_500", price: 1 }, ["pack_500"], 500, "pack_500; DROP", { packId: "pack_500", amountMinor: 1 }]) {
      expect(await startCoinCheckout(bad), JSON.stringify(bad)).toEqual({ error: "invalid" });
    }
    expect(reserveCoinPurchase).not.toHaveBeenCalled();
    expect(createCoinCheckoutSession).not.toHaveBeenCalled();
  });

  it("is `unavailable` with the switch off, for everyone including admins, and creates nothing", async () => {
    vi.stubEnv("COIN_STORE", "");
    currentUser = user({ isAdmin: true });
    expect(await startCoinCheckout("pack_500")).toEqual({ error: "unavailable" });
    vi.stubEnv("COIN_STORE", "bogus");
    expect(await startCoinCheckout("pack_500")).toEqual({ error: "unavailable" });
    expect(reserveCoinPurchase).not.toHaveBeenCalled();
    expect(checkRateLimit).not.toHaveBeenCalled();
  });

  it("`admin` lets admins buy and refuses members", async () => {
    vi.stubEnv("COIN_STORE", "admin");
    currentUser = user({ isAdmin: true });
    expect(await startCoinCheckout("pack_500")).toHaveProperty("url");
    currentUser = user();
    expect(await startCoinCheckout("pack_500")).toEqual({ error: "unavailable" });
  });

  it("`all` behaves as `admin` while gifts are still admin-only", async () => {
    giftsOpen = false;
    currentUser = user();
    expect(await startCoinCheckout("pack_500")).toEqual({ error: "unavailable" });
    currentUser = user({ isAdmin: true });
    expect(await startCoinCheckout("pack_500")).toHaveProperty("url");
  });

  it("refuses requests that look like the iOS or Android app, before anything else", async () => {
    for (const ua of [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
      "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0 Mobile Safari/537.36",
    ]) {
      userAgent = ua;
      expect(await startCoinCheckout("pack_500")).toEqual({ error: "unavailable" });
    }
    expect(reserveCoinPurchase).not.toHaveBeenCalled();
    expect(createCoinCheckoutSession).not.toHaveBeenCalled();
  });

  it("refuses a signed-out visitor and the guest identity as `unavailable`", async () => {
    currentUser = "auth_error";
    expect(await startCoinCheckout("pack_500")).toEqual({ error: "unavailable" });
    currentUser = user({ isGuestPreview: true });
    expect(await startCoinCheckout("pack_500")).toEqual({ error: "unavailable" });
  });

  it("refuses under-18s, accounts without a birth date, new accounts, unverified, suspended, demo and locked accounts", async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ birthDate: new Date("2012-01-01") }, "adult_only"],
      [{ birthDate: null }, "adult_only"],
      [{ createdAt: new Date(Date.now() - 2 * DAY) }, "account_too_new"],
      [{ emailVerified: null }, "unverified"],
      [{ status: "SUSPENDED" }, "suspended"],
      [{ isAppReviewDemo: true }, "demo"],
      [{ coinStoreBlocked: true }, "blocked"],
    ];
    for (const [over, code] of cases) {
      currentUser = user(over);
      expect(await startCoinCheckout("pack_500"), code).toEqual({ error: code });
    }
    expect(reserveCoinPurchase).not.toHaveBeenCalled();
  });

  it("needs Stripe to be configured", async () => {
    paymentsConfigured = false;
    expect(await startCoinCheckout("pack_500")).toEqual({ error: "not_configured" });
    expect(reserveCoinPurchase).not.toHaveBeenCalled();
  });

  it("applies the per-account checkout limiter, keyed by the account", async () => {
    checkRateLimit.mockResolvedValueOnce(false);
    expect(await startCoinCheckout("pack_500")).toEqual({ error: "rate_limited" });
    expect(checkRateLimit).toHaveBeenCalledWith("coinCheckout", "u1");
    expect(reserveCoinPurchase).not.toHaveBeenCalled();
  });

  it("passes on the database limits (pending, daily cap, balance cap) as plain codes", async () => {
    for (const outcome of ["too_many_pending", "daily_cap", "balance_cap"]) {
      reserveCoinPurchase.mockResolvedValueOnce({ outcome });
      expect(await startCoinCheckout("pack_14000"), outcome).toEqual({ error: outcome });
    }
    expect(createCoinCheckoutSession).not.toHaveBeenCalled();
  });

  it("closes the PENDING row and reports when Stripe fails, so it doesn't count toward the pending cap", async () => {
    createCoinCheckoutSession.mockRejectedValueOnce(new Error("stripe down"));
    expect(await startCoinCheckout("pack_500")).toEqual({ error: "failed" });
    expect(updateMany).toHaveBeenCalledWith({ where: { id: "cp1", status: "PENDING", stripeSessionId: null }, data: { status: "FAILED" } });
    expect(captureError).toHaveBeenCalledTimes(1);
  });
});
