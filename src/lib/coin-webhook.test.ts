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
const recordCoinDisputeLost = vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => ({ outcome: "recorded", shortfall: 0 }));
const adFindFirst = vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => null);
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
    adCampaign: { findFirst: (...a: unknown[]) => adFindFirst(...a) },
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
  recordCoinDisputeLost: (...a: unknown[]) => recordCoinDisputeLost(...a),
}));
vi.mock("@/lib/stripe", () => ({
  refundCoinPayment: (...a: unknown[]) => refundCoinPayment(...a),
  coinPurchaseIdForPaymentIntent: (...a: unknown[]) => coinPurchaseIdForPaymentIntent(...a),
}));
vi.mock("@/lib/error-tracking", () => ({ captureError: (...a: unknown[]) => captureError(...a) }));

import type Stripe from "stripe";
import {
  COIN_REFUND_FAILED_MESSAGE,
  handleCoinStripeEvent,
  resetCoinRefundFailedMemory,
  resetCoinWebhookReportThrottle,
  routeStripeEvent,
  stripeKeyLivemode,
} from "@/lib/coin-webhook";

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
  for (const m of [findUnique, findFirst, finalizeCoinRefund, markDisputedPurchaseMismatch, updateMany, creditCoinPurchase, reverseCoinPurchase, restoreCoinPurchaseAfterDispute, recordCoinDisputeLost, adFindFirst, refundCoinPayment, coinPurchaseIdForPaymentIntent, captureError]) m.mockClear();
  resetCoinWebhookReportThrottle();
  resetCoinRefundFailedMemory();
  adFindFirst.mockResolvedValue(null);
  recordCoinDisputeLost.mockResolvedValue({ outcome: "recorded", shortfall: 0 });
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

  it("takes the four charge / dispute / refund-update events, and ignores everything else Stripe sends", () => {
    for (const type of ["charge.refunded", "charge.dispute.created", "charge.dispute.closed", "charge.refund.updated"]) expect(routeStripeEvent(event(type, {})), type).toBe("coin_charge");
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

  it("a paid event for a purchase closed as FAILED (cancelled) is never credited or dropped silently: it is reported, nothing changes", async () => {
    findUnique.mockResolvedValue({ ...purchase, status: "FAILED" });
    for (const type of ["checkout.session.completed", "checkout.session.async_payment_succeeded"]) {
      await handleCoinStripeEvent(checkout(type), "coin_checkout");
    }
    expect(creditCoinPurchase).not.toHaveBeenCalled();
    expect(refundCoinPayment).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
    expect(captureError).toHaveBeenCalledTimes(2);
    expect(String((captureError.mock.calls[0]?.[0] as Error).message)).toMatch(/closed as FAILED/);
    // An unpaid or failed delayed payment for it stays quiet.
    captureError.mockClear();
    await handleCoinStripeEvent(checkout("checkout.session.completed", { payment_status: "unpaid" }), "coin_checkout");
    await handleCoinStripeEvent(checkout("checkout.session.async_payment_failed", { payment_status: "unpaid" }), "coin_checkout");
    expect(captureError).not.toHaveBeenCalled();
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

  // Changed 2026-12-11 (was: "swallows a failing Stripe lookup ..."): a swallowed lookup lost a refund or dispute that beat
  // its credit, and the later checkout.session.completed then credited coins for money that went back. Now it is retried,
  // except for a payment our ad table knows (an ad's refund / dispute still answers, see the next tests).
  it("FAILS (5xx, Stripe redelivers) when the store is on, we hold no row and Stripe's lookup throws: refund, dispute opened, dispute closed", async () => {
    coinPurchaseIdForPaymentIntent.mockRejectedValue(new Error("stripe down: sk_live_secret cus_123 someone@example.com"));
    const events = [
      charge(),
      event("charge.dispute.created", { id: "dp_1", charge: "ch_1", payment_intent: "pi_1", status: "needs_response" }),
      event("charge.dispute.closed", { id: "dp_1", charge: "ch_1", payment_intent: "pi_1", status: "won" }),
    ];
    for (const e of events) {
      await expect(handleCoinStripeEvent(e, "coin_charge"), e.type).rejects.toThrow("coin_charge_lookup_unavailable");
    }
    expect(adFindFirst).toHaveBeenCalledWith({ where: { stripePaymentIntentId: "pi_1" }, select: { id: true } });
    expect(reverseCoinPurchase).not.toHaveBeenCalled();
    expect(restoreCoinPurchaseAfterDispute).not.toHaveBeenCalled();
    // Reported to Sentry ONCE (throttled) for the three deliveries, ids only: nothing from Stripe's error message.
    expect(captureError).toHaveBeenCalledTimes(1);
    expect(captureError.mock.calls[0]?.[1]).toEqual({
      where: "stripe-webhook",
      eventType: "charge.refunded",
      paymentIntentId: "pi_1",
      chargeId: "ch_1",
      ownLookupFailed: false,
    });
    expect(JSON.stringify(captureError.mock.calls)).not.toMatch(/sk_live|cus_|@example/);
  });

  it("the report throttle lets a new report through after 10 minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-11T10:00:00Z"));
      coinPurchaseIdForPaymentIntent.mockRejectedValue(new Error("stripe down"));
      await handleCoinStripeEvent(charge(), "coin_charge").catch(() => {});
      vi.setSystemTime(new Date("2026-12-11T10:09:59Z"));
      await handleCoinStripeEvent(charge(), "coin_charge").catch(() => {});
      expect(captureError).toHaveBeenCalledTimes(1);
      vi.setSystemTime(new Date("2026-12-11T10:10:00Z"));
      await handleCoinStripeEvent(charge(), "coin_charge").catch(() => {});
      expect(captureError).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("still answers (resolves, no report) for a failing Stripe lookup on a payment our ad table knows: an ad's refund or dispute", async () => {
    coinPurchaseIdForPaymentIntent.mockRejectedValue(new Error("stripe down"));
    adFindFirst.mockResolvedValue({ id: "cad1" });
    await expect(handleCoinStripeEvent(charge(), "coin_charge")).resolves.toBeUndefined();
    for (const type of ["charge.dispute.created", "charge.dispute.closed"]) {
      await expect(handleCoinStripeEvent(event(type, { id: "dp_1", charge: "ch_1", payment_intent: "pi_1", status: "won" }), "coin_charge")).resolves.toBeUndefined();
    }
    expect(reverseCoinPurchase).not.toHaveBeenCalled();
    expect(restoreCoinPurchaseAfterDispute).not.toHaveBeenCalled();
    expect(captureError).not.toHaveBeenCalled();
  });

  it("a failing ad-table lookup can't prove it is an ad: still retried", async () => {
    coinPurchaseIdForPaymentIntent.mockRejectedValue(new Error("stripe down"));
    adFindFirst.mockRejectedValue(new Error("db down"));
    await expect(handleCoinStripeEvent(charge(), "coin_charge")).rejects.toThrow("coin_charge_lookup_unavailable");
  });

  it("a successful lookup is never second-guessed by the ad table, and a charge without a payment intent makes no Stripe call (both unchanged)", async () => {
    coinPurchaseIdForPaymentIntent.mockResolvedValue(null);
    await expect(handleCoinStripeEvent(charge(), "coin_charge")).resolves.toBeUndefined();
    expect(adFindFirst).not.toHaveBeenCalled();
    coinPurchaseIdForPaymentIntent.mockClear();
    await expect(handleCoinStripeEvent(charge({ payment_intent: null }), "coin_charge")).resolves.toBeUndefined();
    expect(coinPurchaseIdForPaymentIntent).not.toHaveBeenCalled();
    expect(captureError).not.toHaveBeenCalled();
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
    // A loss is recorded (so it stops blocking the unlock once its shortfall is recovered) and still reported.
    expect(recordCoinDisputeLost).toHaveBeenCalledWith({ purchaseId: "cp1", disputeId: "dp_1", actor: "stripe-webhook", now: expect.any(Date) });
    expect(captureError).toHaveBeenCalled();
    expect(creditCoinPurchase).not.toHaveBeenCalled();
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

  // warning_closed is deliberately NOT a win: an escalated inquiry can close as warning_closed while Stripe opens a second
  // dispute on the same charge, and the row stores one dispute state, so restoring could hand back coins under a live
  // chargeback. It is left for an admin: no restore, no credit, no unlock, no loss record; reported.
  it("an inquiry closed as warning_closed restores, credits and records nothing, and is reported for an admin (ids only)", async () => {
    findFirst.mockResolvedValue({ id: "cp1" });
    restoreCoinPurchaseAfterDispute.mockResolvedValue(creditNeeded);
    await handleCoinStripeEvent(
      event("charge.dispute.closed", { id: "du_1", charge: "ch_1", payment_intent: "pi_1", status: "warning_closed", amount: 999, currency: "usd" }),
      "coin_charge",
    );
    expect(restoreCoinPurchaseAfterDispute).not.toHaveBeenCalled();
    expect(creditCoinPurchase).not.toHaveBeenCalled();
    expect(recordCoinDisputeLost).not.toHaveBeenCalled();
    expect(refundCoinPayment).not.toHaveBeenCalled();
    expect(captureError).toHaveBeenCalledTimes(1);
    expect((captureError.mock.calls[0]?.[0] as Error).message).toBe("Coin dispute closed without a win: review the purchase");
    expect(captureError.mock.calls[0]?.[1]).toEqual({ where: "stripe-webhook", coinPurchaseId: "cp1", disputeStatus: "warning_closed" });
  });

  it("a still-open status (inquiry or chargeback awaiting a response or under review), prevented or an unknown one restores and records nothing", async () => {
    findFirst.mockResolvedValue({ id: "cp1" });
    for (const status of ["warning_needs_response", "warning_under_review", "needs_response", "under_review", "prevented", "something_new"]) {
      await handleCoinStripeEvent(event("charge.dispute.closed", { id: "dp_1", charge: "ch_1", payment_intent: "pi_1", status }), "coin_charge");
    }
    expect(restoreCoinPurchaseAfterDispute).not.toHaveBeenCalled();
    expect(recordCoinDisputeLost).not.toHaveBeenCalled();
    expect(creditCoinPurchase).not.toHaveBeenCalled();
  });

  it("a dispute that opens already lost is clawed back AND recorded as lost; other opening statuses are not recorded", async () => {
    findFirst.mockResolvedValue({ id: "cp1" });
    await handleCoinStripeEvent(event("charge.dispute.created", { id: "dp_1", charge: "ch_1", payment_intent: "pi_1", status: "lost" }), "coin_charge");
    expect(reverseCoinPurchase).toHaveBeenCalledWith(expect.objectContaining({ purchaseId: "cp1", kind: "dispute" }));
    expect(recordCoinDisputeLost).toHaveBeenCalledWith({ purchaseId: "cp1", disputeId: "dp_1", actor: "stripe-webhook", now: expect.any(Date) });
    recordCoinDisputeLost.mockClear();
    for (const status of ["needs_response", "warning_needs_response"]) {
      await handleCoinStripeEvent(event("charge.dispute.created", { id: "dp_2", charge: "ch_1", payment_intent: "pi_1", status }), "coin_charge");
    }
    expect(recordCoinDisputeLost).not.toHaveBeenCalled();
  });

  it("if recording a loss throws, the event fails (5xx) so Stripe retries", async () => {
    findFirst.mockResolvedValue({ id: "cp1" });
    recordCoinDisputeLost.mockRejectedValueOnce(new Error("db blip"));
    await expect(
      handleCoinStripeEvent(event("charge.dispute.closed", { id: "dp_1", charge: "ch_1", payment_intent: "pi_1", status: "lost" }), "coin_charge"),
    ).rejects.toThrow("db blip");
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
    // Changed 2026-12-11: with Stripe's lookup failing too, only a payment our ad table knows still answers; an unknown one
    // is retried (it could be a coin payment); with the store off nothing is asked at all (below).
    coinPurchaseIdForPaymentIntent.mockRejectedValue(new Error("stripe down"));
    adFindFirst.mockResolvedValue({ id: "cad1" });
    await expect(handleCoinStripeEvent(won(), "coin_charge")).resolves.toBeUndefined();
    adFindFirst.mockResolvedValue(null);
    await expect(handleCoinStripeEvent(won(), "coin_charge")).rejects.toThrow("coin_charge_lookup_unavailable");
    expect((captureError.mock.calls.at(-1)?.[1] as { ownLookupFailed: boolean }).ownLookupFailed).toBe(true);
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

describe("delayed payments (async_payment_*): cards only at Checkout, but the branch still behaves", () => {
  it("an unpaid completed records its payment intent on the PENDING row (guarded), credits nothing; async success then credits once", async () => {
    await handleCoinStripeEvent(checkout("checkout.session.completed", { payment_status: "unpaid" }), "coin_checkout");
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "cp1", status: "PENDING", stripeSessionId: "cs_1", stripePaymentIntentId: null },
      data: { stripePaymentIntentId: "pi_1" },
    });
    expect(creditCoinPurchase).not.toHaveBeenCalled();
    expect(captureError).not.toHaveBeenCalled();

    findUnique.mockResolvedValue({ ...purchase, stripePaymentIntentId: "pi_1" });
    await handleCoinStripeEvent(checkout("checkout.session.async_payment_succeeded"), "coin_checkout");
    expect(creditCoinPurchase).toHaveBeenCalledTimes(1);
    expect(creditCoinPurchase).toHaveBeenCalledWith({ purchaseId: "cp1", sessionId: "cs_1", paymentIntentId: "pi_1", now: expect.any(Date) });
  });

  it("async failure after an unpaid completed closes it FAILED (guarded on PENDING and the session) and credits nothing", async () => {
    findUnique.mockResolvedValue({ ...purchase, stripePaymentIntentId: "pi_1" });
    await handleCoinStripeEvent(checkout("checkout.session.async_payment_failed", { payment_status: "unpaid" }), "coin_checkout");
    expect(updateMany).toHaveBeenCalledWith({ where: { id: "cp1", status: "PENDING", stripeSessionId: "cs_1" }, data: { status: "FAILED" } });
    expect(creditCoinPurchase).not.toHaveBeenCalled();
    expect(refundCoinPayment).not.toHaveBeenCalled();
  });

  it("async success for a purchase already PAID (completed was paid, or a duplicate) goes to the idempotent credit, which decides", async () => {
    creditCoinPurchase.mockResolvedValue({ outcome: "already_done" });
    findUnique.mockResolvedValue({ ...purchase, status: "PAID", stripePaymentIntentId: "pi_1" });
    await handleCoinStripeEvent(checkout("checkout.session.async_payment_succeeded"), "coin_checkout");
    expect(creditCoinPurchase).toHaveBeenCalledTimes(1);
    expect(updateMany).not.toHaveBeenCalled();
    expect(captureError).not.toHaveBeenCalled();
  });

  it("an async success whose amount doesn't match is MISMATCH, never credited", async () => {
    await handleCoinStripeEvent(checkout("checkout.session.async_payment_succeeded", { amount_total: 1, amount_subtotal: 1 }), "coin_checkout");
    expect(creditCoinPurchase).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledWith({ where: { id: "cp1", status: "PENDING" }, data: { status: "MISMATCH" } });
  });

  it("records nothing for an unpaid completed with no payment intent, or on a purchase that is no longer PENDING", async () => {
    await handleCoinStripeEvent(checkout("checkout.session.completed", { payment_status: "unpaid", payment_intent: null }), "coin_checkout");
    for (const status of ["FAILED", "PAID", "MISMATCH", "DISPUTED"]) {
      findUnique.mockResolvedValue({ ...purchase, status });
      await handleCoinStripeEvent(checkout("checkout.session.completed", { payment_status: "unpaid" }), "coin_checkout");
    }
    expect(updateMany).not.toHaveBeenCalled();
    expect(creditCoinPurchase).not.toHaveBeenCalled();
  });

  it("an unpaid completed that doesn't match its purchase is a MISMATCH, not a payment intent to record", async () => {
    await handleCoinStripeEvent(checkout("checkout.session.completed", { payment_status: "unpaid", currency: "eur" }), "coin_checkout");
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany).toHaveBeenCalledWith({ where: { id: "cp1", status: "PENDING" }, data: { status: "MISMATCH" } });
  });
});

describe("events from the other mode (test vs live) or from a connected account", () => {
  const withMode = (e: Stripe.Event, livemode: boolean | undefined, account?: string) =>
    ({ ...e, livemode, ...(account ? { account } : {}) }) as unknown as Stripe.Event;
  const refund = () => event("charge.refunded", { id: "ch_1", payment_intent: "pi_1", amount: 999, amount_refunded: 999 });

  it("stripeKeyLivemode reads the key's mode, and is null when it can't tell", () => {
    expect(stripeKeyLivemode("sk_live_abc")).toBe(true);
    expect(stripeKeyLivemode("rk_live_abc")).toBe(true);
    expect(stripeKeyLivemode("sk_test_abc")).toBe(false);
    expect(stripeKeyLivemode("rk_test_abc")).toBe(false);
    expect(stripeKeyLivemode("")).toBeNull();
    expect(stripeKeyLivemode(undefined)).toBeNull();
    expect(stripeKeyLivemode("pk_live_abc")).toBeNull();
  });

  it("with a LIVE key, a test-mode (or mode-less) paid Checkout never credits and touches nothing; a live one does", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "rk_live_fake");
    for (const livemode of [false, undefined]) {
      for (const type of ["checkout.session.completed", "checkout.session.async_payment_succeeded"]) {
        await handleCoinStripeEvent(withMode(checkout(type), livemode), "coin_checkout");
      }
    }
    expect(findUnique).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
    expect(creditCoinPurchase).not.toHaveBeenCalled();
    expect(captureError).toHaveBeenCalledTimes(4);
    expect(JSON.stringify(captureError.mock.calls)).not.toMatch(/buyer|email|rk_live/i);

    await handleCoinStripeEvent(withMode(checkout("checkout.session.completed"), true), "coin_checkout");
    expect(creditCoinPurchase).toHaveBeenCalledTimes(1);
  });

  it("with a LIVE key, a test-mode refund or dispute never claws back, locks or restores anything", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_fake");
    findFirst.mockResolvedValue({ id: "cp1" });
    await handleCoinStripeEvent(withMode(refund(), false), "coin_charge");
    await handleCoinStripeEvent(withMode(event("charge.dispute.created", { id: "dp_1", charge: "ch_1", payment_intent: "pi_1" }), false), "coin_charge");
    await handleCoinStripeEvent(withMode(event("charge.dispute.closed", { id: "dp_1", charge: "ch_1", payment_intent: "pi_1", status: "won" }), false), "coin_charge");
    expect(findFirst).not.toHaveBeenCalled();
    expect(reverseCoinPurchase).not.toHaveBeenCalled();
    expect(restoreCoinPurchaseAfterDispute).not.toHaveBeenCalled();
    // ...while a live refund is handled.
    await handleCoinStripeEvent(withMode(refund(), true), "coin_charge");
    expect(reverseCoinPurchase).toHaveBeenCalledTimes(1);
  });

  it("with a TEST key, a live-mode event is ignored too (and a test one is handled)", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fake");
    await handleCoinStripeEvent(withMode(checkout("checkout.session.completed"), true), "coin_checkout");
    expect(creditCoinPurchase).not.toHaveBeenCalled();
    await handleCoinStripeEvent(withMode(checkout("checkout.session.completed"), false), "coin_checkout");
    expect(creditCoinPurchase).toHaveBeenCalledTimes(1);
  });

  it("an event from a connected account (Connect) is ignored whatever the mode", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_fake");
    await handleCoinStripeEvent(withMode(checkout("checkout.session.completed"), true, "acct_other"), "coin_checkout");
    findFirst.mockResolvedValue({ id: "cp1" });
    await handleCoinStripeEvent(withMode(refund(), true, "acct_other"), "coin_charge");
    expect(creditCoinPurchase).not.toHaveBeenCalled();
    expect(reverseCoinPurchase).not.toHaveBeenCalled();
    expect(captureError).toHaveBeenCalledTimes(2);
  });
});

describe("charge.refund.updated (alert-only)", () => {
  // The event's data.object is a Refund (stripe-node 22.4.0: id, status, payment_intent, charge, amount).
  const refundUpdated = (status: string | null, over: Record<string, unknown> = {}) =>
    event("charge.refund.updated", { id: "re_1", object: "refund", status, payment_intent: "pi_1", charge: "ch_1", amount: 999, ...over });
  const nothingWritten = () => {
    expect(updateMany).not.toHaveBeenCalled();
    expect(creditCoinPurchase).not.toHaveBeenCalled();
    expect(reverseCoinPurchase).not.toHaveBeenCalled();
    expect(restoreCoinPurchaseAfterDispute).not.toHaveBeenCalled();
    expect(recordCoinDisputeLost).not.toHaveBeenCalled();
    expect(finalizeCoinRefund).not.toHaveBeenCalled();
    expect(markDisputedPurchaseMismatch).not.toHaveBeenCalled();
    expect(refundCoinPayment).not.toHaveBeenCalled();
  };

  it("a FAILED refund of a coin purchase raises ONE loud alert (fixed message, ids only, fingerprint per refund) and writes nothing", async () => {
    findFirst.mockResolvedValue({ id: "cp1" });
    await handleCoinStripeEvent(refundUpdated("failed"), "coin_charge");
    expect(findFirst).toHaveBeenCalledWith({ where: { OR: [{ stripePaymentIntentId: "pi_1" }, { stripeChargeId: "ch_1" }] }, select: { id: true } });
    expect(captureError).toHaveBeenCalledTimes(1);
    const [err, ctx, opts] = captureError.mock.calls[0] as [Error, Record<string, unknown>, unknown];
    expect(err.message).toBe("Coin refund failed at Stripe: settle manually");
    expect(COIN_REFUND_FAILED_MESSAGE).toBe(err.message);
    expect(ctx).toEqual({
      where: "stripe-webhook",
      eventType: "charge.refund.updated",
      eventId: "evt_1",
      coinPurchaseId: "cp1",
      refundId: "re_1",
      paymentIntentId: "pi_1",
      chargeId: "ch_1",
      amount: 999,
    });
    expect(opts).toEqual({ fingerprint: ["coin-refund-failed", "re_1"] });
    expect(coinPurchaseIdForPaymentIntent).not.toHaveBeenCalled();
    nothingWritten();
  });

  it("alerts once per refund id across redeliveries; another failed refund alerts again", async () => {
    findFirst.mockResolvedValue({ id: "cp1" });
    await handleCoinStripeEvent(refundUpdated("failed"), "coin_charge");
    await handleCoinStripeEvent(refundUpdated("failed"), "coin_charge");
    expect(captureError).toHaveBeenCalledTimes(1);
    await handleCoinStripeEvent(refundUpdated("failed", { id: "re_2" }), "coin_charge");
    expect(captureError).toHaveBeenCalledTimes(2);
    nothingWritten();
  });

  it("every other status does nothing at all: no lookup, no Stripe call, no alert, no write", async () => {
    findFirst.mockResolvedValue({ id: "cp1" });
    for (const status of ["pending", "succeeded", "canceled", "requires_action", null]) {
      await expect(handleCoinStripeEvent(refundUpdated(status), "coin_charge"), String(status)).resolves.toBeUndefined();
    }
    expect(findFirst).not.toHaveBeenCalled();
    expect(coinPurchaseIdForPaymentIntent).not.toHaveBeenCalled();
    expect(captureError).not.toHaveBeenCalled();
    nothingWritten();
  });

  it("a payment_intent given as an expanded object or null still works (null falls back to the charge id)", async () => {
    findFirst.mockResolvedValue({ id: "cp1" });
    await handleCoinStripeEvent(refundUpdated("failed", { payment_intent: { id: "pi_obj" } }), "coin_charge");
    expect(findFirst).toHaveBeenLastCalledWith({ where: { OR: [{ stripePaymentIntentId: "pi_obj" }, { stripeChargeId: "ch_1" }] }, select: { id: true } });
    await handleCoinStripeEvent(refundUpdated("failed", { id: "re_3", payment_intent: null }), "coin_charge");
    expect(findFirst).toHaveBeenLastCalledWith({ where: { OR: [{ stripeChargeId: "ch_1" }] }, select: { id: true } });
    // No intent: Stripe is never asked.
    expect(coinPurchaseIdForPaymentIntent).not.toHaveBeenCalled();
    expect(captureError).toHaveBeenCalledTimes(2);
    nothingWritten();
  });

  it("a failed refund of an unknown payment: the store off does nothing (no Stripe call)", async () => {
    vi.stubEnv("COIN_STORE", "");
    await handleCoinStripeEvent(refundUpdated("failed"), "coin_charge");
    expect(coinPurchaseIdForPaymentIntent).not.toHaveBeenCalled();
    expect(captureError).not.toHaveBeenCalled();
    nothingWritten();
  });

  it("a failed refund of a non-coin payment (Stripe: no coin metadata, e.g. an ad) does nothing and resolves", async () => {
    coinPurchaseIdForPaymentIntent.mockResolvedValue(null);
    await expect(handleCoinStripeEvent(refundUpdated("failed"), "coin_charge")).resolves.toBeUndefined();
    expect(coinPurchaseIdForPaymentIntent).toHaveBeenCalledWith("pi_1");
    expect(captureError).not.toHaveBeenCalled();
    nothingWritten();
  });

  it("a failed refund of an ad payment our ad table knows resolves quietly even when Stripe's lookup throws", async () => {
    coinPurchaseIdForPaymentIntent.mockRejectedValue(new Error("stripe down"));
    adFindFirst.mockResolvedValue({ id: "cad1" });
    await expect(handleCoinStripeEvent(refundUpdated("failed"), "coin_charge")).resolves.toBeUndefined();
    expect(captureError).not.toHaveBeenCalled();
    nothingWritten();
  });

  it("a failed refund found through Stripe's metadata (no row by intent yet) still alerts and writes nothing", async () => {
    coinPurchaseIdForPaymentIntent.mockResolvedValue("cp1");
    await handleCoinStripeEvent(refundUpdated("failed"), "coin_charge");
    expect(captureError).toHaveBeenCalledTimes(1);
    expect((captureError.mock.calls[0]?.[1] as Record<string, unknown>).coinPurchaseId).toBe("cp1");
    nothingWritten();
  });
});
