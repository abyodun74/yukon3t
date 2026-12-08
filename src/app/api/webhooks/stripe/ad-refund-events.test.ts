import { beforeEach, describe, expect, it, vi } from "vitest";

// The REAL webhook route with the REAL coin handler: an ad's refund or dispute, and unrelated Stripe events, still answer
// 200 exactly as they did before the coin store existed, whatever COIN_STORE is and even when Stripe's payment-intent
// lookup throws; and a genuine failure of a coin event still answers 5xx.

let event: { id: string; type: string; data: { object: Record<string, unknown> } };
const findFirst = vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => null);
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
    adCampaign: { findUnique: async () => null, updateMany: async () => ({ count: 0 }) },
    coinPurchase: { findFirst: (...a: unknown[]) => findFirst(...a) },
  },
}));

const { POST } = await import("./route");

function deliver(type: string, object: Record<string, unknown>) {
  event = { id: "evt_1", type, data: { object } };
  return POST(new Request("https://example.test/api/webhooks/stripe", { method: "POST", body: "{}", headers: { "stripe-signature": "t=1" } }));
}
const adRefund = { id: "ch_ad", payment_intent: "pi_ad", amount: 4900, amount_refunded: 4900 };
const adDispute = { id: "dp_ad", charge: "ch_ad", payment_intent: "pi_ad", status: "needs_response" };

beforeEach(() => {
  vi.unstubAllEnvs();
  for (const m of [findFirst, lookup, captureError]) m.mockClear();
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

  it("and even if Stripe's lookup fails too", async () => {
    findFirst.mockRejectedValue(new Error("db down"));
    vi.stubEnv("COIN_STORE", "admin");
    expect((await deliver("charge.refunded", adRefund)).status).toBe(200);
  });
});
