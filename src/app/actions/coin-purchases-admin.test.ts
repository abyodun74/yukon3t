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
vi.mock("@/lib/auth-guards", () => ({ requireAdmin: async () => ({ id: "admin1" }) }));
vi.mock("@/lib/prisma", () => ({ prisma: { coinPurchase: { findUnique: async () => purchase } } }));
vi.mock("@/lib/error-tracking", () => ({ captureError: async () => {} }));
vi.mock("@/lib/stripe", () => ({ refundCoinPayment: (...a: unknown[]) => refundCoinPayment(...a) }));
vi.mock("@/lib/coin-wallet", () => ({ finalizeCoinRefund: (...a: unknown[]) => finalizeCoinRefund(...a) }));
vi.mock("@/lib/coin-reversal", () => ({
  reverseCoinPurchase: (...a: unknown[]) => reverseCoinPurchase(...a),
  clawbackShortfall: async () => ({ outcome: "nothing_owed" }),
  clearCoinStoreLock: async () => true,
}));

const { adminRefundCoinPurchase } = await import("./coin-purchases-admin");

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
  for (const m of [refundCoinPayment, reverseCoinPurchase, finalizeCoinRefund]) m.mockClear();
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
