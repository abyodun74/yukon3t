import { beforeEach, describe, expect, it, vi } from "vitest";

// createCoinCheckoutSession (src/lib/stripe.ts): the exact arguments the coin Checkout Session is created with. The Stripe
// SDK is replaced by a fake that records them; nothing reaches Stripe. Pins that must hold whatever the Stripe Dashboard
// says: cards only (a delayed method would complete Checkout unpaid and slip past the duplicate-purchase guard), no
// Adaptive Pricing (another currency would never be credited), no promotion codes, the server's price, quantity 1.

const create = vi.fn<(params: Record<string, unknown>, options?: Record<string, unknown>) => Promise<{ id: string; url: string }>>(async () => ({
  id: "cs_1",
  url: "https://checkout.stripe.test/c/cs_1",
}));

vi.mock("stripe", () => ({
  default: class FakeStripe {
    checkout = { sessions: { create: (p: Record<string, unknown>, o?: Record<string, unknown>) => create(p, o) } };
  },
}));

const { createCoinCheckoutSession } = await import("./stripe");
const { coinPackById } = await import("./coin-packs");

const pack = coinPackById("pack_1100")!;
const args = (taxEnabled: boolean) => ({ purchaseId: "cp1", userId: "u1", customerEmail: "buyer@example.test", pack, taxEnabled });

beforeEach(() => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fake");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://yukon3t.example");
  create.mockClear();
});

describe("createCoinCheckoutSession", () => {
  it.each([false, true])("takes cards only and switches Adaptive Pricing off (tax %s)", async (taxEnabled) => {
    expect(await createCoinCheckoutSession(args(taxEnabled))).toEqual({ url: "https://checkout.stripe.test/c/cs_1", sessionId: "cs_1" });
    expect(create).toHaveBeenCalledTimes(1);
    const [params] = create.mock.calls[0];
    expect(params.payment_method_types).toEqual(["card"]);
    expect(params.adaptive_pricing).toEqual({ enabled: false });
  });

  it("is a one-off USD payment of exactly the server's pack, quantity 1, no promotion codes, tagged with the purchase", async () => {
    await createCoinCheckoutSession(args(false));
    const [params, options] = create.mock.calls[0];
    expect(params.mode).toBe("payment");
    expect(params).not.toHaveProperty("allow_promotion_codes");
    expect(params).not.toHaveProperty("discounts");
    expect(params).not.toHaveProperty("automatic_tax");
    expect(params.line_items).toEqual([
      {
        price_data: {
          currency: "usd",
          unit_amount: 999,
          product_data: { name: "1,100 Y3T Coins", description: "Includes 100 bonus coins" },
        },
        quantity: 1,
      },
    ]);
    const metadata = { kind: "coin_pack", coinPurchaseId: "cp1", userId: "u1", packId: "pack_1100" };
    expect(params.metadata).toEqual(metadata);
    expect(params.payment_intent_data).toEqual({ metadata });
    expect(params.client_reference_id).toBe("cp1");
    expect(params.customer_email).toBe("buyer@example.test");
    expect(params.success_url).toBe("https://yukon3t.example/coins/success?p=cp1");
    expect(params.cancel_url).toBe("https://yukon3t.example/coins?canceled=1");
    expect(options).toEqual({ idempotencyKey: "coin-checkout:cp1" });
  });

  it("with Stripe Tax on, adds automatic tax and the tax code but keeps the card-only and currency pins", async () => {
    await createCoinCheckoutSession(args(true));
    const [params] = create.mock.calls[0];
    expect(params.automatic_tax).toEqual({ enabled: true });
    const line = (params.line_items as Array<{ price_data: Record<string, unknown> }>)[0];
    expect(line.price_data).toMatchObject({ currency: "usd", unit_amount: 999, tax_behavior: expect.any(String) });
    expect(params.payment_method_types).toEqual(["card"]);
    expect(params.adaptive_pricing).toEqual({ enabled: false });
  });
});
