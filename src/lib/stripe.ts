import Stripe from "stripe";
import { COIN_CHECKOUT_TTL_SECONDS, COIN_PACK_CURRENCY, COIN_TAX_BEHAVIOR, COIN_TAX_CODE } from "@/lib/coin-packs";

// The official SDK, not a raw-fetch integration like daily.ts — webhook
// signature verification (constructEvent) is security-critical and easy to
// get subtly wrong by hand, unlike Daily's two simple REST calls.
export function isPaymentsConfigured() {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

let cachedClient: Stripe | null = null;

function client() {
  if (cachedClient) return cachedClient;
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("not_configured");
  cachedClient = new Stripe(key);
  return cachedClient;
}

/**
 * Hosted Stripe Checkout, not embedded Elements — the browser is fully
 * redirected to checkout.stripe.com and back, so no Stripe.js/publishable
 * key or CSP changes are needed on our side at all.
 */
export async function createAdCheckoutSession({
  campaignId,
  companyName,
  headline,
  priceCents,
  currency,
  contactEmail,
}: {
  campaignId: string;
  companyName: string;
  headline: string;
  priceCents: number;
  currency: string;
  contactEmail: string;
}) {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (!baseUrl) throw new Error("not_configured");

  const session = await client().checkout.sessions.create({
    mode: "payment",
    customer_email: contactEmail,
    line_items: [
      {
        price_data: {
          currency,
          unit_amount: priceCents,
          product_data: {
            name: `YuKon3t ad: ${companyName}`,
            description: headline,
          },
        },
        quantity: 1,
      },
    ],
    // Newer Stripe accounts default to Managed Payments (automatic tax),
    // which requires a product tax_code on every line item unless
    // explicitly opted out — a flat-rate ad placement has no tax
    // categorization to speak of, so this just opts out rather than
    // fabricating a tax code. Not yet in this SDK version's TS types.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    managed_payments: { enabled: false } as any,
    metadata: { campaignId },
    success_url: `${baseUrl}/advertise/success?campaign=${campaignId}`,
    cancel_url: `${baseUrl}/advertise?campaign=${campaignId}&canceled=1`,
  });

  return { url: session.url, sessionId: session.id };
}

export function constructWebhookEvent(payload: string | Buffer, signature: string) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) throw new Error("not_configured");
  return client().webhooks.constructEvent(payload, signature, secret);
}

/** Best-effort — a refund failing (e.g. already refunded) shouldn't block rejecting the campaign itself. */
export async function refundAdPayment(paymentIntentId: string) {
  try {
    await client().refunds.create({ payment_intent: paymentIntentId });
    return true;
  } catch {
    return false;
  }
}

/** Whether Stripe Tax is switched on for coin Checkouts (env STRIPE_TAX_ENABLED = "1" / "true"). Off by default; code works both ways. */
export function isStripeTaxEnabled(): boolean {
  const v = (process.env.STRIPE_TAX_ENABLED ?? "").trim().toLowerCase();
  return v === "1" || v === "true";
}

/**
 * Hosted Stripe Checkout for one coin pack (web coin store). Everything comes from the server's own pack table and the
 * PENDING purchase row created just before; nothing from the browser. The receipt goes to `customerEmail`. No promotion
 * codes (the payment check accepts no discount). With Stripe Tax on, the price is `COIN_TAX_BEHAVIOR` (exclusive by
 * default: tax is added at Checkout) with COIN_TAX_CODE, and Stripe collects the address it needs. The session expires
 * after COIN_CHECKOUT_TTL_SECONDS. Cards only and no Adaptive Pricing (see the comments in the call), whatever the
 * Dashboard's settings are.
 */
export async function createCoinCheckoutSession({
  purchaseId,
  userId,
  customerEmail,
  pack,
  taxEnabled,
}: {
  purchaseId: string;
  userId: string;
  customerEmail: string;
  pack: { id: string; coins: number; bonusCoins: number; webPriceMinor: number };
  taxEnabled: boolean;
}) {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (!baseUrl) throw new Error("not_configured");
  const metadata = { kind: "coin_pack", coinPurchaseId: purchaseId, userId, packId: pack.id };

  const session = await client().checkout.sessions.create(
    {
      mode: "payment",
      customer_email: customerEmail,
      client_reference_id: purchaseId,
      line_items: [
        {
          price_data: {
            currency: COIN_PACK_CURRENCY,
            unit_amount: pack.webPriceMinor,
            product_data: {
              name: `${pack.coins.toLocaleString("en")} Y3T Coins`,
              description: pack.bonusCoins > 0 ? `Includes ${pack.bonusCoins.toLocaleString("en")} bonus coins` : "Y3T Coins",
              ...(taxEnabled ? { tax_code: COIN_TAX_CODE } : {}),
            },
            ...(taxEnabled ? { tax_behavior: COIN_TAX_BEHAVIOR } : {}),
          },
          quantity: 1,
        },
      ],
      ...(taxEnabled ? { automatic_tax: { enabled: true } } : {}),
      // Cards only (Apple Pay and Google Pay are card wallets, so they stay). Pinned here rather than left to the Dashboard's
      // payment method settings: a delayed method (bank debit, vouchers, ...) completes Checkout UNPAID and pays days later,
      // so its purchase would sit PENDING past the duplicate-purchase guard's one-hour window and the buyer could pay twice.
      // A card is paid (or refused) before Checkout completes, so `checkout.session.completed` is the payment.
      payment_method_types: ["card"],
      // USD only, whatever the Dashboard says: Adaptive Pricing would charge in the buyer's currency, and the payment check
      // (coinPaymentVerdict) refuses any currency but the purchase's, so the buyer would pay and get no coins (MISMATCH).
      adaptive_pricing: { enabled: false },
      // Same reason as the ad Checkout: newer accounts default to Managed Payments, which needs a supported tax code.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      managed_payments: { enabled: false } as any,
      metadata,
      payment_intent_data: { metadata },
      expires_at: Math.floor(Date.now() / 1000) + COIN_CHECKOUT_TTL_SECONDS,
      success_url: `${baseUrl}/coins/success?p=${purchaseId}`,
      cancel_url: `${baseUrl}/coins?canceled=1`,
    },
    // A retried call for the same purchase can't make a second session.
    { idempotencyKey: `coin-checkout:${purchaseId}` },
  );
  return { url: session.url, sessionId: session.id };
}

/**
 * Refunds a coin purchase's payment in full (admin-initiated only, or the auto-refund when a credit would break the
 * balance cap). The idempotency key makes a repeat click or a retry refund once. Returns "refunded" | "already_refunded"
 * (Stripe says it was) | "failed" (the caller reports it; never throws).
 */
export async function refundCoinPayment(paymentIntentId: string, purchaseId: string): Promise<"refunded" | "already_refunded" | "failed"> {
  try {
    await client().refunds.create({ payment_intent: paymentIntentId }, { idempotencyKey: `coin-refund:${purchaseId}` });
    return "refunded";
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === "charge_already_refunded") return "already_refunded";
    return "failed";
  }
}

export type CoinCheckoutExpireResult = "expired" | "already_expired" | "already_complete" | "not_found" | "failed";

/**
 * Whether a Stripe error says the object does not exist for this key (`code` "resource_missing", HTTP 404): e.g. a Checkout
 * Session created under another key, mode or account (a sandbox key held before the live one). Only the error's structured
 * `code` and `statusCode` are read, never its message.
 */
function isStripeResourceMissing(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const { code, statusCode } = err as { code?: unknown; statusCode?: unknown };
  return code === "resource_missing" && statusCode === 404;
}

/**
 * Expires a coin Checkout Session so it can never be paid (the buyer cancelled an unpaid purchase, or replaced it with a new
 * one). Never throws. Answers:
 * - "expired": Stripe expired it just now;
 * - "already_expired": it had already expired (its hour ran out, or an earlier cancel already did it);
 * - "already_complete": the buyer finished Checkout (paid, or a delayed method is still paying), so it can't be expired:
 *   the webhook credits it, the caller must change nothing;
 * - "not_found": Stripe says this session does not exist for the current key (the read-back failed with `resource_missing`,
 *   HTTP 404): it was created under another key, mode or account (e.g. a sandbox key), so it can never be paid through this
 *   one. Only the stale-purchase sweep (src/lib/coin-stale.ts) acts on it, and only for rows older than a day; every other
 *   caller treats it like "failed";
 * - "failed": anything else (network, auth, still open after an error): nothing is known, retry later.
 * Stripe has no stable error code for "this session is not open", so after ANY error from the expire call the session
 * itself is read back and its `status` decides; an error message is never parsed, and nothing from an error (which can
 * carry request details) is returned or logged here.
 */
export async function expireCoinCheckoutSession(sessionId: string): Promise<CoinCheckoutExpireResult> {
  let stripe: Stripe;
  try {
    stripe = client();
  } catch {
    return "failed";
  }
  try {
    const session = await stripe.checkout.sessions.expire(sessionId);
    if (session.status === "expired") return "expired";
    if (session.status === "complete") return "already_complete";
    return "failed";
  } catch {
    // Refused (the session isn't open) or not answered (network, rate limit, a lost response to an expire that did
    // happen): read the session back and let its status decide. Still open, or unreadable, is "failed".
    try {
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      if (session.status === "expired") return "already_expired";
      if (session.status === "complete") return "already_complete";
      return "failed";
    } catch (readErr) {
      return isStripeResourceMissing(readErr) ? "not_found" : "failed";
    }
  }
}

export type CoinCheckoutStatus = "paid" | "open" | "expired" | "unpaid_complete" | "not_found" | "failed";

/**
 * Reads a coin Checkout Session's state, READ-ONLY (it never expires, refunds or changes anything). For the reconciliation
 * check (src/lib/coin-reconcile.ts). Never throws. Answers:
 * - "paid": `status === "complete"` AND `payment_status === "paid"` (and only then);
 * - "unpaid_complete": complete but not paid (a delayed method still paying, or no payment required);
 * - "open" / "expired": the session's own status;
 * - "not_found": Stripe says it does not exist for this key (`resource_missing` + HTTP 404, as expireCoinCheckoutSession);
 * - "failed": anything else (network, auth, an unknown status): nothing is known.
 * Nothing from an error (which can carry request details) is returned or logged here.
 */
export async function retrieveCoinCheckoutStatus(sessionId: string): Promise<CoinCheckoutStatus> {
  let stripe: Stripe;
  try {
    stripe = client();
  } catch {
    return "failed";
  }
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.status === "complete") return session.payment_status === "paid" ? "paid" : "unpaid_complete";
    if (session.status === "open") return "open";
    if (session.status === "expired") return "expired";
    return "failed";
  } catch (err) {
    return isStripeResourceMissing(err) ? "not_found" : "failed";
  }
}

/**
 * The coin purchase id a payment intent belongs to, from the metadata set at Checkout (null: not a coin payment, e.g. an
 * ad). THROWS when Stripe can't be reached; the webhook's caller (purchaseIdForCharge in coin-webhook.ts) catches that and,
 * unless our ad table knows the intent (an ad's event: still 200), asks Stripe to redeliver the event (5xx).
 */
export async function coinPurchaseIdForPaymentIntent(paymentIntentId: string): Promise<string | null> {
  const pi = await client().paymentIntents.retrieve(paymentIntentId);
  return pi.metadata?.kind === "coin_pack" ? (pi.metadata.coinPurchaseId ?? null) : null;
}
