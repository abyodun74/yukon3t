import { beforeEach, describe, expect, it, vi } from "vitest";

// The REAL webhook route with the REAL coin handler: an ad's refund or dispute, and unrelated Stripe events, still answer
// 200 exactly as they did before the coin store existed, whatever COIN_STORE is and even when Stripe's payment-intent
// lookup throws (an ad's payment intent is in our ad table: the ad branch records it when the campaign is paid); and a
// genuine failure of a coin event, or a refund / dispute of a payment nothing can identify while Stripe's lookup fails,
// answers 5xx so Stripe redelivers.

let event: { id: string; type: string; data: { object: Record<string, unknown> } };
const findFirst = vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => null);
const adFindFirst = vi.fn(async ({ where }: { where: { stripePaymentIntentId?: string } }) =>
  where.stripePaymentIntentId === "pi_ad" ? { id: "cad1" } : null,
);
const lookup = vi.fn<(...a: unknown[]) => Promise<string | null>>(async () => {
  throw new Error("stripe is down");
});
const captureError = vi.fn<(...a: unknown[]) => Promise<void>>(async () => {});

vi.mock("@/lib/stripe", () => ({
  constructWebhookEvent: () => event,
  coinPurchaseIdForPaymentIntent: (...a: unknown[]) => lookup(...a),
  refundCoinPayment: async () => "refunded",
}));
vi.mock("@/lib/error-tracking", () => ({ captureError: (...a: unknown[]) => captureError(...a) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    adCampaign: {
      findUnique: async () => null,
      updateMany: async () => ({ count: 0 }),
      findFirst: (a: { where: { stripePaymentIntentId?: string } }) => adFindFirst(a),
    },
    coinPurchase: { findFirst: (...a: unknown[]) => findFirst(...a) },
  },
}));

const { POST } = await import("./route");
const { resetCoinWebhookReportThrottle } = await import("@/lib/coin-webhook");

function deliver(type: string, object: Record<string, unknown>) {
  event = { id: "evt_1", type, data: { object } };
  return POST(new Request("https://example.test/api/webhooks/stripe", { method: "POST", body: "{}", headers: { "stripe-signature": "t=1" } }));
}
const adRefund = { id: "ch_ad", payment_intent: "pi_ad", amount: 4900, amount_refunded: 4900 };
const adDispute = { id: "dp_ad", charge: "ch_ad", payment_intent: "pi_ad", status: "needs_response" };

beforeEach(() => {
  vi.unstubAllEnvs();
  for (const m of [findFirst, lookup, captureError, adFindFirst]) m.mockClear();
  resetCoinWebhookReportThrottle();
  findFirst.mockResolvedValue(null);
  lookup.mockImplementation(async () => {
    throw new Error("stripe is down");
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe.each([["off", ""], ["admin", "admin"], ["all", "all"]])("COIN_STORE=%s", (_name, value) => {
  beforeEach(() => vi.stubEnv("COIN_STORE", value));

  it("answers 200 for an ad's refund and dispute events even though Stripe's lookup throws", async () => {
    for (const [type, object] of [
      ["charge.refunded", adRefund],
      ["charge.dispute.created", adDispute],
      ["charge.dispute.closed", { ...adDispute, status: "won" }],
    ] as const) {
      const res = await deliver(type, { ...object });
      expect(res.status, `${type} ${value}`).toBe(200);
      expect(await res.json()).toEqual({ received: true });
    }
    expect(captureError).not.toHaveBeenCalled();
  });

  it("answers 200 quietly for an ad's charge.refund.updated, every refund status, even though Stripe's lookup throws", async () => {
    for (const status of ["pending", "succeeded", "failed", "canceled", "requires_action"]) {
      const res = await deliver("charge.refund.updated", { id: "re_ad", object: "refund", status, payment_intent: "pi_ad", charge: "ch_ad", amount: 4900 });
      expect(res.status, `${status} ${value}`).toBe(200);
      expect(await res.json()).toEqual({ received: true });
    }
    expect(captureError).not.toHaveBeenCalled();
  });

  it("answers 200 for unrelated Stripe events", async () => {
    for (const type of ["payment_intent.succeeded", "charge.succeeded", "invoice.paid", "checkout.session.expired"]) {
      expect((await deliver(type, { id: "x", payment_intent: "pi_x", metadata: { kind: "coin_pack" } })).status, type).toBe(200);
    }
  });
});

describe("what the lookup is allowed to cost", () => {
  it("is never made when the store is off, and never made when our own rows already answer", async () => {
    vi.stubEnv("COIN_STORE", "");
    await deliver("charge.refunded", adRefund);
    expect(lookup).not.toHaveBeenCalled();
    vi.stubEnv("COIN_STORE", "admin");
    findFirst.mockResolvedValue({ id: "cp1" });
    await deliver("charge.refunded", adRefund).catch(() => {});
    expect(lookup).not.toHaveBeenCalled();
  });

  it("is made only for an unknown payment while the store is on, and an answer of 'not a coin payment' is a plain 200", async () => {
    vi.stubEnv("COIN_STORE", "admin");
    lookup.mockResolvedValue(null);
    expect((await deliver("charge.refunded", adRefund)).status).toBe(200);
    expect(lookup).toHaveBeenCalledWith("pi_ad");
  });
});

describe("when our own coin purchase lookup fails", () => {
  it("an ad's refund and dispute events still answer 200 (the store on or off)", async () => {
    findFirst.mockRejectedValue(new Error("db down"));
    lookup.mockResolvedValue(null);
    for (const value of ["", "admin"]) {
      vi.stubEnv("COIN_STORE", value);
      for (const [type, object] of [
        ["charge.refunded", adRefund],
        ["charge.dispute.created", adDispute],
        ["charge.dispute.closed", { ...adDispute, status: "won" }],
      ] as const) {
        expect((await deliver(type, { ...object })).status, `${type} ${value}`).toBe(200);
      }
    }
  });

  it("and even if Stripe's lookup fails too (the ad table knows the payment)", async () => {
    findFirst.mockRejectedValue(new Error("db down"));
    vi.stubEnv("COIN_STORE", "admin");
    expect((await deliver("charge.refunded", adRefund)).status).toBe(200);
  });
});

describe("a refund or dispute of a payment nothing can identify while Stripe's lookup fails (could be a coin purchase)", () => {
  const unknownRefund = { id: "ch_x", payment_intent: "pi_x", amount: 999, amount_refunded: 999 };
  const unknownDispute = { id: "dp_x", charge: "ch_x", payment_intent: "pi_x", status: "needs_response" };

  it("answers 5xx with the store on, so Stripe redelivers it instead of it being lost; reported with ids only", async () => {
    for (const value of ["admin", "all"]) {
      vi.stubEnv("COIN_STORE", value);
      for (const [type, object] of [
        ["charge.refunded", unknownRefund],
        ["charge.dispute.created", unknownDispute],
        ["charge.dispute.closed", { ...unknownDispute, status: "won" }],
      ] as const) {
        const res = await deliver(type, { ...object });
        expect(res.status, `${type} ${value}`).toBe(500);
        expect(await res.json()).toEqual({ error: "coin_handler_failed" });
      }
    }
    expect(adFindFirst).toHaveBeenCalledWith({ where: { stripePaymentIntentId: "pi_x" }, select: { id: true } });
    expect(JSON.stringify(captureError.mock.calls)).not.toMatch(/stripe is down/);
    // the route's own report of the thrown error: a fixed message with the event's ids
    expect(captureError).toHaveBeenCalledWith(expect.objectContaining({ message: "coin_charge_lookup_unavailable" }), {
      where: "stripe-webhook",
      eventType: "charge.refunded",
      eventId: "evt_1",
    });
  });

  it("answers 200 exactly as before with the store off (no Stripe call), or once Stripe answers 'not a coin payment'", async () => {
    vi.stubEnv("COIN_STORE", "");
    expect((await deliver("charge.refunded", unknownRefund)).status).toBe(200);
    expect(lookup).not.toHaveBeenCalled();
    vi.stubEnv("COIN_STORE", "admin");
    lookup.mockResolvedValue(null);
    expect((await deliver("charge.refunded", unknownRefund)).status).toBe(200);
    expect(captureError).not.toHaveBeenCalled();
  });

  it("an ad's Checkout events never reach that lookup (they are not coin events): 200 even while it throws", async () => {
    vi.stubEnv("COIN_STORE", "admin");
    for (const type of ["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed"]) {
      const res = await deliver(type, { id: "cs_ad", payment_status: "paid", payment_intent: "pi_x", metadata: { campaignId: "cad1" } });
      expect(res.status, type).toBe(200);
    }
    expect(lookup).not.toHaveBeenCalled();
    expect(adFindFirst).not.toHaveBeenCalled();
  });
});

describe("charge.refund.updated for an ad payment (or any non-coin payment)", () => {
  const adRefundUpdated = (status: string, over: Record<string, unknown> = {}) => ({
    id: "re_ad",
    object: "refund",
    status,
    payment_intent: "pi_ad",
    charge: "ch_ad",
    amount: 4900,
    ...over,
  });

  it("a non-failed refund update is never even looked up (no database, no Stripe)", async () => {
    vi.stubEnv("COIN_STORE", "admin");
    for (const status of ["pending", "succeeded", "canceled", "requires_action"]) {
      expect((await deliver("charge.refund.updated", adRefundUpdated(status))).status, status).toBe(200);
    }
    expect(findFirst).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
    expect(captureError).not.toHaveBeenCalled();
  });

  it("a FAILED ad refund answers 200 with no alert when Stripe's lookup works and says 'not a coin payment'", async () => {
    vi.stubEnv("COIN_STORE", "admin");
    lookup.mockResolvedValue(null);
    expect((await deliver("charge.refund.updated", adRefundUpdated("failed"))).status).toBe(200);
    expect(lookup).toHaveBeenCalledWith("pi_ad");
    expect(captureError).not.toHaveBeenCalled();
  });

  it("a FAILED ad refund answers 200 with no alert when Stripe's lookup throws (the ad table knows the intent), store on or off", async () => {
    for (const value of ["", "admin", "all"]) {
      vi.stubEnv("COIN_STORE", value);
      expect((await deliver("charge.refund.updated", adRefundUpdated("failed"))).status, value).toBe(200);
    }
    expect(captureError).not.toHaveBeenCalled();
  });

  it("a FAILED refund of an unknown payment with the store off answers 200 and does nothing (no Stripe call)", async () => {
    vi.stubEnv("COIN_STORE", "");
    expect((await deliver("charge.refund.updated", adRefundUpdated("failed", { payment_intent: "pi_x", charge: "ch_x" }))).status).toBe(200);
    expect(lookup).not.toHaveBeenCalled();
    expect(captureError).not.toHaveBeenCalled();
  });

  it("a FAILED refund with a null payment_intent and an unknown charge answers 200 quietly (nothing to ask Stripe about)", async () => {
    vi.stubEnv("COIN_STORE", "admin");
    expect((await deliver("charge.refund.updated", adRefundUpdated("failed", { payment_intent: null, charge: "ch_x" }))).status).toBe(200);
    expect(lookup).not.toHaveBeenCalled();
    expect(captureError).not.toHaveBeenCalled();
  });
});
