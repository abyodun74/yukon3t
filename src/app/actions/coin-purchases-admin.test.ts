import { beforeEach, describe, expect, it, vi } from "vitest";

// adminRefundCoinPurchase (src/app/actions/coin-purchases-admin.ts): who may be refunded, and that a purchase disputed
// before it was ever credited is refused (the dispute's outcome decides). No database, no Stripe.

let purchase: Record<string, unknown> | null;
const refundCoinPayment = vi.fn<(...a: unknown[]) => Promise<string>>(async () => "refunded");
const reverseCoinPurchase = vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => ({ outcome: "applied", clawedBack: 1, shortfall: 0, status: "REFUNDED", locked: false }));
const finalizeCoinRefund = vi.fn<(...a: unknown[]) => Promise<boolean>>(async () => true);

class Redirected extends Error {}
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Redirected(url);
  },
  RedirectType: { replace: "replace" },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
let isAdmin = true;
vi.mock("@/lib/auth-guards", () => ({
  requireAdmin: async () => {
    if (!isAdmin) throw new Error("forbidden");
    return { id: "admin1" };
  },
}));
const closeStaleCoinPurchases = vi.fn<(...a: unknown[]) => Promise<unknown>>();
vi.mock("@/lib/coin-stale", () => ({
  COIN_STALE_MAX_LIMIT: 25,
  closeStaleCoinPurchases: (...a: unknown[]) => closeStaleCoinPurchases(...a),
}));
const reconcilePendingCoinPurchases = vi.fn<(...a: unknown[]) => Promise<unknown>>();
vi.mock("@/lib/coin-reconcile", () => ({
  reconcilePendingCoinPurchases: (...a: unknown[]) => reconcilePendingCoinPurchases(...a),
}));
vi.mock("@/lib/prisma", () => ({ prisma: { coinPurchase: { findUnique: async () => purchase } } }));
vi.mock("@/lib/error-tracking", () => ({ captureError: async () => {} }));
vi.mock("@/lib/stripe", () => ({ refundCoinPayment: (...a: unknown[]) => refundCoinPayment(...a) }));
vi.mock("@/lib/coin-wallet", () => ({ finalizeCoinRefund: (...a: unknown[]) => finalizeCoinRefund(...a) }));
vi.mock("@/lib/coin-reversal", () => ({
  reverseCoinPurchase: (...a: unknown[]) => reverseCoinPurchase(...a),
  clawbackShortfall: async () => ({ outcome: "nothing_owed" }),
  clearCoinStoreLock: async () => true,
}));

const { adminRefundCoinPurchase, closeStaleCoinPurchasesAdmin, reconcileCoinPurchasesAdmin } = await import("./coin-purchases-admin");

function form(over: Record<string, string> = {}) {
  const f = new FormData();
  f.set("purchaseId", "cp1");
  f.set("confirm", "on");
  for (const [k, v] of Object.entries(over)) f.set(k, v);
  return f;
}
async function run(f = form()) {
  try {
    await adminRefundCoinPurchase(f);
  } catch (err) {
    if (err instanceof Redirected) return err.message;
    throw err;
  }
  return "no redirect";
}
const row = (over: Record<string, unknown> = {}) => ({ id: "cp1", status: "PAID", paidAt: new Date(), stripePaymentIntentId: "pi_1", ...over });

beforeEach(() => {
  isAdmin = true;
  for (const m of [refundCoinPayment, reverseCoinPurchase, finalizeCoinRefund, closeStaleCoinPurchases, reconcilePendingCoinPurchases]) m.mockReset();
  reconcilePendingCoinPurchases.mockResolvedValue({
    skipped: false,
    checked: 5,
    paidUncredited: [
      { id: "cp7", ageMinutes: 42 },
      { id: "cp8", ageMinutes: 3000 },
    ],
    alerted: 2,
    open: 1,
    expired: 1,
    unpaidComplete: 0,
    notFound: 1,
    failed: 0,
    resolvedMeanwhile: 0,
  });
  reverseCoinPurchase.mockResolvedValue({ outcome: "applied", clawedBack: 1, shortfall: 0, status: "REFUNDED", locked: false });
  finalizeCoinRefund.mockResolvedValue(true);
  closeStaleCoinPurchases.mockResolvedValue({ examined: 4, closed: 2, leftPaid: 1, leftUnreachable: 1, leftUnknownTooRecent: 0, leftChanged: 0 });
  refundCoinPayment.mockResolvedValue("refunded");
  purchase = row();
});

describe("adminRefundCoinPurchase", () => {
  it("refunds a PAID purchase at Stripe and takes the coins back", async () => {
    expect(await run()).toContain("refunded=1");
    expect(refundCoinPayment).toHaveBeenCalledWith("pi_1", "cp1");
    expect(reverseCoinPurchase).toHaveBeenCalledWith(expect.objectContaining({ purchaseId: "cp1", kind: "refund", actor: "admin1" }));
  });

  it("needs the confirm tick", async () => {
    expect(await run(form({ confirm: "" }))).toContain("error=invalid");
    expect(refundCoinPayment).not.toHaveBeenCalled();
  });

  it("REFUND_PENDING: refunds the money and finishes it, with no coins to take back", async () => {
    purchase = row({ status: "REFUND_PENDING", paidAt: null });
    expect(await run()).toContain("refunded=1");
    expect(refundCoinPayment).toHaveBeenCalledTimes(1);
    expect(finalizeCoinRefund).toHaveBeenCalledWith("cp1", expect.any(Date));
    expect(reverseCoinPurchase).not.toHaveBeenCalled();
  });

  it("REFUSES a purchase disputed before it was ever credited: nothing refunded, nothing changed", async () => {
    purchase = row({ status: "DISPUTED", paidAt: null });
    expect(await run()).toContain("error=dispute_pending");
    expect(refundCoinPayment).not.toHaveBeenCalled();
    expect(reverseCoinPurchase).not.toHaveBeenCalled();
    expect(finalizeCoinRefund).not.toHaveBeenCalled();
  });

  it("still refunds a DISPUTED purchase that was credited (it has coins to take back)", async () => {
    purchase = row({ status: "DISPUTED" });
    expect(await run()).toContain("refunded=1");
    expect(reverseCoinPurchase).toHaveBeenCalledTimes(1);
  });

  it("refuses other statuses, no payment, and reports a Stripe failure without changing anything", async () => {
    for (const status of ["PENDING", "FAILED", "MISMATCH", "REFUNDED"]) {
      purchase = row({ status });
      expect(await run(), status).toContain("error=not_refundable");
    }
    purchase = row({ stripePaymentIntentId: null });
    expect(await run()).toContain("error=no_payment");
    purchase = row();
    refundCoinPayment.mockResolvedValue("failed");
    expect(await run()).toContain("error=stripe");
    expect(reverseCoinPurchase).not.toHaveBeenCalled();
    purchase = null;
    expect(await run()).toContain("error=not_found");
  });
});

describe("closeStaleCoinPurchasesAdmin", () => {
  async function runStale() {
    try {
      await closeStaleCoinPurchasesAdmin();
    } catch (err) {
      if (err instanceof Redirected) return err.message;
      throw err;
    }
    return "no redirect";
  }

  it("requires an admin: nothing is closed otherwise", async () => {
    isAdmin = false;
    await expect(closeStaleCoinPurchasesAdmin()).rejects.toThrow("forbidden");
    expect(closeStaleCoinPurchases).not.toHaveBeenCalled();
  });

  it("sweeps every account (no userId), at most 25 per click, and shows the counts", async () => {
    const url = await runStale();
    expect(closeStaleCoinPurchases).toHaveBeenCalledTimes(1);
    const arg = closeStaleCoinPurchases.mock.calls[0][0] as { userId?: string; limit: number; now: Date };
    expect(arg.userId).toBeUndefined();
    expect(arg.limit).toBe(25);
    expect(arg.now).toBeInstanceOf(Date);
    expect(url).toContain("stale=1");
    expect(url).toContain("closed=2");
    expect(url).toContain("paid=1");
    expect(url).toContain("unreachable=1");
  });

  it("an error is reported and shown, never thrown at the admin", async () => {
    closeStaleCoinPurchases.mockRejectedValue(new Error("db down"));
    expect(await runStale()).toContain("error=stale_failed");
  });
});

describe("reconcileCoinPurchasesAdmin", () => {
  async function runReconcile() {
    try {
      await reconcileCoinPurchasesAdmin();
    } catch (err) {
      if (err instanceof Redirected) return err.message;
      throw err;
    }
    return "no redirect";
  }

  it("requires an admin: Stripe is not asked otherwise", async () => {
    isAdmin = false;
    await expect(reconcileCoinPurchasesAdmin()).rejects.toThrow("forbidden");
    expect(reconcilePendingCoinPurchases).not.toHaveBeenCalled();
  });

  it("runs the same check and shows the counts and the paid-but-uncredited ids with their ages; refunds and credits nothing", async () => {
    const url = await runReconcile();
    expect(reconcilePendingCoinPurchases).toHaveBeenCalledTimes(1);
    expect(reconcilePendingCoinPurchases).toHaveBeenCalledWith({ now: expect.any(Date) });
    const q = new URLSearchParams(url.split("?")[1]);
    expect(q.get("reconcile")).toBe("1");
    expect(q.get("checked")).toBe("5");
    expect(q.get("open")).toBe("1");
    expect(q.get("expired")).toBe("1");
    expect(q.get("notfound")).toBe("1");
    expect(q.get("uncredited")).toBe("cp7:42,cp8:3000");
    expect(refundCoinPayment).not.toHaveBeenCalled();
    expect(reverseCoinPurchase).not.toHaveBeenCalled();
    expect(finalizeCoinRefund).not.toHaveBeenCalled();
  });

  it("shows why a check was skipped", async () => {
    reconcilePendingCoinPurchases.mockResolvedValue({ skipped: true, reason: "store_off" });
    expect(await runReconcile()).toContain("reconcile=1&skipped=store_off");
  });

  it("an error is reported and shown, never thrown at the admin", async () => {
    reconcilePendingCoinPurchases.mockRejectedValue(new Error("db down"));
    expect(await runReconcile()).toContain("error=reconcile_failed");
  });
});
