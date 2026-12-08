import { beforeEach, describe, expect, it, vi } from "vitest";

// The coin store's Stripe branch (src/lib/coin-webhook.ts): which events it takes, and what each one does, with every
// collaborator mocked (no database, no Stripe).

const findUnique = vi.fn<(...a: unknown[]) => Promise<unknown>>();
const findFirst = vi.fn<(...a: unknown[]) => Promise<unknown>>();
const markDisputedPurchaseMismatch = vi.fn<(...a: unknown[]) => Promise<boolean>>(async () => true);
const finalizeCoinRefund = vi.fn<(...a: unknown[]) => Promise<boolean>>(async () => true);
const updateMany = vi.fn<(...a: unknown[]) => Promise<{ count: number }>>(async () => ({ count: 1 }));
const creditCoinPurchase = vi.fn<(...a: unknown[]) => Promise<unknown>>();
const reverseCoinPurchase = vi.fn<(...a: unknown[]) => Promise<unknown>>();
const restoreCoinPurchaseAfterDispute = vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => ({ outcome: "restored" }));
const refundCoinPayment = vi.fn<(...a: unknown[]) => Promise<string>>(async () => "refunded");
const coinPurchaseIdForPaymentIntent = vi.fn<(...a: unknown[]) => Promise<string | null>>();
const captureError = vi.fn<(...a: unknown[]) => Promise<void>>(async () => {});

vi.mock("@/lib/prisma", () => ({
  prisma: {
    coinPurchase: {
      findUnique: (...a: unknown[]) => findUnique(...a),
      findFirst: (...a: unknown[]) => findFirst(...a),
      updateMany: (...a: unknown[]) => updateMany(...a),
    },
  },
}));
vi.mock("@/lib/coin-wallet", () => ({
  creditCoinPurchase: (...a: unknown[]) => creditCoinPurchase(...a),
  finalizeCoinRefund: (...a: unknown[]) => finalizeCoinRefund(...a),
  markDisputedPurchaseMismatch: (...a: unknown[]) => markDisputedPurchaseMismatch(...a),
}));
vi.mock("@/lib/coin-reversal", () => ({
  reverseCoinPurchase: (...a: unknown[]) => reverseCoinPurchase(...a),
  restoreCoinPurchaseAfterDispute: (...a: unknown[]) => restoreCoinPurchaseAfterDispute(...a),
}));
vi.mock("@/lib/stripe", () => ({
  refundCoinPayment: (...a: unknown[]) => refundCoinPayment(...a),
  coinPurchaseIdForPaymentIntent: (...a: unknown[]) => coinPurchaseIdForPaymentIntent(...a),
}));
vi.mock("@/lib/error-tracking", () => ({ captureError: (...a: unknown[]) => captureError(...a) }));

import type Stripe from "stripe";
import { handleCoinStripeEvent, routeStripeEvent } from "@/lib/coin-webhook";

const purchase = { id: "cp1", stripeSessionId: "cs_1", amountMinor: 999, currency: "usd", status: "PENDING" };
const paidSession = {
  id: "cs_1",
  payment_status: "paid",
  amount_total: 999,
  amount_subtotal: 999,
  currency: "usd",
  payment_intent: "pi_1",
  total_details: { amount_tax: 0, amount_discount: 0 },
  metadata: { kind: "coin_pack", coinPurchaseId: "cp1" },
};
const event = (type: string, object: Record<string, unknown>) => ({ id: "evt_1", type, data: { object } }) as unknown as Stripe.Event;
const checkout = (type: string, over: Record<string, unknown> = {}) => event(type, { ...paidSession, ...over });

beforeEach(() => {
  vi.unstubAllEnvs();
  for (const m of [findUnique, findFirst, finalizeCoinRefund, markDisputedPurchaseMismatch, updateMany, creditCoinPurchase, reverseCoinPurchase, restoreCoinPurchaseAfterDispute, refundCoinPayment, coinPurchaseIdForPaymentIntent, captureError]) m.mockClear();
  findUnique.mockImplementation(async () => ({ ...purchase }));
  findFirst.mockResolvedValue(null);
  finalizeCoinRefund.mockResolvedValue(true);
  refundCoinPayment.mockResolvedValue("refunded");
  vi.stubEnv("COIN_STORE", "admin");
  creditCoinPurchase.mockResolvedValue({ outcome: "credited", balance: 1, coins: 1 });
  reverseCoinPurchase.mockResolvedValue({ outcome: "applied", clawedBack: 1, shortfall: 0, status: "REFUNDED", locked: false });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("routeStripeEvent", () => {
  it("sends a Checkout event to the coins only when its metadata says coin_pack", () => {
    for (const type of ["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed"]) {
      expect(routeStripeEvent(checkout(type)), type).toBe("coin_checkout");
    }
  });

  it("leaves ad Checkout events (campaignId metadata) and metadata-less ones alone", () => {
    for (const type of ["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed"]) {
      expect(routeStripeEvent(event(type, { metadata: { campaignId: "cad1" } })), type).toBe("other");
      expect(routeStripeEvent(event(type, { metadata: {} })), type).toBe("other");
      expect(routeStripeEvent(event(type, { metadata: null })), type).toBe("other");
      expect(routeStripeEvent(event(type, {})), type).toBe("other");
    }
  });

  it("takes the three charge / dispute events, and ignores everything else Stripe sends", () => {
    for (const type of ["charge.refunded", "charge.dispute.created", "charge.dispute.closed"]) expect(routeStripeEvent(event(type, {})), type).toBe("coin_charge");
    for (const type of ["payment_intent.succeeded", "charge.succeeded", "charge.dispute.funds_withdrawn", "checkout.session.expired", "invoice.paid"]) {
      expect(routeStripeEvent(event(type, { metadata: { kind: "coin_pack" } })), type).toBe("other");
    }
  });
});

describe("checkout events", () => {
  it("credits a paid session, for exactly this purchase, session and payment intent", async () => {
    await handleCoinStripeEvent(checkout("checkout.session.completed"), "coin_checkout");
    expect(creditCoinPurchase).toHaveBeenCalledWith({ purchaseId: "cp1", sessionId: "cs_1", paymentIntentId: "pi_1", now: expect.any(Date) });
  });

  it("credits on async_payment_succeeded, and nothing on an unpaid completed (delayed method)", async () => {
    await handleCoinStripeEvent(checkout("checkout.session.completed", { payment_status: "unpaid" }), "coin_checkout");
    expect(creditCoinPurchase).not.toHaveBeenCalled();
    await handleCoinStripeEvent(checkout("checkout.session.async_payment_succeeded"), "coin_checkout");
    expect(creditCoinPurchase).toHaveBeenCalledTimes(1);
  });

  it("hands every duplicate delivery to the (idempotent) credit, which decides", async () => {
    creditCoinPurchase.mockResolvedValue({ outcome: "already_done" });
    await handleCoinStripeEvent(checkout("checkout.session.completed"), "coin_checkout");
    await handleCoinStripeEvent(checkout("checkout.session.completed"), "coin_checkout");
    expect(creditCoinPurchase).toHaveBeenCalledTimes(2);
    expect(refundCoinPayment).not.toHaveBeenCalled();
    expect(captureError).not.toHaveBeenCalled();
  });

  it("marks a failed delayed payment FAILED (guarded on PENDING and the session)", async () => {
    await handleCoinStripeEvent(checkout("checkout.session.async_payment_failed", { payment_status: "unpaid" }), "coin_checkout");
    expect(updateMany).toHaveBeenCalledWith({ where: { id: "cp1", status: "PENDING", stripeSessionId: "cs_1" }, data: { status: "FAILED" } });
    expect(creditCoinPurchase).not.toHaveBeenCalled();
  });

  it("marks a mismatch (wrong amount) MISMATCH, never credits it, and reports it", async () => {
    await handleCoinStripeEvent(checkout("checkout.session.completed", { amount_total: 100, amount_subtotal: 100 }), "coin_checkout");
    expect(creditCoinPurchase).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledWith({ where: { id: "cp1", status: "PENDING" }, data: { status: "MISMATCH" } });
    expect(captureError).toHaveBeenCalledTimes(1);
  });

  it("reports an event for a purchase we don't have, crediting nothing", async () => {
    findUnique.mockResolvedValue(null);
    await handleCoinStripeEvent(checkout("checkout.session.completed"), "coin_checkout");
    expect(creditCoinPurchase).not.toHaveBeenCalled();
    expect(captureError).toHaveBeenCalledTimes(1);
  });

  it("records a session id that the event beat to the database, rather than reading the gap as a mismatch", async () => {
    findUnique.mockResolvedValue({ ...purchase, stripeSessionId: null });
    await handleCoinStripeEvent(checkout("checkout.session.completed"), "coin_checkout");
    expect(updateMany).toHaveBeenCalledWith({ where: { id: "cp1", status: "PENDING", stripeSessionId: null }, data: { stripeSessionId: "cs_1" } });
    expect(creditCoinPurchase).toHaveBeenCalledTimes(1);
  });

  it("refunds the money (idempotently, by purchase) and only then finishes the purchase when a credit would break the balance cap, or the account is gone", async () => {
    for (const outcome of ["cap_exceeded", "no_user"]) {
      refundCoinPayment.mockClear();
      finalizeCoinRefund.mockClear();
      creditCoinPurchase.mockResolvedValue({ outcome, paymentIntentId: "pi_1" });
      await handleCoinStripeEvent(checkout("checkout.session.completed"), "coin_checkout");
      expect(refundCoinPayment).toHaveBeenCalledWith("pi_1", "cp1");
      expect(finalizeCoinRefund).toHaveBeenCalledWith("cp1", expect.any(Date));
    }
  });

  it("FAILS (so the route answers 5xx and Stripe retries) when that refund fails, leaving the purchase REFUND_PENDING", async () => {
    creditCoinPurchase.mockResolvedValue({ outcome: "cap_exceeded", paymentIntentId: "pi_1" });
    refundCoinPayment.mockResolvedValue("failed");
    await expect(handleCoinStripeEvent(checkout("checkout.session.completed"), "coin_checkout")).rejects.toThrow(/refund failed/);
    expect(finalizeCoinRefund).not.toHaveBeenCalled();
  });

  it("FAILS when the money is owed back but there is no payment intent to refund", async () => {
    creditCoinPurchase.mockResolvedValue({ outcome: "no_user", paymentIntentId: null });
    await expect(handleCoinStripeEvent(checkout("checkout.session.completed", { payment_intent: null }), "coin_checkout")).rejects.toThrow(/no payment intent/);
    expect(refundCoinPayment).not.toHaveBeenCalled();
    expect(finalizeCoinRefund).not.toHaveBeenCalled();
  });

  it("a redelivery for a purchase already REFUND_PENDING retries the refund and finishes it, and never credits", async () => {
    findUnique.mockResolvedValue({ ...purchase, status: "REFUND_PENDING", stripePaymentIntentId: "pi_1" });
    await handleCoinStripeEvent(checkout("checkout.session.completed"), "coin_checkout");
    expect(creditCoinPurchase).not.toHaveBeenCalled();
    expect(refundCoinPayment).toHaveBeenCalledWith("pi_1", "cp1");
    expect(finalizeCoinRefund).toHaveBeenCalledTimes(1);
    // and it keeps failing (5xx) while Stripe keeps refusing
    refundCoinPayment.mockResolvedValue("failed");
    await expect(handleCoinStripeEvent(checkout("checkout.session.completed"), "coin_checkout")).rejects.toThrow();
  });
});

describe("charge events", () => {
  const charge = (over = {}) => event("charge.refunded", { id: "ch_1", payment_intent: "pi_1", amount: 999, amount_refunded: 999, ...over });

  it("takes the coins back for a refund of a coin payment it knows by payment intent", async () => {
    findFirst.mockResolvedValue({ id: "cp1" });
    await handleCoinStripeEvent(charge(), "coin_charge");
    expect(reverseCoinPurchase).toHaveBeenCalledWith(
      expect.objectContaining({ purchaseId: "cp1", kind: "refund", refundedMinor: 999, capturedMinor: 999, actor: "stripe-webhook", chargeId: "ch_1" }),
    );
    expect(coinPurchaseIdForPaymentIntent).not.toHaveBeenCalled();
  });

  it("looks our own rows up by payment intent OR charge id before asking Stripe anything", async () => {
    findFirst.mockResolvedValue({ id: "cp1" });
    await handleCoinStripeEvent(charge(), "coin_charge");
    expect(findFirst).toHaveBeenCalledWith({ where: { OR: [{ stripePaymentIntentId: "pi_1" }, { stripeChargeId: "ch_1" }] }, select: { id: true } });
  });

  it("finds a purchase whose payment intent isn't stored yet by the intent's metadata (a refund before the credit)", async () => {
    coinPurchaseIdForPaymentIntent.mockResolvedValue("cp1");
    await handleCoinStripeEvent(charge(), "coin_charge");
    expect(reverseCoinPurchase).toHaveBeenCalledWith(expect.objectContaining({ purchaseId: "cp1" }));
  });

  it("ignores a refund that isn't a coin payment (an ad's)", async () => {
    coinPurchaseIdForPaymentIntent.mockResolvedValue(null);
    await handleCoinStripeEvent(charge(), "coin_charge");
    expect(reverseCoinPurchase).not.toHaveBeenCalled();
  });

  it("lets Stripe retry (throws) a partial refund that arrived before its credit", async () => {
    findFirst.mockResolvedValue({ id: "cp1" });
    reverseCoinPurchase.mockResolvedValue({ outcome: "retry_later" });
    await expect(handleCoinStripeEvent(charge(), "coin_charge")).rejects.toThrow();
  });

  it("swallows a failing Stripe lookup for a payment we hold no row for (an ad's refund must still answer 200)", async () => {
    coinPurchaseIdForPaymentIntent.mockRejectedValue(new Error("stripe down"));
    await expect(handleCoinStripeEvent(charge(), "coin_charge")).resolves.toBeUndefined();
    for (const type of ["charge.dispute.created", "charge.dispute.closed"]) {
      await expect(handleCoinStripeEvent(event(type, { id: "dp_1", charge: "ch_1", payment_intent: "pi_1", status: "won" }), "coin_charge")).resolves.toBeUndefined();
    }
    expect(reverseCoinPurchase).not.toHaveBeenCalled();
    expect(restoreCoinPurchaseAfterDispute).not.toHaveBeenCalled();
  });

  it("makes no Stripe call at all when the store is off and we hold no row", async () => {
    vi.stubEnv("COIN_STORE", "");
    await handleCoinStripeEvent(charge(), "coin_charge");
    await handleCoinStripeEvent(event("charge.dispute.created", { id: "dp_1", charge: "ch_1", payment_intent: "pi_1" }), "coin_charge");
    expect(coinPurchaseIdForPaymentIntent).not.toHaveBeenCalled();
    expect(reverseCoinPurchase).not.toHaveBeenCalled();
  });

  it("still handles a coin refund we hold a row for when the store has since been switched off (no Stripe call needed)", async () => {
    vi.stubEnv("COIN_STORE", "");
    findFirst.mockResolvedValue({ id: "cp1" });
    await handleCoinStripeEvent(charge(), "coin_charge");
    expect(reverseCoinPurchase).toHaveBeenCalledTimes(1);
    expect(coinPurchaseIdForPaymentIntent).not.toHaveBeenCalled();
  });

  it("reports a refund whose coins were already spent", async () => {
    findFirst.mockResolvedValue({ id: "cp1" });
    reverseCoinPurchase.mockResolvedValue({ outcome: "applied", clawedBack: 0, shortfall: 50, status: "REFUNDED", locked: false });
    await handleCoinStripeEvent(charge(), "coin_charge");
    expect(captureError).toHaveBeenCalledTimes(1);
  });

  it("claws back and holds on a dispute, and restores the coins when it is won", async () => {
    findFirst.mockResolvedValue({ id: "cp1" });
    restoreCoinPurchaseAfterDispute.mockResolvedValue({ outcome: "restored", coins: 5, forgone: 0, unlocked: false });
    const dispute = (type: string, status: string) => event(type, { id: "dp_1", charge: "ch_1", payment_intent: "pi_1", status });
    await handleCoinStripeEvent(dispute("charge.dispute.created", "needs_response"), "coin_charge");
    expect(reverseCoinPurchase).toHaveBeenCalledWith(expect.objectContaining({ purchaseId: "cp1", kind: "dispute", chargeId: "ch_1" }));
    await handleCoinStripeEvent(dispute("charge.dispute.closed", "won"), "coin_charge");
    expect(restoreCoinPurchaseAfterDispute).toHaveBeenCalledWith(expect.objectContaining({ purchaseId: "cp1", disputeId: "dp_1" }));
    restoreCoinPurchaseAfterDispute.mockClear();
    await handleCoinStripeEvent(dispute("charge.dispute.closed", "lost"), "coin_charge");
    expect(restoreCoinPurchaseAfterDispute).not.toHaveBeenCalled();
    expect(captureError).toHaveBeenCalled();
  });

  const won = () => event("charge.dispute.closed", { id: "dp_1", charge: "ch_1", payment_intent: "pi_1", status: "won", amount: 999, currency: "usd" });
  const creditNeeded = {
    outcome: "credit_needed",
    sessionId: "cs_1",
    paymentIntentId: "pi_1",
    purchase: { packId: "pack_1100", coins: 1100, bonusCoins: 100, amountMinor: 999, currency: "usd" },
  };

  it("a dispute won on a purchase that was never credited credits it (reopen + credit in one call), and refunds if the credit is refused", async () => {
    findFirst.mockResolvedValue({ id: "cp1" });
    restoreCoinPurchaseAfterDispute.mockResolvedValue(creditNeeded);
    await handleCoinStripeEvent(won(), "coin_charge");
    expect(creditCoinPurchase).toHaveBeenCalledWith({ purchaseId: "cp1", sessionId: "cs_1", paymentIntentId: "pi_1", now: expect.any(Date), reopenDisputed: true });
    creditCoinPurchase.mockResolvedValue({ outcome: "cap_exceeded", paymentIntentId: "pi_1" });
    await handleCoinStripeEvent(won(), "coin_charge");
    expect(refundCoinPayment).toHaveBeenCalledWith("pi_1", "cp1");
    expect(finalizeCoinRefund).toHaveBeenCalledTimes(1);
  });

  it("if that credit throws, the event fails (5xx) and its redelivery credits: nothing was left half done in between", async () => {
    findFirst.mockResolvedValue({ id: "cp1" });
    restoreCoinPurchaseAfterDispute.mockResolvedValue(creditNeeded);
    creditCoinPurchase.mockRejectedValueOnce(new Error("db blip"));
    await expect(handleCoinStripeEvent(won(), "coin_charge")).rejects.toThrow("db blip");
    await handleCoinStripeEvent(won(), "coin_charge");
    expect(creditCoinPurchase).toHaveBeenCalledTimes(2);
    expect(restoreCoinPurchaseAfterDispute).toHaveBeenCalledTimes(2);
  });

  it("a retried won dispute on a REFUND_PENDING purchase re-runs the refund, and keeps failing while Stripe refuses", async () => {
    findFirst.mockResolvedValue({ id: "cp1" });
    restoreCoinPurchaseAfterDispute.mockResolvedValue({ outcome: "refund_pending", paymentIntentId: "pi_1" });
    refundCoinPayment.mockResolvedValueOnce("failed");
    await expect(handleCoinStripeEvent(won(), "coin_charge")).rejects.toThrow(/refund failed/);
    expect(finalizeCoinRefund).not.toHaveBeenCalled();
    await handleCoinStripeEvent(won(), "coin_charge");
    expect(refundCoinPayment).toHaveBeenCalledTimes(2);
    expect(finalizeCoinRefund).toHaveBeenCalledWith("cp1", expect.any(Date));
  });

  it("does NOT credit a won dispute whose purchase or disputed amount doesn't match what we sold: marks it MISMATCH and reports", async () => {
    findFirst.mockResolvedValue({ id: "cp1" });
    restoreCoinPurchaseAfterDispute.mockResolvedValue({ ...creditNeeded, purchase: { ...creditNeeded.purchase, amountMinor: 1 } });
    await handleCoinStripeEvent(won(), "coin_charge");
    restoreCoinPurchaseAfterDispute.mockResolvedValue(creditNeeded);
    await handleCoinStripeEvent(event("charge.dispute.closed", { id: "dp_1", charge: "ch_1", payment_intent: "pi_1", status: "won", amount: 500, currency: "usd" }), "coin_charge");
    expect(creditCoinPurchase).not.toHaveBeenCalled();
    expect(markDisputedPurchaseMismatch).toHaveBeenCalledTimes(2);
    expect(captureError).toHaveBeenCalledTimes(2);
  });

  it("a failing coin-purchase lookup never turns an event that isn't a coin payment into an error", async () => {
    findFirst.mockRejectedValue(new Error("db down"));
    coinPurchaseIdForPaymentIntent.mockResolvedValue(null);
    await expect(handleCoinStripeEvent(event("charge.refunded", { id: "ch_1", payment_intent: "pi_1", amount: 1, amount_refunded: 1 }), "coin_charge")).resolves.toBeUndefined();
    coinPurchaseIdForPaymentIntent.mockRejectedValue(new Error("stripe down"));
    await expect(handleCoinStripeEvent(won(), "coin_charge")).resolves.toBeUndefined();
    vi.stubEnv("COIN_STORE", "");
    await expect(handleCoinStripeEvent(won(), "coin_charge")).resolves.toBeUndefined();
    expect(reverseCoinPurchase).not.toHaveBeenCalled();
  });

  it("but a failing lookup for a payment Stripe says IS a coin payment is rethrown, so the event is retried", async () => {
    findFirst.mockRejectedValue(new Error("db down"));
    coinPurchaseIdForPaymentIntent.mockResolvedValue("cp1");
    await expect(handleCoinStripeEvent(event("charge.refunded", { id: "ch_1", payment_intent: "pi_1", amount: 1, amount_refunded: 1 }), "coin_charge")).rejects.toThrow("db down");
  });

  it("reports coins a won dispute could not restore (balance cap)", async () => {
    findFirst.mockResolvedValue({ id: "cp1" });
    restoreCoinPurchaseAfterDispute.mockResolvedValue({ outcome: "restored", coins: 10, forgone: 90, unlocked: false });
    await handleCoinStripeEvent(event("charge.dispute.closed", { id: "dp_1", charge: "ch_1", payment_intent: "pi_1", status: "won" }), "coin_charge");
    expect(captureError).toHaveBeenCalledTimes(1);
  });
});
