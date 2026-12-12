import { beforeEach, describe, expect, it, vi } from "vitest";

// The webhook route after the coin branch was added: ad payment events still route to the ad branch and are handled
// exactly as before (and never reach the coin handler), coin events go to the coin handler (and never touch an ad
// campaign), and a coin handler failure answers 5xx so Stripe retries.

let event: { id: string; type: string; data: { object: Record<string, unknown> } };
const adUpdateMany = vi.fn<(...a: unknown[]) => Promise<{ count: number }>>(async () => ({ count: 1 }));
const adFindUnique = vi.fn(async ({ where }: { where: { id: string } }) =>
  where.id === "cad1" ? { id: "cad1", stripeCheckoutSessionId: "cs_ad", priceCents: 4900, currency: "usd" } : null,
);
const coinHandler = vi.fn<(...a: unknown[]) => Promise<void>>(async () => {});
const captureError = vi.fn<(...a: unknown[]) => Promise<void>>(async () => {});

vi.mock("@/lib/stripe", () => ({ constructWebhookEvent: () => event }));
vi.mock("@/lib/error-tracking", () => ({ captureError: (...a: unknown[]) => captureError(...a) }));
vi.mock("@/lib/prisma", () => ({
  prisma: { adCampaign: { findUnique: (a: { where: { id: string } }) => adFindUnique(a), updateMany: (...a: unknown[]) => adUpdateMany(...a) } },
}));
vi.mock("@/lib/coin-webhook", async (original) => ({
  ...(await original<typeof import("@/lib/coin-webhook")>()),
  handleCoinStripeEvent: (...a: unknown[]) => coinHandler(...a),
}));

const { POST } = await import("./route");

function deliver(type: string, object: Record<string, unknown>) {
  event = { id: "evt_1", type, data: { object } };
  return POST(new Request("https://example.test/api/webhooks/stripe", { method: "POST", body: "{}", headers: { "stripe-signature": "t=1" } }));
}
const adSession = { id: "cs_ad", payment_status: "paid", amount_total: 4900, currency: "usd", payment_intent: "pi_ad", metadata: { campaignId: "cad1" } };
const coinSession = { id: "cs_coin", payment_status: "paid", amount_total: 999, currency: "usd", payment_intent: "pi_coin", metadata: { kind: "coin_pack", coinPurchaseId: "cp1" } };

beforeEach(() => {
  for (const m of [adUpdateMany, adFindUnique, coinHandler, captureError]) m.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("ad payment events (regression: the ad branch is unchanged)", () => {
  it("still marks a paid ad campaign paid, with the same guarded write, and never calls the coin handler", async () => {
    const res = await deliver("checkout.session.completed", adSession);
    expect(res.status).toBe(200);
    expect(adUpdateMany).toHaveBeenCalledWith({
      where: { id: "cad1", status: "PENDING_PAYMENT", stripeCheckoutSessionId: "cs_ad" },
      data: expect.objectContaining({ status: "PENDING_REVIEW", stripePaymentIntentId: "pi_ad" }),
    });
    expect(coinHandler).not.toHaveBeenCalled();
  });

  it("still waits on an unpaid ad checkout and pays it on async_payment_succeeded", async () => {
    await deliver("checkout.session.completed", { ...adSession, payment_status: "unpaid" });
    expect(adUpdateMany).not.toHaveBeenCalled();
    await deliver("checkout.session.async_payment_succeeded", adSession);
    expect(adUpdateMany).toHaveBeenCalledTimes(1);
    expect(coinHandler).not.toHaveBeenCalled();
  });

  it("still reports a mismatched ad amount without marking it paid", async () => {
    await deliver("checkout.session.completed", { ...adSession, amount_total: 100 });
    expect(adUpdateMany).not.toHaveBeenCalled();
    expect(captureError).toHaveBeenCalledTimes(1);
    expect(coinHandler).not.toHaveBeenCalled();
  });

  it("an ad's async_payment_failed is ignored, not handed to the coins", async () => {
    await deliver("checkout.session.async_payment_failed", { ...adSession, payment_status: "unpaid" });
    expect(adUpdateMany).not.toHaveBeenCalled();
    expect(coinHandler).not.toHaveBeenCalled();
  });
});

describe("coin events", () => {
  it("goes to the coin handler with the right route, and never touches an ad campaign", async () => {
    const res = await deliver("checkout.session.completed", coinSession);
    expect(res.status).toBe(200);
    expect(coinHandler).toHaveBeenCalledWith(event, "coin_checkout");
    expect(adFindUnique).not.toHaveBeenCalled();
    expect(adUpdateMany).not.toHaveBeenCalled();
  });

  it("sends charge, dispute and refund-update events to the coin handler", async () => {
    for (const type of ["charge.refunded", "charge.dispute.created", "charge.dispute.closed", "charge.refund.updated"]) {
      coinHandler.mockClear();
      await deliver(type, { id: "ch_1", payment_intent: "pi_coin" });
      expect(coinHandler, type).toHaveBeenCalledWith(event, "coin_charge");
    }
  });

  it("answers 5xx (so Stripe retries) when the coin handler fails", async () => {
    coinHandler.mockRejectedValueOnce(new Error("db down"));
    const res = await deliver("charge.refunded", { id: "ch_1", payment_intent: "pi_coin" });
    expect(res.status).toBe(500);
    expect(captureError).toHaveBeenCalledTimes(1);
  });

  it("ignores event types it doesn't handle", async () => {
    const res = await deliver("payment_intent.succeeded", { id: "pi_x" });
    expect(res.status).toBe(200);
    expect(coinHandler).not.toHaveBeenCalled();
  });
});
