import { beforeEach, describe, expect, it, vi } from "vitest";

// startCoinCheckout and cancelCoinPurchase (src/app/actions/coin-store.ts): the gate, the native-app refusal, who may buy,
// the limiter and the limits, that the Checkout is built from the SERVER's pack (nothing from the browser but a pack id),
// the duplicate-purchase guard and cancelling an unpaid purchase (the real src/lib/coin-cancel.ts over an in-memory
// purchase table). No database, no Stripe.

class AuthError extends Error {}
let currentUser: Record<string, unknown> | "auth_error";
let userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36";
let giftsOpen = false;

type Row = {
  id: string;
  userId: string | null;
  status: string;
  stripeSessionId: string | null;
  stripePaymentIntentId?: string | null;
  coins: number;
  amountMinor: number;
  createdAt: Date;
};
const rows = new Map<string, Row>();
function matches(row: Row, where: Record<string, unknown>): boolean {
  for (const [k, v] of Object.entries(where)) {
    if (k === "OR") {
      if (!(v as Record<string, unknown>[]).some((w) => matches(row, w))) return false;
      continue;
    }
    if (k === "createdAt") {
      const gte = (v as { gte?: Date }).gte;
      if (gte && row.createdAt < gte) return false;
      continue;
    }
    const value = (row as Record<string, unknown>)[k] ?? null;
    if (v !== null && typeof v === "object" && !(v instanceof Date) && "not" in v) {
      if (value === (v as { not: unknown }).not) return false;
      continue;
    }
    if (value !== v) return false;
  }
  return true;
}
const select = (row: Row, sel?: Record<string, boolean>) =>
  sel ? Object.fromEntries(Object.keys(sel).filter((k) => sel[k]).map((k) => [k, (row as Record<string, unknown>)[k]])) : { ...row };

const checkRateLimit = vi.fn(async () => true);
const reserveCoinPurchase = vi.fn<(...a: unknown[]) => Promise<unknown>>();
const createCoinCheckoutSession = vi.fn<(...a: unknown[]) => Promise<{ url: string | null; sessionId: string }>>(async () => ({ url: "https://checkout.example/pay", sessionId: "cs_1" }));
const expireCoinCheckoutSession = vi.fn<(id: string) => Promise<string>>(async () => "expired");
const updateMany = vi.fn(async (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
  let count = 0;
  for (const row of rows.values()) {
    if (matches(row, args.where)) {
      Object.assign(row, args.data);
      count++;
    }
  }
  return { count };
});
const findUnique = vi.fn(async (args: { where: { id: string }; select?: Record<string, boolean> }) => {
  const row = rows.get(args.where.id);
  return row ? select(row, args.select) : null;
});
const findMany = vi.fn(async (args: { where: Record<string, unknown>; select?: Record<string, boolean> }) =>
  [...rows.values()].filter((r) => matches(r, args.where)).sort((a, b) => +b.createdAt - +a.createdAt).map((r) => select(r, args.select)),
);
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
vi.mock("@/lib/prisma", () => ({
  prisma: {
    coinPurchase: {
      updateMany: (...a: unknown[]) => (updateMany as (...a: unknown[]) => unknown)(...a),
      findUnique: (...a: unknown[]) => (findUnique as (...a: unknown[]) => unknown)(...a),
      findMany: (...a: unknown[]) => (findMany as (...a: unknown[]) => unknown)(...a),
    },
  },
}));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: (...a: unknown[]) => (checkRateLimit as (...a: unknown[]) => unknown)(...a) }));
vi.mock("@/lib/coin-checkout", async (original) => ({
  ...(await original<typeof import("@/lib/coin-checkout")>()),
  reserveCoinPurchase: (...a: unknown[]) => reserveCoinPurchase(...a),
}));
vi.mock("@/lib/error-tracking", () => ({ captureError: (...a: unknown[]) => (captureError as (...a: unknown[]) => unknown)(...a) }));
vi.mock("@/lib/stripe", () => ({
  isPaymentsConfigured: () => paymentsConfigured,
  isStripeTaxEnabled: () => false,
  createCoinCheckoutSession: (...a: unknown[]) => createCoinCheckoutSession(...a),
  expireCoinCheckoutSession: (id: string) => expireCoinCheckoutSession(id),
}));
vi.mock("@/lib/gifts", async (original) => ({
  ...(await original<typeof import("@/lib/gifts")>()),
  giftsEnabledFor: (u: { isAdmin: boolean; isGuestPreview?: boolean } | null) => Boolean(u && !u.isGuestPreview && (giftsOpen || u.isAdmin)),
}));

const { startCoinCheckout, cancelCoinPurchase } = await import("./coin-store");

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
  for (const m of [checkRateLimit, reserveCoinPurchase, createCoinCheckoutSession, expireCoinCheckoutSession, updateMany, findUnique, findMany, captureError]) m.mockClear();
  rows.clear();
  expireCoinCheckoutSession.mockResolvedValue("expired");
  currentUser = user();
  giftsOpen = true;
  paymentsConfigured = true;
  userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36";
  // The real reservation creates the PENDING row; so does this stand-in, so the session attach finds it.
  reserveCoinPurchase.mockImplementation(async () => {
    rows.set("cp1", { id: "cp1", userId: "u1", status: "PENDING", stripeSessionId: null, coins: 500, amountMinor: 499, createdAt: new Date() });
    return { outcome: "reserved", purchaseId: "cp1" };
  });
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

const MIN = 60 * 1000;
function seed(over: Partial<Row> & { id: string }) {
  const row: Row = { userId: "u1", status: "PENDING", stripeSessionId: "cs_old", coins: 1100, amountMinor: 999, createdAt: new Date(Date.now() - 5 * MIN), ...over };
  rows.set(row.id, row);
  return row;
}

describe("startCoinCheckout: duplicate-purchase guard", () => {
  it("with no open purchase, opens the Checkout as before and cancels nothing", async () => {
    expect(await startCoinCheckout("pack_500")).toEqual({ url: "https://checkout.example/pay" });
    expect(expireCoinCheckoutSession).not.toHaveBeenCalled();
    expect(findMany).not.toHaveBeenCalled();
    expect(rows.get("cp1")?.stripeSessionId).toBe("cs_1");
  });

  it("with an open purchase and no confirmation, answers `pending` with a safe summary, creates nothing and calls no Stripe create", async () => {
    const createdAt = new Date("2026-12-11T10:00:00.000Z");
    reserveCoinPurchase.mockResolvedValueOnce({ outcome: "open_purchase", purchase: { id: "cp_old", coins: 1100, amountMinor: 999, createdAt } });
    const result = await startCoinCheckout("pack_500");
    expect(result).toEqual({ pending: { id: "cp_old", coins: 1100, price: "$9.99", createdAt: "2026-12-11T10:00:00.000Z" } });
    expect(JSON.stringify(result)).not.toMatch(/cs_|stripe|u1|userId/i);
    expect(createCoinCheckoutSession).not.toHaveBeenCalled();
    expect(expireCoinCheckoutSession).not.toHaveBeenCalled();
    expect(rows.size).toBe(0);
  });

  it("confirmed: expires the old Checkout and closes its row FIRST, then reserves and opens the new one", async () => {
    seed({ id: "cp_old" });
    expect(await startCoinCheckout("pack_500", { replace: true })).toEqual({ url: "https://checkout.example/pay" });
    expect(expireCoinCheckoutSession).toHaveBeenCalledWith("cs_old");
    expect(rows.get("cp_old")?.status).toBe("FAILED");
    expect(updateMany).toHaveBeenCalledWith({ where: { id: "cp_old", userId: "u1", status: "PENDING", stripeSessionId: "cs_old" }, data: { status: "FAILED" } });
    expect(expireCoinCheckoutSession.mock.invocationCallOrder[0]).toBeLessThan(reserveCoinPurchase.mock.invocationCallOrder[0]);
    expect(createCoinCheckoutSession).toHaveBeenCalledTimes(1);
  });

  it("confirmed: an old purchase that never got a session is closed directly, without Stripe", async () => {
    seed({ id: "cp_old", stripeSessionId: null });
    expect(await startCoinCheckout("pack_500", { replace: true })).toHaveProperty("url");
    expect(expireCoinCheckoutSession).not.toHaveBeenCalled();
    expect(rows.get("cp_old")?.status).toBe("FAILED");
  });

  it("confirmed: if the old one was paid after all (Stripe: complete), starts NOTHING and says so", async () => {
    seed({ id: "cp_old" });
    expireCoinCheckoutSession.mockResolvedValue("already_complete");
    expect(await startCoinCheckout("pack_500", { replace: true })).toEqual({ error: "previous_paid" });
    expect(rows.get("cp_old")?.status).toBe("PENDING");
    expect(reserveCoinPurchase).not.toHaveBeenCalled();
    expect(createCoinCheckoutSession).not.toHaveBeenCalled();
  });

  it("confirmed: if Stripe can't confirm the old one is closed, starts NOTHING and leaves it alone", async () => {
    seed({ id: "cp_old" });
    expireCoinCheckoutSession.mockResolvedValue("failed");
    expect(await startCoinCheckout("pack_500", { replace: true })).toEqual({ error: "cancel_failed" });
    expect(rows.get("cp_old")?.status).toBe("PENDING");
    expect(reserveCoinPurchase).not.toHaveBeenCalled();
    expect(createCoinCheckoutSession).not.toHaveBeenCalled();
    expect(captureError).toHaveBeenCalledTimes(1);
  });

  it("confirmed: a purchase that is already PAID is not open, so it is never expired or touched", async () => {
    seed({ id: "cp_old", status: "PAID" });
    expect(await startCoinCheckout("pack_500", { replace: true })).toHaveProperty("url");
    expect(expireCoinCheckoutSession).not.toHaveBeenCalled();
    expect(rows.get("cp_old")?.status).toBe("PAID");
  });

  it("confirmed, but another open purchase appeared in between: asks again instead of opening a second Checkout", async () => {
    seed({ id: "cp_old" });
    reserveCoinPurchase.mockResolvedValueOnce({ outcome: "open_purchase", purchase: { id: "cp_new", coins: 500, amountMinor: 499, createdAt: new Date() } });
    expect(await startCoinCheckout("pack_500", { replace: true })).toEqual({ pending: expect.objectContaining({ id: "cp_new", price: "$4.99" }) });
    expect(createCoinCheckoutSession).not.toHaveBeenCalled();
  });

  it("never touches other people's open purchases when replacing", async () => {
    seed({ id: "cp_theirs", userId: "u2" });
    expect(await startCoinCheckout("pack_500", { replace: true })).toHaveProperty("url");
    expect(expireCoinCheckoutSession).not.toHaveBeenCalled();
    expect(rows.get("cp_theirs")?.status).toBe("PENDING");
  });

  it("confirmed: an old Checkout past its hour is not open (left alone), but one that completed unpaid and is still paying IS", async () => {
    seed({ id: "cp_stale", createdAt: new Date(Date.now() - 3 * 60 * MIN) });
    expect(await startCoinCheckout("pack_500", { replace: true })).toHaveProperty("url");
    expect(expireCoinCheckoutSession).not.toHaveBeenCalled();
    expect(rows.get("cp_stale")?.status).toBe("PENDING");

    rows.clear();
    for (const m of [reserveCoinPurchase, createCoinCheckoutSession, captureError]) m.mockClear();
    // Completed at Stripe with a delayed method two days ago: the webhook recorded its payment intent while PENDING.
    seed({ id: "cp_paying", createdAt: new Date(Date.now() - 2 * DAY), stripePaymentIntentId: "pi_paying" });
    expireCoinCheckoutSession.mockResolvedValue("already_complete");
    expect(await startCoinCheckout("pack_500", { replace: true })).toEqual({ error: "previous_paid" });
    expect(expireCoinCheckoutSession).toHaveBeenCalledWith("cs_old");
    expect(rows.get("cp_paying")?.status).toBe("PENDING");
    expect(reserveCoinPurchase).not.toHaveBeenCalled();
    expect(createCoinCheckoutSession).not.toHaveBeenCalled();
    // "complete at Stripe but PENDING here" is reported (ids only), so a missed webhook doesn't go unnoticed.
    expect(captureError).toHaveBeenCalledTimes(1);
    expect(String((captureError.mock.calls[0] as unknown[])[0])).toMatch(/complete at Stripe but still PENDING/);
    expect(JSON.stringify(captureError.mock.calls)).not.toMatch(/pi_paying|cs_old|buyer@/);
  });

  it("the delayed-payment backstop is bounded: a payment intent recorded over 30 days ago no longer blocks buying", async () => {
    seed({ id: "cp_ancient", createdAt: new Date(Date.now() - 31 * DAY), stripePaymentIntentId: "pi_old" });
    expect(await startCoinCheckout("pack_500", { replace: true })).toHaveProperty("url");
    expect(expireCoinCheckoutSession).not.toHaveBeenCalled();
  });

  it("takes only `{ replace: boolean }` as options", async () => {
    for (const bad of ["yes", 1, { replace: "true" }, { replace: 1 }, { replace: true, extra: 1 }, { packId: "pack_500" }, [true]]) {
      expect(await startCoinCheckout("pack_500", bad), JSON.stringify(bad)).toEqual({ error: "invalid" });
    }
    expect(reserveCoinPurchase).not.toHaveBeenCalled();
    expect(await startCoinCheckout("pack_500", { replace: false })).toHaveProperty("url");
  });

  it("never hands out a Checkout whose purchase was closed while it was being created: expires it and fails", async () => {
    reserveCoinPurchase.mockImplementationOnce(async () => {
      rows.set("cp1", { id: "cp1", userId: "u1", status: "FAILED", stripeSessionId: null, coins: 500, amountMinor: 499, createdAt: new Date() });
      return { outcome: "reserved", purchaseId: "cp1" };
    });
    expect(await startCoinCheckout("pack_500")).toEqual({ error: "failed" });
    expect(expireCoinCheckoutSession).toHaveBeenCalledWith("cs_1");
    expect(captureError).toHaveBeenCalledTimes(1);
  });

  it("the guard still comes after every refusal and the limiter (native app, rate limit)", async () => {
    seed({ id: "cp_old" });
    checkRateLimit.mockResolvedValueOnce(false);
    expect(await startCoinCheckout("pack_500", { replace: true })).toEqual({ error: "rate_limited" });
    userAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
    expect(await startCoinCheckout("pack_500", { replace: true })).toEqual({ error: "unavailable" });
    expect(expireCoinCheckoutSession).not.toHaveBeenCalled();
    expect(rows.get("cp_old")?.status).toBe("PENDING");
  });
});

describe("cancelCoinPurchase", () => {
  it("expires the Checkout at Stripe, then closes the purchase as FAILED (guarded on PENDING and the session)", async () => {
    seed({ id: "cp_old" });
    expect(await cancelCoinPurchase("cp_old")).toEqual({ cancelled: true });
    expect(expireCoinCheckoutSession).toHaveBeenCalledWith("cs_old");
    expect(updateMany).toHaveBeenCalledWith({ where: { id: "cp_old", userId: "u1", status: "PENDING", stripeSessionId: "cs_old" }, data: { status: "FAILED" } });
    expect(rows.get("cp_old")?.status).toBe("FAILED");
    expect(checkRateLimit).toHaveBeenCalledWith("coinCancel", "u1");
  });

  it("treats a session Stripe had already expired the same way", async () => {
    seed({ id: "cp_old", createdAt: new Date(Date.now() - 3 * 60 * MIN) });
    expireCoinCheckoutSession.mockResolvedValue("already_expired");
    expect(await cancelCoinPurchase("cp_old")).toEqual({ cancelled: true });
    expect(rows.get("cp_old")?.status).toBe("FAILED");
  });

  it("refuses someone else's purchase exactly like a missing one, and touches nothing", async () => {
    seed({ id: "cp_theirs", userId: "u2" });
    expect(await cancelCoinPurchase("cp_theirs")).toEqual({ error: "not_found" });
    expect(await cancelCoinPurchase("cp_nope")).toEqual({ error: "not_found" });
    expect(expireCoinCheckoutSession).not.toHaveBeenCalled();
    expect(rows.get("cp_theirs")?.status).toBe("PENDING");
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("changes nothing when Stripe says the buyer already finished Checkout (the webhook credits it)", async () => {
    seed({ id: "cp_old" });
    expireCoinCheckoutSession.mockResolvedValue("already_complete");
    expect(await cancelCoinPurchase("cp_old")).toEqual({ error: "already_paid" });
    expect(rows.get("cp_old")?.status).toBe("PENDING");
    expect(updateMany).not.toHaveBeenCalled();
    // ...and reports it: a card Checkout that is complete while our row is PENDING means the webhook is late or missed.
    expect(captureError).toHaveBeenCalledTimes(1);
    expect(captureError).toHaveBeenCalledWith(expect.any(Error), { where: "cancelCoinPurchase", coinPurchaseId: "cp_old" });
  });

  it("changes nothing and answers a retryable error when Stripe can't confirm", async () => {
    seed({ id: "cp_old" });
    expireCoinCheckoutSession.mockResolvedValue("failed");
    expect(await cancelCoinPurchase("cp_old")).toEqual({ error: "failed" });
    expect(rows.get("cp_old")?.status).toBe("PENDING");
    expect(updateMany).not.toHaveBeenCalled();
    expect(captureError).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(captureError.mock.calls)).not.toMatch(/sk_|cs_old/);
  });

  it("closes a purchase that never got a session directly, without Stripe", async () => {
    seed({ id: "cp_old", stripeSessionId: null });
    expect(await cancelCoinPurchase("cp_old")).toEqual({ cancelled: true });
    expect(expireCoinCheckoutSession).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledWith({ where: { id: "cp_old", userId: "u1", status: "PENDING", stripeSessionId: null }, data: { status: "FAILED" } });
    expect(rows.get("cp_old")?.status).toBe("FAILED");
  });

  it("goes through Stripe when a session was attached between the read and the direct close", async () => {
    seed({ id: "cp_old", stripeSessionId: null });
    updateMany.mockImplementationOnce(async () => {
      rows.get("cp_old")!.stripeSessionId = "cs_late";
      return { count: 0 };
    });
    expect(await cancelCoinPurchase("cp_old")).toEqual({ cancelled: true });
    expect(expireCoinCheckoutSession).toHaveBeenCalledWith("cs_late");
    expect(rows.get("cp_old")?.status).toBe("FAILED");
  });

  it("is idempotent: cancelling again answers success quietly and calls Stripe no more", async () => {
    seed({ id: "cp_old" });
    expect(await cancelCoinPurchase("cp_old")).toEqual({ cancelled: true });
    expect(await cancelCoinPurchase("cp_old")).toEqual({ cancelled: true });
    expect(expireCoinCheckoutSession).toHaveBeenCalledTimes(1);
  });

  it("answers `not_cancellable` for a finished purchase (paid, refunded, disputed, under review) and changes nothing", async () => {
    for (const status of ["PAID", "REFUNDED", "DISPUTED", "MISMATCH", "REFUND_PENDING"]) {
      seed({ id: `cp_${status}`, status });
      expect(await cancelCoinPurchase(`cp_${status}`), status).toEqual({ error: "not_cancellable" });
      expect(rows.get(`cp_${status}`)?.status).toBe(status);
    }
    expect(expireCoinCheckoutSession).not.toHaveBeenCalled();
  });

  it("is rate limited per account (coinCancel) before Stripe is called", async () => {
    seed({ id: "cp_old" });
    checkRateLimit.mockResolvedValueOnce(false);
    expect(await cancelCoinPurchase("cp_old")).toEqual({ error: "rate_limited" });
    expect(checkRateLimit).toHaveBeenCalledWith("coinCancel", "u1");
    expect(expireCoinCheckoutSession).not.toHaveBeenCalled();
  });

  it("refuses the native apps, signed-out visitors, the guest and a store that is off as `unavailable`", async () => {
    seed({ id: "cp_old" });
    userAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0 Mobile Safari/537.36";
    expect(await cancelCoinPurchase("cp_old")).toEqual({ error: "unavailable" });
    userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36";
    currentUser = "auth_error";
    expect(await cancelCoinPurchase("cp_old")).toEqual({ error: "unavailable" });
    currentUser = user({ isGuestPreview: true });
    expect(await cancelCoinPurchase("cp_old")).toEqual({ error: "unavailable" });
    currentUser = user();
    vi.stubEnv("COIN_STORE", "");
    expect(await cancelCoinPurchase("cp_old")).toEqual({ error: "unavailable" });
    expect(expireCoinCheckoutSession).not.toHaveBeenCalled();
    expect(rows.get("cp_old")?.status).toBe("PENDING");
  });

  it("lets a member whose BUYING is refused (locked, under 18) still cancel their own unpaid purchase", async () => {
    seed({ id: "cp_old" });
    currentUser = user({ coinStoreBlocked: true, birthDate: new Date("2012-01-01") });
    expect(await cancelCoinPurchase("cp_old")).toEqual({ cancelled: true });
  });

  it("takes only a purchase id string", async () => {
    for (const bad of [undefined, null, "", 5, { id: "cp_old" }, ["cp_old"], "x".repeat(65)]) {
      expect(await cancelCoinPurchase(bad), JSON.stringify(bad)).toEqual({ error: "invalid" });
    }
    expect(findUnique).not.toHaveBeenCalled();
  });
});
