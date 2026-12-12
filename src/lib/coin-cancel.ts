import { prisma } from "@/lib/prisma";
import { captureError } from "@/lib/error-tracking";
import { expireCoinCheckoutSession } from "@/lib/stripe";
import { COIN_OPEN_PURCHASE_SELECT, openCoinPurchaseWhere, type CoinOpenPurchase } from "@/lib/coin-checkout";

// Web coin store: cancelling an UNPAID purchase (the buyer's "Cancel this purchase", and the first step of "start a new
// purchase" when one is still open). A cancelled purchase reuses status FAILED (shown as "Not completed"); there is no
// separate status.
//
// Money rule: a purchase with a Stripe session is closed ONLY after Stripe confirms that session can no longer be paid
// (expired now, or already expired). If Stripe says the session is complete, the buyer has paid (or a delayed method is
// still paying): nothing changes here and the webhook credits it as usual. If Stripe can't be reached, nothing changes
// and the caller answers a retryable error. A purchase whose session was never created (no session id) can't be paid,
// so it is closed directly. Every write is a guarded updateMany (still PENDING, same session id), so a concurrent
// webhook, cancel or checkout never gets overwritten. Nothing here touches the wallet or the ledger.

export type CoinCancelOutcome =
  /** Closed now (PENDING -> FAILED). */
  | "cancelled"
  /** It was already closed as FAILED (an earlier cancel, an expired or failed Checkout): nothing to do. */
  | "already_closed"
  /** Stripe says the buyer finished Checkout: it is paid or being paid; nothing changed. */
  | "already_paid"
  /** PAID, REFUNDED, DISPUTED, MISMATCH or REFUND_PENDING: not an unpaid purchase. */
  | "not_cancellable"
  /** No such purchase for this account (someone else's looks exactly the same). */
  | "not_found"
  /** Stripe could not confirm the session is closed: nothing changed, try again. */
  | "failed";

const ROW_SELECT = { userId: true, status: true, stripeSessionId: true } as const;

/** The account's open purchases, newest first (safe fields only; see openCoinPurchaseWhere). */
export async function listOpenCoinPurchases(userId: string, now: Date): Promise<CoinOpenPurchase[]> {
  return prisma.coinPurchase.findMany({
    where: openCoinPurchaseWhere(userId, now),
    orderBy: { createdAt: "desc" },
    take: 5,
    select: COIN_OPEN_PURCHASE_SELECT,
  });
}

/** Cancels one of `userId`'s own unpaid purchases. Never throws for a Stripe problem (answers "failed"); a database error propagates. */
export async function cancelOpenCoinPurchase(purchaseId: string, userId: string): Promise<CoinCancelOutcome> {
  // Two rounds at most: a row closed directly while it had no session id can have had one attached in between (its
  // Checkout was being created); the second round then goes through Stripe.
  for (let round = 0; round < 2; round++) {
    const row = await prisma.coinPurchase.findUnique({ where: { id: purchaseId }, select: ROW_SELECT });
    if (!row || row.userId !== userId) return "not_found";
    if (row.status === "FAILED") return "already_closed";
    if (row.status !== "PENDING") return "not_cancellable";

    if (!row.stripeSessionId) {
      const closed = await prisma.coinPurchase.updateMany({
        where: { id: purchaseId, userId, status: "PENDING", stripeSessionId: null },
        data: { status: "FAILED" },
      });
      if (closed.count === 1) return "cancelled";
      continue;
    }

    const expired = await expireCoinCheckoutSession(row.stripeSessionId);
    if (expired === "already_complete") return "already_paid";
    // Only "expired" / "already_expired" close the row. Anything else, including "not_found" (a session unknown to this
    // key; only the stale-purchase sweep in src/lib/coin-stale.ts closes those, and only after a day), changes nothing.
    if (expired !== "expired" && expired !== "already_expired") return "failed";
    const closed = await prisma.coinPurchase.updateMany({
      where: { id: purchaseId, userId, status: "PENDING", stripeSessionId: row.stripeSessionId },
      data: { status: "FAILED" },
    });
    if (closed.count === 1) return "cancelled";
    // Someone else changed it first (a concurrent cancel, or the webhook's async_payment_failed): read what it is now.
    const now = await prisma.coinPurchase.findUnique({ where: { id: purchaseId }, select: ROW_SELECT });
    if (!now || now.userId !== userId) return "not_found";
    if (now.status === "FAILED") return "already_closed";
    return now.status === "PENDING" ? "failed" : "not_cancellable";
  }
  return "failed";
}

/**
 * Stripe says this purchase's Checkout is complete, yet our row is still PENDING. A card Checkout completes only once it is
 * paid, and its webhook usually credits it within seconds, so this normally means the webhook is late or was missed (an
 * event not enabled on the endpoint, or deliveries failing): the buyer paid and has no coins yet. Reported (ids only) so a
 * person looks, instead of the buyer being told "added automatically" with nobody watching.
 */
export async function reportCoinCompleteButPending(purchaseId: string, where: string): Promise<void> {
  await captureError(new Error("Coin purchase is complete at Stripe but still PENDING here: check the webhook delivered it"), {
    where,
    coinPurchaseId: purchaseId,
  });
}
