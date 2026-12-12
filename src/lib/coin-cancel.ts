import { prisma } from "@/lib/prisma";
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
    if (expired === "failed") return "failed";
    // "expired" / "already_expired": the session can never be paid now, so the row may be closed.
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
