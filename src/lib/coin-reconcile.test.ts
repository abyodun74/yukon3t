import { beforeEach, describe, expect, it, vi } from "vitest";

// reconcilePendingCoinPurchases (src/lib/coin-reconcile.ts): the ALERT-ONLY check for coin purchases paid at Stripe but
// still PENDING here. Everything is mocked (an in-memory purchase table that honours the query's where, a fake Stripe
// status reader); no database, no Stripe. It must never write anything.

type Row = { id: string; status: string; stripeSessionId: string | null; createdAt: Date };
let rows: Row[] = [];

const findMany = vi.fn(
  async (args: {
    where: { status: string; stripeSessionId: { not: null }; createdAt: { lt: Date; gt: Date } };
    take: number;
  }) => {
    const { where } = args;
    return rows
      .filter(
        (r) =>
          r.status === where.status &&
          r.stripeSessionId !== null &&
          r.createdAt.getTime() < where.createdAt.lt.getTime() &&
          r.createdAt.getTime() > where.createdAt.gt.getTime(),
      )
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
      .slice(0, args.take)
      .map((r) => ({ id: r.id, createdAt: r.createdAt, stripeSessionId: r.stripeSessionId }));
  },
);
const findUnique = vi.fn(async ({ where }: { where: { id: string } }) => {
  const r = rows.find((x) => x.id === where.id);
  return r ? { status: r.status } : null;
});
const writes = vi.fn();
const retrieveCoinCheckoutStatus = vi.fn<(id: string) => Promise<string>>();
const isPaymentsConfigured = vi.fn(() => true);
const captureError = vi.fn<(...a: unknown[]) => Promise<void>>(async () => {});
// Anything that could move money or coins: must never be called.
const forbidden = vi.fn();

vi.mock("@/lib/prisma", () => ({
  prisma: {
    coinPurchase: {
      findMany: (a: Parameters<typeof findMany>[0]) => findMany(a),
      findUnique: (a: { where: { id: string } }) => findUnique(a),
      update: (...a: unknown[]) => writes("update", ...a),
      updateMany: (...a: unknown[]) => writes("updateMany", ...a),
      create: (...a: unknown[]) => writes("create", ...a),
    },
    coinWallet: { upsert: (...a: unknown[]) => writes("wallet", ...a), update: (...a: unknown[]) => writes("wallet", ...a) },
    coinLedgerEntry: { create: (...a: unknown[]) => writes("ledger", ...a) },
    auditLog: { create: (...a: unknown[]) => writes("audit", ...a) },
    $transaction: (...a: unknown[]) => writes("transaction", ...a),
  },
}));
vi.mock("@/lib/stripe", () => ({
  isPaymentsConfigured: () => isPaymentsConfigured(),
  retrieveCoinCheckoutStatus: (id: string) => retrieveCoinCheckoutStatus(id),
  refundCoinPayment: (...a: unknown[]) => forbidden("refund", ...a),
  expireCoinCheckoutSession: (...a: unknown[]) => forbidden("expire", ...a),
}));
vi.mock("@/lib/coin-wallet", () => ({ creditCoinPurchase: (...a: unknown[]) => forbidden("credit", ...a) }));
vi.mock("@/lib/error-tracking", () => ({ captureError: (...a: unknown[]) => captureError(...a) }));

const {
  reconcilePendingCoinPurchases,
  resetCoinReconcileAlertMemory,
  COIN_PAID_UNCREDITED_MESSAGE,
  COIN_RECONCILE_MAX_LIMIT,
  COIN_RECONCILE_CANDIDATE_WINDOW,
} = await import("./coin-reconcile");

const NOW = new Date("2026-12-11T12:00:00Z");
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);
const row = (id: string, ageMinutes: number, over: Partial<Row> = {}): Row => ({
  id,
  status: "PENDING",
  stripeSessionId: `cs_test_${id}_abcdefgh`,
  createdAt: minutesAgo(ageMinutes),
  ...over,
});
const run = (limit?: number) => reconcilePendingCoinPurchases({ now: NOW, limit, random: () => 0 });

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv("COIN_STORE", "admin");
  for (const m of [findMany, findUnique, writes, retrieveCoinCheckoutStatus, captureError, forbidden]) m.mockClear();
  isPaymentsConfigured.mockReturnValue(true);
  retrieveCoinCheckoutStatus.mockResolvedValue("open");
  resetCoinReconcileAlertMemory();
  rows = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});

describe("skipping", () => {
  it("is skipped with zero Stripe calls (and no database read) while COIN_STORE is off", async () => {
    rows = [row("cp1", 30)];
    for (const value of ["", "off", "nonsense"]) {
      vi.stubEnv("COIN_STORE", value);
      expect(await run()).toEqual({ skipped: true, reason: "store_off" });
    }
    expect(retrieveCoinCheckoutStatus).not.toHaveBeenCalled();
    expect(findMany).not.toHaveBeenCalled();
  });

  it("is skipped with zero Stripe calls without STRIPE_SECRET_KEY", async () => {
    rows = [row("cp1", 30)];
    isPaymentsConfigured.mockReturnValue(false);
    expect(await run()).toEqual({ skipped: true, reason: "not_configured" });
    expect(retrieveCoinCheckoutStatus).not.toHaveBeenCalled();
  });

  it("is skipped with zero Stripe calls when no PENDING purchase is in the window", async () => {
    rows = [row("paid", 30, { status: "PAID" }), row("failed", 30, { status: "FAILED" })];
    expect(await run()).toEqual({ skipped: true, reason: "nothing_pending" });
    expect(retrieveCoinCheckoutStatus).not.toHaveBeenCalled();
  });
});

describe("the window: PENDING, with a session, 15 minutes to 7 days old", () => {
  it("ignores rows younger than 15 minutes, older than 7 days, without a session id, or not PENDING", async () => {
    rows = [
      row("young", 14),
      row("old", 7 * 24 * 60 + 1),
      row("nosession", 60, { stripeSessionId: null }),
      row("refunded", 60, { status: "REFUNDED" }),
      row("ok1", 16),
      row("ok2", 7 * 24 * 60 - 1),
    ];
    const r = await run();
    expect(r.skipped).toBe(false);
    expect(retrieveCoinCheckoutStatus.mock.calls.map((c) => c[0]).sort()).toEqual(["cs_test_ok1_abcdefgh", "cs_test_ok2_abcdefgh"]);
  });
});

describe("what each Stripe answer does", () => {
  it("paid + still PENDING: alerts once with ids only, credits and writes nothing", async () => {
    rows = [row("cp1", 45)];
    retrieveCoinCheckoutStatus.mockResolvedValue("paid");
    const r = await run();
    expect(r).toMatchObject({ skipped: false, checked: 1, paidUncredited: [{ id: "cp1", ageMinutes: 45 }], alerted: 1 });
    expect(captureError).toHaveBeenCalledTimes(1);
    const [err, ctx, opts] = captureError.mock.calls[0] as [Error, Record<string, unknown>, { fingerprint: string[] }];
    expect(err.message).toBe(COIN_PAID_UNCREDITED_MESSAGE);
    expect(ctx).toEqual({ where: "coin-reconcile", coinPurchaseId: "cp1", sessionIdSuffix: "abcdefgh", ageMinutes: 45 });
    expect(opts).toEqual({ fingerprint: ["coin-paid-uncredited", "cp1"] });
    expect(writes).not.toHaveBeenCalled();
    expect(forbidden).not.toHaveBeenCalled();
    expect(rows[0].status).toBe("PENDING");
  });

  it("does not alert when the row stopped being PENDING while Stripe was asked (the webhook credited it)", async () => {
    rows = [row("cp1", 45)];
    retrieveCoinCheckoutStatus.mockImplementation(async () => {
      rows[0].status = "PAID";
      return "paid";
    });
    const r = await run();
    expect(r).toMatchObject({ resolvedMeanwhile: 1, paidUncredited: [], alerted: 0 });
    expect(captureError).not.toHaveBeenCalled();
  });

  it("open / expired / unpaid_complete / not_found / failed never alert and write nothing", async () => {
    const answers = ["open", "expired", "unpaid_complete", "not_found", "failed", "something_new"];
    rows = answers.map((_, i) => row(`cp${i}`, 30 + i));
    retrieveCoinCheckoutStatus.mockImplementation(async (id: string) => answers[Number(/cp(\d+)/.exec(id)![1])]);
    const r = await run();
    expect(r).toEqual({
      skipped: false,
      checked: 6,
      paidUncredited: [],
      alerted: 0,
      open: 1,
      expired: 1,
      unpaidComplete: 1,
      notFound: 1,
      failed: 2,
      resolvedMeanwhile: 0,
    });
    expect(captureError).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
    expect(forbidden).not.toHaveBeenCalled();
  });
});

describe("de-duplication", () => {
  it("the same purchase alerts once across runs on one instance, but is still counted and listed every run", async () => {
    rows = [row("cp1", 45)];
    retrieveCoinCheckoutStatus.mockResolvedValue("paid");
    const first = await run();
    const second = await run();
    const third = await run();
    expect(captureError).toHaveBeenCalledTimes(1);
    expect(first).toMatchObject({ alerted: 1, paidUncredited: [{ id: "cp1" }] });
    expect(second).toMatchObject({ alerted: 0, paidUncredited: [{ id: "cp1" }] });
    expect(third).toMatchObject({ alerted: 0, paidUncredited: [{ id: "cp1" }] });
  });

  it("a different purchase still alerts, with its own stable fingerprint", async () => {
    rows = [row("cp1", 45)];
    retrieveCoinCheckoutStatus.mockResolvedValue("paid");
    await run();
    rows.push(row("cp2", 50));
    await run();
    expect(captureError).toHaveBeenCalledTimes(2);
    expect(captureError.mock.calls.map((c) => (c[2] as { fingerprint: string[] }).fingerprint)).toEqual([
      ["coin-paid-uncredited", "cp1"],
      ["coin-paid-uncredited", "cp2"],
    ]);
  });
});

describe("bounds", () => {
  it("makes at most 20 Stripe calls per run, whatever limit is asked", async () => {
    rows = Array.from({ length: 60 }, (_, i) => row(`cp${String(i).padStart(2, "0")}`, 20 + i));
    await run(1000);
    expect(retrieveCoinCheckoutStatus).toHaveBeenCalledTimes(COIN_RECONCILE_MAX_LIMIT);
    expect(COIN_RECONCILE_MAX_LIMIT).toBe(20);
    retrieveCoinCheckoutStatus.mockClear();
    await run(3);
    expect(retrieveCoinCheckoutStatus).toHaveBeenCalledTimes(3);
  });

  it("reads a bounded candidate window, oldest first, and samples from all of it (stuck rows cannot starve the batch)", async () => {
    rows = Array.from({ length: 50 }, (_, i) => row(`cp${String(i).padStart(2, "0")}`, 1000 - i));
    expect(findMany).not.toHaveBeenCalled();
    // random() close to 1 picks from the far end of the window: rows other than the 20 oldest are reached.
    await reconcilePendingCoinPurchases({ now: NOW, random: () => 0.999 });
    expect(findMany.mock.calls[0][0]).toMatchObject({ take: COIN_RECONCILE_CANDIDATE_WINDOW, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    const asked = retrieveCoinCheckoutStatus.mock.calls.map((c) => c[0]);
    const oldest20 = rows.slice(0, 20).map((r) => r.stripeSessionId);
    expect(asked.some((id) => !oldest20.includes(id))).toBe(true);
  });
});
