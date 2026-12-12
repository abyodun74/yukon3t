"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { AuthError, requireUser } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { checkRateLimit } from "@/lib/rate-limit";
import { isLikelyNativeAppUserAgent } from "@/lib/ios-app";
import { COIN_PACK_IDS, coinPackById, formatCoinPackPrice } from "@/lib/coin-packs";
import { coinPurchaseRefusal, coinStoreEnabledFor } from "@/lib/coin-store";
import { reserveCoinPurchase, type CoinOpenPurchase } from "@/lib/coin-checkout";
import { cancelOpenCoinPurchase, listOpenCoinPurchases } from "@/lib/coin-cancel";
import { captureError } from "@/lib/error-tracking";
import { createCoinCheckoutSession, expireCoinCheckoutSession, isPaymentsConfigured, isStripeTaxEnabled } from "@/lib/stripe";

// Web coin store: starts a Stripe Checkout for one coin pack. The browser sends ONLY a pack id (and, to replace an open
// purchase, one boolean); the price, the coins and the currency are the server's (src/lib/coin-packs.ts), and coins are
// credited only by the Stripe webhook after the money is confirmed, never by anything this action returns. Order of
// checks: the signed-in member, a best-effort refusal of native-app requests (the apps never show a buy button; this
// backs that up by user agent), the Zod pack id and options, the store switch and who may buy (coinPurchaseRefusal:
// guests, demo, suspended, unverified, locked, under 18, new account), the per-account limiter, then the database limits
// (open purchase, pending, $200 / 24 h, balance cap) and the PENDING row.
// Every refusal answers a plain code; the switch being off or the caller being a guest is one `unavailable`, so the store
// reveals nothing while it is off.
//
// Duplicate-purchase guard: while the account has an OPEN purchase (a Checkout that can still be paid), this answers
// `{ pending }` and creates nothing, unless the caller confirmed with `{ replace: true }`. Then the open purchase(s) are
// cancelled FIRST (Stripe expires the session; src/lib/coin-cancel.ts) and only then is the new one reserved. If an old
// one turns out to be paid already, or Stripe can't confirm it is closed, no new purchase is started, so nobody is charged
// twice. The reservation itself re-checks under the per-account lock, so two taps at once never open two Checkouts.

const packSchema = z.enum(COIN_PACK_IDS);
const optionsSchema = z.object({ replace: z.boolean() }).strict().optional();
const purchaseIdSchema = z.string().min(1).max(64);

/** The open purchase as the buyer sees it (no Stripe ids, no user id). */
export type CoinPendingPurchaseSummary = { id: string; coins: number; price: string; createdAt: string };

function pendingSummary(p: CoinOpenPurchase): CoinPendingPurchaseSummary {
  return { id: p.id, coins: p.coins, price: formatCoinPackPrice(p.amountMinor), createdAt: p.createdAt.toISOString() };
}

export type CoinCheckoutResult =
  | { url: string }
  | { pending: CoinPendingPurchaseSummary }
  | {
      error:
        | "unavailable"
        | "invalid"
        | "demo"
        | "suspended"
        | "unverified"
        | "blocked"
        | "adult_only"
        | "account_too_new"
        | "rate_limited"
        | "too_many_pending"
        | "daily_cap"
        | "balance_cap"
        | "not_configured"
        /** Replacing: the old purchase was paid after all (or is being paid). No new one was started. */
        | "previous_paid"
        /** Replacing: Stripe couldn't confirm the old one is closed. Nothing changed; try again. */
        | "cancel_failed"
        | "failed";
    };

export async function startCoinCheckout(packId: unknown, options?: unknown): Promise<CoinCheckoutResult> {
  let user;
  try {
    user = await requireUser();
  } catch (err) {
    if (err instanceof AuthError) return { error: "unavailable" };
    throw err;
  }
  const userAgent = (await headers()).get("user-agent");
  if (isLikelyNativeAppUserAgent(userAgent)) return { error: "unavailable" };

  const parsed = packSchema.safeParse(packId);
  const pack = parsed.success ? coinPackById(parsed.data) : null;
  if (!pack) return { error: "invalid" };
  const parsedOptions = optionsSchema.safeParse(options);
  if (!parsedOptions.success) return { error: "invalid" };
  const replace = parsedOptions.data?.replace === true;

  const now = new Date();
  const refusal = coinPurchaseRefusal(user, now);
  if (refusal) return { error: refusal === "disabled" || refusal === "guest" ? "unavailable" : refusal };
  if (!isPaymentsConfigured() || !process.env.NEXT_PUBLIC_APP_URL) return { error: "not_configured" };
  if (!(await checkRateLimit("coinCheckout", user.id))) return { error: "rate_limited" };

  if (replace) {
    // Close every open purchase first. Any doubt stops here: nothing new is created.
    for (const open of await listOpenCoinPurchases(user.id, now)) {
      const outcome = await cancelOpenCoinPurchase(open.id, user.id);
      if (outcome === "already_paid") await reportCompleteButPending(open.id, "startCoinCheckout");
      if (outcome === "already_paid" || outcome === "not_cancellable") return { error: "previous_paid" };
      if (outcome === "failed") {
        await captureError(new Error("Coin purchase replace: Stripe could not confirm the old Checkout is closed"), {
          where: "startCoinCheckout",
          coinPurchaseId: open.id,
        });
        return { error: "cancel_failed" };
      }
    }
  }

  const reserved = await reserveCoinPurchase(user.id, pack, now);
  if (reserved.outcome === "open_purchase") return { pending: pendingSummary(reserved.purchase) };
  if (reserved.outcome !== "reserved") return { error: reserved.outcome };

  try {
    const session = await createCoinCheckoutSession({
      purchaseId: reserved.purchaseId,
      userId: user.id,
      customerEmail: user.email,
      pack,
      taxEnabled: isStripeTaxEnabled(),
    });
    if (!session.url) throw new Error("no_checkout_url");
    const attached = await prisma.coinPurchase.updateMany({
      where: { id: reserved.purchaseId, status: "PENDING" },
      data: { stripeSessionId: session.sessionId },
    });
    if (attached.count !== 1) {
      // The row was closed while its session was being created (the buyer cancelled it, or replaced it, from another
      // tab). Never hand out a Checkout whose purchase is closed: expire it (best effort; nobody has its URL) and stop.
      const expired = await expireCoinCheckoutSession(session.sessionId);
      await captureError(new Error("Coin purchase closed before its Checkout was attached; session expired"), {
        where: "startCoinCheckout",
        coinPurchaseId: reserved.purchaseId,
        expire: expired,
      });
      return { error: "failed" };
    }
    return { url: session.url };
  } catch (err) {
    // The row never reached Stripe (or its session is unusable): close it so it doesn't count toward the pending cap.
    await prisma.coinPurchase.updateMany({
      where: { id: reserved.purchaseId, status: "PENDING", stripeSessionId: null },
      data: { status: "FAILED" },
    });
    await captureError(err, { where: "startCoinCheckout", coinPurchaseId: reserved.purchaseId });
    return { error: "failed" };
  }
}

export type CoinCancelResult =
  | { cancelled: true }
  | { error: "unavailable" | "invalid" | "rate_limited" | "not_configured" | "not_found" | "already_paid" | "not_cancellable" | "failed" };

/**
 * Cancels one of the signed-in member's own UNPAID purchases (src/lib/coin-cancel.ts: Stripe expires the Checkout first,
 * and only then is the purchase closed as FAILED). Idempotent: an already-cancelled purchase answers `cancelled` again.
 * Someone else's purchase, or an id that doesn't exist, is the same `not_found`. Who-may-BUY refusals (age, lock,
 * verification) don't apply: cancelling only ever closes an unpaid purchase. The store switch, the guest identity and the
 * native apps are refused as `unavailable`, like buying.
 */
export async function cancelCoinPurchase(purchaseId: unknown): Promise<CoinCancelResult> {
  let user;
  try {
    user = await requireUser();
  } catch (err) {
    if (err instanceof AuthError) return { error: "unavailable" };
    throw err;
  }
  const userAgent = (await headers()).get("user-agent");
  if (isLikelyNativeAppUserAgent(userAgent)) return { error: "unavailable" };

  const parsed = purchaseIdSchema.safeParse(purchaseId);
  if (!parsed.success) return { error: "invalid" };
  if (!coinStoreEnabledFor(user)) return { error: "unavailable" };
  if (!isPaymentsConfigured()) return { error: "not_configured" };
  if (!(await checkRateLimit("coinCancel", user.id))) return { error: "rate_limited" };

  const outcome = await cancelOpenCoinPurchase(parsed.data, user.id);
  switch (outcome) {
    case "cancelled":
    case "already_closed":
      return { cancelled: true };
    case "failed":
      await captureError(new Error("Coin purchase cancel: Stripe could not confirm the Checkout is closed"), {
        where: "cancelCoinPurchase",
        coinPurchaseId: parsed.data,
      });
      return { error: "failed" };
    case "already_paid":
      await reportCompleteButPending(parsed.data, "cancelCoinPurchase");
      return { error: outcome };
    default:
      return { error: outcome };
  }
}

/**
 * Stripe says this purchase's Checkout is complete, yet our row is still PENDING. A card Checkout completes only once it is
 * paid, and its webhook usually credits it within seconds, so this normally means the webhook is late or was missed (an
 * event not enabled on the endpoint, or deliveries failing): the buyer paid and has no coins yet. Reported (ids only) so a
 * person looks, instead of the buyer being told "added automatically" with nobody watching.
 */
async function reportCompleteButPending(purchaseId: string, where: string): Promise<void> {
  await captureError(new Error("Coin purchase is complete at Stripe but still PENDING here: check the webhook delivered it"), {
    where,
    coinPurchaseId: purchaseId,
  });
}
