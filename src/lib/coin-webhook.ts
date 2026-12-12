import type Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { captureError } from "@/lib/error-tracking";
import { coinDisputeCreditVerdict, coinPaymentVerdict, COIN_PAYMENT_EVENTS } from "@/lib/coin-payment";
import { creditCoinPurchase, finalizeCoinRefund, markDisputedPurchaseMismatch } from "@/lib/coin-wallet";
import { recordCoinDisputeLost, restoreCoinPurchaseAfterDispute, reverseCoinPurchase } from "@/lib/coin-reversal";
import { coinPurchaseIdForPaymentIntent, refundCoinPayment } from "@/lib/stripe";
import { coinStoreMode } from "@/lib/coin-store";

// The coin store's half of the Stripe webhook (src/app/api/webhooks/stripe/route.ts). A SEPARATE branch from the ad
// payment one, which this file never touches: a Checkout event belongs to the coins only when its session metadata says
// kind = coin_pack; the charge / dispute events carry no metadata, so those are matched to a purchase by our own rows
// first (stored payment intent or charge id). Only when we have no such row, and the store is switched on, is Stripe asked
// which payment the intent was (an ad's has no coin metadata and is ignored, answering 200 exactly as before the coin store
// existed). If THAT lookup fails, the event is retried (5xx) unless our ad table knows the intent: see purchaseIdForCharge.
//
// Stripe events the owner must enable on the endpoint: checkout.session.completed, checkout.session.async_payment_succeeded,
// checkout.session.async_payment_failed, charge.refunded, charge.dispute.created, charge.dispute.closed, and (alert-only,
// 2026-12-11) charge.refund.updated.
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
  // Alert-only: a refund Stripe later reports as FAILED (see handleRefundUpdated). Writes nothing.
  "charge.refund.updated",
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
  // A purchase closed as FAILED (its buyer cancelled it, which happens only after Stripe confirmed the session expired;
  // its Checkout never started; or a delayed payment failed) should never be paid. If Stripe says one was, the credit
  // below would quietly answer "already done" and the money would sit at Stripe unnoticed: report it loudly instead and
  // change nothing (no credit, no automatic refund); an admin settles it at Stripe.
  if (purchase.status === "FAILED" && verdict === "paid") {
    const detail = { where: "stripe-webhook", eventType: event.type, coinPurchaseId: purchase.id, sessionId: session.id };
    console.error("[stripe-webhook] payment received for a coin purchase closed as FAILED; not credited, needs an admin", detail);
    await captureError(new Error("Stripe payment received for a coin purchase closed as FAILED: not credited, settle by hand"), detail);
    return;
  }
  if (verdict === "awaiting_payment") {
    // Checkout completed but the money hasn't arrived (a delayed method; coin Checkouts take cards only, so this is a
    // backstop). Remember its payment intent on the row (guarded: still PENDING, this session, none recorded yet): the
    // duplicate-purchase guard (openCoinPurchaseWhere) then keeps treating it as open past the Checkout's hour, so the buyer
    // isn't invited to pay a second time while this one is still paying. Nothing is credited here.
    const paymentIntentId = idOf(session.payment_intent);
    if (paymentIntentId && purchase.status === "PENDING") {
      await prisma.coinPurchase.updateMany({
        where: { id: purchase.id, status: "PENDING", stripeSessionId: session.id, stripePaymentIntentId: null },
        data: { stripePaymentIntentId: paymentIntentId },
      });
    }
    return;
  }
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

// Sentry reports for an outage-shaped condition: at most one per kind per 10 minutes per server instance, so a Stripe API
// outage doesn't send one event per webhook delivery (the turnstile.ts pattern). console lines are not throttled.
const REPORT_EVERY_MS = 10 * 60_000;
const lastReportedAt = new Map<string, number>();
async function reportThrottled(kind: string, error: Error, context: Record<string, unknown>): Promise<void> {
  const now = Date.now();
  if (now - (lastReportedAt.get(kind) ?? -Infinity) < REPORT_EVERY_MS) return;
  lastReportedAt.set(kind, now);
  await captureError(error, context);
}

/** Tests only: forgets the throttle above, so each test sees its first report. */
export function resetCoinWebhookReportThrottle(): void {
  lastReportedAt.clear();
}

/** Whether an ad campaign recorded this payment intent (the ad branch writes it when the campaign is paid). Never throws. */
async function isKnownAdPayment(paymentIntentId: string): Promise<boolean> {
  try {
    const campaign = await prisma.adCampaign.findFirst({ where: { stripePaymentIntentId: paymentIntentId }, select: { id: true } });
    return campaign !== null;
  } catch {
    return false;
  }
}

/**
 * The coin purchase a charge or dispute event is about, or null. Our own rows first (stored payment intent, or charge id from
 * an earlier event): no Stripe call at all for those, nor when the store is off and we hold no row (an ad's refund or dispute).
 * Otherwise Stripe is asked which payment the intent was (a refund or dispute can beat its own checkout event). Stripe's
 * answer "not a coin payment" (an ad's, anything else) is null: the event answers 200 exactly as before.
 *
 * If that Stripe lookup THROWS, nothing can tell whether the money was a coin purchase. Answering 200 then would lose a
 * refund or dispute that beat its credit, and the later checkout.session.completed would credit coins for money that went
 * back. So, unless our ad table already knows the intent (an ad's refund or dispute: the ad branch ignores charge events, so
 * it stays a plain 200), this THROWS: the route answers 5xx and Stripe redelivers until the lookup works. Reported to Sentry
 * (ids only, throttled). The same applies when our own lookup failed too.
 */
async function purchaseIdForCharge(eventType: string, paymentIntentId: string | null, chargeId: string | null): Promise<string | null> {
  const or: Array<{ stripePaymentIntentId: string } | { stripeChargeId: string }> = [];
  if (paymentIntentId) or.push({ stripePaymentIntentId: paymentIntentId });
  if (chargeId) or.push({ stripeChargeId: chargeId });
  if (or.length === 0) return null;
  let dbError: unknown = null;
  try {
    const own = await prisma.coinPurchase.findFirst({ where: { OR: or }, select: { id: true } });
    if (own) return own.id;
  } catch (err) {
    // Our own lookup failed, so we can't tell whether this is a coin payment. Ask Stripe (when the store is on) below: a coin
    // payment must be retried (rethrow); an ad's or unrelated event is not ours: answer 200.
    dbError = err;
    console.error("[stripe-webhook] coin purchase lookup failed", { message: err instanceof Error ? err.message : "unknown" });
  }
  if (!paymentIntentId || coinStoreMode() === "off") return null;
  let coinId: string | null;
  try {
    coinId = await coinPurchaseIdForPaymentIntent(paymentIntentId);
  } catch (err) {
    console.error("[stripe-webhook] could not tell whether a payment is a coin purchase", {
      message: err instanceof Error ? err.message : "unknown",
    });
    if (await isKnownAdPayment(paymentIntentId)) return null;
    await reportThrottled("charge_lookup_failed", new Error("Stripe coin charge event: payment lookup failed; asked Stripe to retry"), {
      where: "stripe-webhook",
      eventType,
      paymentIntentId,
      chargeId,
      ownLookupFailed: dbError !== null,
    });
    // A fixed message (nothing from Stripe's error): the route reports and answers 5xx.
    throw new Error("coin_charge_lookup_unavailable");
  }
  if (dbError) {
    if (coinId) throw dbError;
    return null;
  }
  return coinId;
}

export const COIN_REFUND_FAILED_MESSAGE = "Coin refund failed at Stripe: settle manually";
/** Refund ids already reported by this server instance (bounded; Sentry's fingerprint per refund still groups repeats). */
const reportedFailedRefunds = new Set<string>();
const REPORTED_FAILED_REFUNDS_MAX = 5000;

/** Tests only: forgets which failed refunds this instance already reported. */
export function resetCoinRefundFailedMemory(): void {
  reportedFailedRefunds.clear();
}

/**
 * charge.refund.updated (2026-12-11), ALERT-ONLY. A refund can be accepted and later FAIL at Stripe (closed card etc.):
 * the buyer keeps the money although the refund already clawed the coins back here. Only `status === "failed"` matters;
 * every other status (pending, succeeded, canceled, requires_action) returns before any lookup (no database, no Stripe
 * call). A failed one is matched to a purchase exactly like the other charge events (purchaseIdForCharge: our rows by
 * payment intent or charge id first; Stripe only for an unknown payment while the store is on; an ad's or any non-coin
 * payment is null, so the event answers 200 quietly) and, if it is a coin purchase, reported ONCE (per refund id: a
 * per-instance Set plus an explicit Sentry fingerprint), ids only. NOTHING is written: no wallet, ledger, status or audit
 * change (no existing AuditAction honestly means "refund failed"); an admin refunds by hand in the Stripe dashboard.
 */
async function handleRefundUpdated(event: Stripe.Event): Promise<void> {
  const refund = event.data.object as Stripe.Refund;
  if (refund.status !== "failed") return;
  const paymentIntentId = idOf(refund.payment_intent);
  const chargeId = idOf(refund.charge);
  const purchaseId = await purchaseIdForCharge(event.type, paymentIntentId, chargeId);
  if (!purchaseId) return;
  const refundId = typeof refund.id === "string" && refund.id ? refund.id : null;
  const dedupeKey = refundId ?? `${purchaseId}:unknown-refund`;
  if (reportedFailedRefunds.has(dedupeKey)) return;
  if (reportedFailedRefunds.size >= REPORTED_FAILED_REFUNDS_MAX) reportedFailedRefunds.clear();
  reportedFailedRefunds.add(dedupeKey);
  const detail = {
    where: "stripe-webhook",
    eventType: event.type,
    eventId: event.id,
    coinPurchaseId: purchaseId,
    refundId,
    paymentIntentId,
    chargeId,
    amount: typeof refund.amount === "number" ? refund.amount : null,
  };
  console.error("[stripe-webhook] coin refund FAILED at Stripe; nothing changed here, refund by hand in the Stripe dashboard", detail);
  await captureError(new Error(COIN_REFUND_FAILED_MESSAGE), detail, { fingerprint: ["coin-refund-failed", dedupeKey] });
}

async function handleCharge(event: Stripe.Event): Promise<void> {
  const now = new Date();
  if (event.type === "charge.refund.updated") return handleRefundUpdated(event);
  if (event.type === "charge.refunded") {
    const charge = event.data.object as Stripe.Charge;
    const purchaseId = await purchaseIdForCharge(event.type, idOf(charge.payment_intent), charge.id ?? null);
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
  const purchaseId = await purchaseIdForCharge(event.type, idOf(dispute.payment_intent), idOf(dispute.charge));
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
    // Some disputes open already lost (the network allows no response). Record it like a closed lost one (after the
    // clawback above, which is what made it DISPUTED); a failure throws and the retry finds the clawback done.
    if (dispute.status === "lost") {
      await recordCoinDisputeLost({ purchaseId, disputeId: dispute.id, actor: "stripe-webhook", now });
    }
    return;
  }
  // charge.dispute.closed: only a win changes anything (the coins return). A loss keeps the clawback and the lock for an
  // admin and only records that the dispute is over. Everything else, including warning_closed, restores nothing and is
  // reported for an admin: an inquiry that escalates can be closed as warning_closed while Stripe opens a SECOND dispute on
  // the same charge, and the purchase row stores only one dispute state, so restoring here could hand the coins back while
  // that chargeback is still live (and its later loss would claw nothing back from a PAID row).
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
    if (dispute.status === "lost") {
      await recordCoinDisputeLost({ purchaseId, disputeId: dispute.id, actor: "stripe-webhook", now });
    }
    await captureError(new Error("Coin dispute closed without a win: review the purchase"), {
      where: "stripe-webhook",
      coinPurchaseId: purchaseId,
      disputeStatus: dispute.status,
    });
  }
}

/**
 * Whether the configured secret key is a live one (`sk_live_` / `rk_live_`: true), a test one (`sk_test_` / `rk_test_`:
 * false), or unknown (null: unset or another shape, then no mode check is possible).
 */
export function stripeKeyLivemode(key: string | undefined = process.env.STRIPE_SECRET_KEY): boolean | null {
  const k = (key ?? "").trim();
  if (k.startsWith("sk_live_") || k.startsWith("rk_live_")) return true;
  if (k.startsWith("sk_test_") || k.startsWith("rk_test_")) return false;
  return null;
}

/**
 * Why an event must not touch a coin purchase although its signature checked out, or null: it is from the other mode than
 * our key (a TEST event must never credit, refund-claw or dispute anything in a live deployment, and the other way round),
 * or from a connected account (Connect) rather than this account. Defence in depth: each webhook endpoint has its own
 * signing secret, so neither should ever be delivered here.
 */
export function foreignCoinEventReason(event: { livemode?: boolean | null; account?: string | null }): "mode" | "account" | null {
  const keyLive = stripeKeyLivemode();
  if (keyLive !== null && (event.livemode === true) !== keyLive) return "mode";
  if (event.account) return "account";
  return null;
}

/** Handles one coin-store event (route === coin_checkout | coin_charge). Throws on anything transient so Stripe retries. */
export async function handleCoinStripeEvent(event: Stripe.Event, route: StripeEventRoute): Promise<void> {
  const foreign = foreignCoinEventReason(event);
  if (foreign) {
    // Ids only. Answered 200 (a redelivery would be refused the same way); reported so a misconfigured endpoint is seen.
    const detail = { where: "stripe-webhook", eventType: event.type, eventId: event.id, reason: foreign, livemode: event.livemode };
    console.error("[stripe-webhook] coin event from another mode or account; ignored", detail);
    await captureError(new Error("Stripe coin event from another mode or account: ignored"), detail);
    return;
  }
  if (route === "coin_checkout") return handleCheckout(event);
  if (route === "coin_charge") return handleCharge(event);
}
