import type Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { captureError } from "@/lib/error-tracking";
import { coinDisputeCreditVerdict, coinPaymentVerdict, COIN_PAYMENT_EVENTS } from "@/lib/coin-payment";
import { creditCoinPurchase, finalizeCoinRefund, markDisputedPurchaseMismatch } from "@/lib/coin-wallet";
import { restoreCoinPurchaseAfterDispute, reverseCoinPurchase } from "@/lib/coin-reversal";
import { coinPurchaseIdForPaymentIntent, refundCoinPayment } from "@/lib/stripe";
import { coinStoreMode } from "@/lib/coin-store";

// The coin store's half of the Stripe webhook (src/app/api/webhooks/stripe/route.ts). A SEPARATE branch from the ad
// payment one, which this file never touches: a Checkout event belongs to the coins only when its session metadata says
// kind = coin_pack; the charge / dispute events carry no metadata, so those are matched to a purchase by our own rows
// first (stored payment intent or charge id). Only when we have no such row, and the store is switched on, is Stripe asked
// which payment the intent was (an ad's has no coin metadata and is ignored); a failure of THAT lookup is swallowed (logged)
// so an ad's or an unrelated refund / dispute event answers 200 exactly as before the coin store existed.
//
// Stripe events the owner must enable on the endpoint: checkout.session.completed, checkout.session.async_payment_succeeded,
// checkout.session.async_payment_failed, charge.refunded, charge.dispute.created, charge.dispute.closed.
//
// Delivery is at-least-once and unordered, so every step is idempotent and guarded (coin-wallet.ts creditCoinPurchase,
// coin-reversal.ts). A thrown error makes the route answer 5xx and Stripe retries, which is what we want for anything
// transient (database, Stripe API), for a partial refund that arrived before its credit, and for a REFUND we owed but
// could not make: that purchase stays REFUND_PENDING, and the next delivery of ANY checkout event for it (the retry of the
// failed one, or a later async_payment_succeeded) or of a won charge.dispute.closed for it runs the refund again.

export const COIN_CHECKOUT_EVENTS: ReadonlySet<string> = new Set([
  ...COIN_PAYMENT_EVENTS,
  "checkout.session.async_payment_failed",
]);

export const COIN_CHARGE_EVENTS: ReadonlySet<string> = new Set([
  "charge.refunded",
  "charge.dispute.created",
  "charge.dispute.closed",
]);

export type StripeEventRoute = "coin_checkout" | "coin_charge" | "other";

/** Which branch of the webhook an event goes to (pure). Ad events and everything unknown are "other". */
export function routeStripeEvent(event: { type: string; data: { object: unknown } }): StripeEventRoute {
  if (COIN_CHECKOUT_EVENTS.has(event.type)) {
    const metadata = (event.data.object as { metadata?: Record<string, string> | null } | null)?.metadata;
    return metadata?.kind === "coin_pack" ? "coin_checkout" : "other";
  }
  if (COIN_CHARGE_EVENTS.has(event.type)) return "coin_charge";
  return "other";
}

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

/**
 * Gives the money of a paid-but-uncreditable purchase back: the Stripe refund (idempotent by purchase), then REFUND_PENDING
 * -> REFUNDED. If the refund can't be made (Stripe error, or no payment intent to refund) the purchase STAYS
 * REFUND_PENDING (the admin tool and /admin/coin-purchases show it) and this THROWS, so the webhook answers 5xx and Stripe
 * delivers the event again, which comes back here.
 */
async function settleRefundPending(purchaseId: string, paymentIntentId: string | null, reason: string): Promise<void> {
  if (!paymentIntentId) {
    throw new Error(`Coin purchase ${purchaseId} needs a refund (${reason}) but has no payment intent to refund`);
  }
  const refund = await refundCoinPayment(paymentIntentId, purchaseId);
  if (refund === "failed") {
    throw new Error(`Coin purchase ${purchaseId} needs a refund (${reason}) and the Stripe refund failed`);
  }
  await finalizeCoinRefund(purchaseId, new Date());
  await captureError(new Error(`Coin purchase paid but not credited (${reason}); refunded`), {
    where: "stripe-webhook",
    coinPurchaseId: purchaseId,
    reason,
  });
}

/** Credits a purchase and, when the credit is refused (cap, deleted account), refunds the money. Throws if the refund fails. */
async function creditOrRefund(input: { purchaseId: string; sessionId: string; paymentIntentId: string | null; reopenDisputed?: boolean }) {
  const result = await creditCoinPurchase({ ...input, now: new Date() });
  if (result.outcome === "cap_exceeded" || result.outcome === "no_user") {
    await settleRefundPending(input.purchaseId, input.paymentIntentId, result.outcome);
  }
  return result;
}

async function handleCheckout(event: Stripe.Event): Promise<void> {
  const session = event.data.object as Stripe.Checkout.Session;
  const purchaseId = session.metadata?.coinPurchaseId;
  let purchase = purchaseId
    ? await prisma.coinPurchase.findUnique({
        where: { id: purchaseId },
        select: { id: true, stripeSessionId: true, stripePaymentIntentId: true, amountMinor: true, currency: true, status: true },
      })
    : null;
  if (!purchase) {
    // Ids only: no buyer details.
    await captureError(new Error("Stripe coin checkout event has no matching coin purchase"), {
      where: "stripe-webhook",
      eventType: event.type,
      sessionId: session.id,
    });
    return;
  }

  // The session id is written right after the session is created; if this verified event beat that write, record it
  // now (guarded: only while still unset and PENDING) rather than reading the gap as a mismatch.
  if (purchase.stripeSessionId === null && purchase.status === "PENDING") {
    await prisma.coinPurchase.updateMany({
      where: { id: purchase.id, status: "PENDING", stripeSessionId: null },
      data: { stripeSessionId: session.id },
    });
    purchase = { ...purchase, stripeSessionId: session.id };
  }

  // A purchase we already owe a refund on (a first attempt failed): try again, nothing else.
  if (purchase.status === "REFUND_PENDING") {
    if (COIN_PAYMENT_EVENTS.has(event.type)) {
      await settleRefundPending(purchase.id, idOf(session.payment_intent) ?? purchase.stripePaymentIntentId, "retry");
    }
    return;
  }

  if (event.type === "checkout.session.async_payment_failed") {
    await prisma.coinPurchase.updateMany({
      where: { id: purchase.id, status: "PENDING", stripeSessionId: session.id },
      data: { status: "FAILED" },
    });
    return;
  }

  const verdict = coinPaymentVerdict(session, purchase);
  if (verdict === "awaiting_payment") return;
  if (verdict === "mismatch") {
    await prisma.coinPurchase.updateMany({ where: { id: purchase.id, status: "PENDING" }, data: { status: "MISMATCH" } });
    const detail = {
      where: "stripe-webhook",
      eventType: event.type,
      coinPurchaseId: purchase.id,
      sessionId: session.id,
      amountTotal: session.amount_total,
      amountSubtotal: session.amount_subtotal,
      currency: session.currency,
    };
    console.error("[stripe-webhook] coin checkout session does not match its purchase; not credited", detail);
    await captureError(new Error("Stripe checkout session does not match its coin purchase"), detail);
    return;
  }

  await creditOrRefund({ purchaseId: purchase.id, sessionId: session.id, paymentIntentId: idOf(session.payment_intent) });
}

/**
 * The coin purchase a charge or dispute event is about, or null. Our own rows first (stored payment intent, or charge id from
 * an earlier event): no Stripe call at all for those, nor when the store is off and we hold no row (an ad's refund or dispute).
 * Otherwise Stripe is asked which payment the intent was (a refund can beat its own checkout event); that lookup failing is
 * logged and swallowed, never an error for the event.
 */
async function purchaseIdForCharge(paymentIntentId: string | null, chargeId: string | null): Promise<string | null> {
  const or: Array<{ stripePaymentIntentId: string } | { stripeChargeId: string }> = [];
  if (paymentIntentId) or.push({ stripePaymentIntentId: paymentIntentId });
  if (chargeId) or.push({ stripeChargeId: chargeId });
  if (or.length === 0) return null;
  let own: { id: string } | null;
  try {
    own = await prisma.coinPurchase.findFirst({ where: { OR: or }, select: { id: true } });
  } catch (dbError) {
    // Our own lookup failed, so we can't tell whether this is a coin payment. Ask Stripe (when the store is on): a coin
    // payment must be retried (rethrow); an ad's or unrelated event, or no answer at all, is not ours: log, answer 200.
    console.error("[stripe-webhook] coin purchase lookup failed", { message: dbError instanceof Error ? dbError.message : "unknown" });
    if (!paymentIntentId || coinStoreMode() === "off") return null;
    let coinId: string | null = null;
    try {
      coinId = await coinPurchaseIdForPaymentIntent(paymentIntentId);
    } catch {
      return null;
    }
    if (coinId) throw dbError;
    return null;
  }
  if (own) return own.id;
  if (!paymentIntentId || coinStoreMode() === "off") return null;
  try {
    return await coinPurchaseIdForPaymentIntent(paymentIntentId);
  } catch (err) {
    console.error("[stripe-webhook] could not tell whether a payment is a coin purchase; ignoring the event", {
      message: err instanceof Error ? err.message : "unknown",
    });
    return null;
  }
}

async function handleCharge(event: Stripe.Event): Promise<void> {
  const now = new Date();
  if (event.type === "charge.refunded") {
    const charge = event.data.object as Stripe.Charge;
    const purchaseId = await purchaseIdForCharge(idOf(charge.payment_intent), charge.id ?? null);
    if (!purchaseId) return;
    const result = await reverseCoinPurchase({
      purchaseId,
      kind: "refund",
      refundedMinor: charge.amount_refunded,
      capturedMinor: charge.amount,
      actor: "stripe-webhook",
      now,
      chargeId: charge.id,
    });
    if (result.outcome === "retry_later") throw new Error("coin_refund_before_credit");
    if (result.outcome === "applied" && result.shortfall > 0) {
      await captureError(new Error("Coin refund with spent coins: shortfall recorded"), {
        where: "stripe-webhook",
        coinPurchaseId: purchaseId,
        shortfall: result.shortfall,
      });
    }
    return;
  }

  const dispute = event.data.object as Stripe.Dispute;
  const purchaseId = await purchaseIdForCharge(idOf(dispute.payment_intent), idOf(dispute.charge));
  if (!purchaseId) return;
  if (event.type === "charge.dispute.created") {
    const result = await reverseCoinPurchase({
      purchaseId,
      kind: "dispute",
      actor: "stripe-webhook",
      now,
      chargeId: idOf(dispute.charge),
    });
    if (result.outcome === "applied" && (result.shortfall > 0 || result.locked)) {
      await captureError(new Error("Coin chargeback with spent coins: account locked for admin review"), {
        where: "stripe-webhook",
        coinPurchaseId: purchaseId,
        shortfall: result.shortfall,
        locked: result.locked,
      });
    }
    return;
  }
  // charge.dispute.closed: only a win changes anything (the coins return); a loss leaves the clawback and the lock for an admin.
  if (dispute.status === "won") {
    const result = await restoreCoinPurchaseAfterDispute({ purchaseId, disputeId: dispute.id, actor: "stripe-webhook", now });
    if (result.outcome === "credit_needed") {
      // Disputed before it was ever credited and now won: the buyer paid, so credit it now. It never passed the payment
      // check, so first check it is still exactly one of our packs and the disputed charge covers the price.
      if (coinDisputeCreditVerdict(result.purchase, { amount: dispute.amount, currency: dispute.currency }) === "mismatch") {
        await markDisputedPurchaseMismatch(purchaseId);
        await captureError(new Error("Won coin dispute on an uncredited purchase does not match what we sold; not credited"), {
          where: "stripe-webhook",
          coinPurchaseId: purchaseId,
          disputeAmount: dispute.amount,
          currency: dispute.currency,
        });
        return;
      }
      // Reopen and credit in ONE transaction: if it throws, the purchase is still DISPUTED and this event's retry lands here again.
      await creditOrRefund({ purchaseId, sessionId: result.sessionId, paymentIntentId: result.paymentIntentId, reopenDisputed: true });
    } else if (result.outcome === "refund_pending") {
      // Its credit was refused earlier and the refund failed: this retry runs the refund again.
      await settleRefundPending(purchaseId, result.paymentIntentId ?? idOf(dispute.payment_intent), "dispute retry");
    } else if (result.outcome === "restored" && result.forgone > 0) {
      await captureError(new Error("Coin dispute won but part of the coins could not be restored (balance cap)"), {
        where: "stripe-webhook",
        coinPurchaseId: purchaseId,
        forgone: result.forgone,
      });
    }
  } else {
    await captureError(new Error("Coin dispute closed without a win: review the purchase"), {
      where: "stripe-webhook",
      coinPurchaseId: purchaseId,
      disputeStatus: dispute.status,
    });
  }
}

/** Handles one coin-store event (route === coin_checkout | coin_charge). Throws on anything transient so Stripe retries. */
export async function handleCoinStripeEvent(event: Stripe.Event, route: StripeEventRoute): Promise<void> {
  if (route === "coin_checkout") return handleCheckout(event);
  if (route === "coin_charge") return handleCharge(event);
}
