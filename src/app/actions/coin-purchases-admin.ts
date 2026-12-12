"use server";

import { redirect, RedirectType } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { captureError } from "@/lib/error-tracking";
import { refundCoinPayment } from "@/lib/stripe";
import { finalizeCoinRefund } from "@/lib/coin-wallet";
import { clawbackShortfall, clearCoinStoreLock, reverseCoinPurchase } from "@/lib/coin-reversal";
import { closeStaleCoinPurchases, COIN_STALE_MAX_LIMIT, type CoinStaleSweepResult } from "@/lib/coin-stale";
import { reconcilePendingCoinPurchases, type CoinReconcileResult } from "@/lib/coin-reconcile";

// Admin tools for coin purchases (/admin/coin-purchases). Refunds are admin-initiated only (owner decision: every sale is
// final except where the law requires, so a refund is a decision, never a button a buyer has). Each action re-checks
// requireAdmin, takes only ids, and every money or coin movement is written to the ledger and the audit log by
// src/lib/coin-reversal.ts under the admin's id. None of them revokes a gift: the coins a refunded purchase paid for may
// already be in a delivered gift, which stays; use the report flow (revokeGiftSend) if a gift itself must go.

const idSchema = z.string().min(1).max(64);
const BACK = "/admin/coin-purchases";

function done(query: string): never {
  revalidatePath(BACK);
  redirect(`${BACK}?${query}`, RedirectType.replace);
}

/** Refunds a PAID, DISPUTED or REFUND_PENDING coin purchase in full at Stripe, then takes the coins back right away (a REFUND_PENDING one never had any) (the webhook's later event changes nothing). */
export async function adminRefundCoinPurchase(formData: FormData) {
  const admin = await requireAdmin();
  const id = idSchema.safeParse(formData.get("purchaseId"));
  if (!id.success || formData.get("confirm") !== "on") done("error=invalid");
  const purchase = await prisma.coinPurchase.findUnique({
    where: { id: id.data },
    select: { id: true, status: true, paidAt: true, stripePaymentIntentId: true },
  });
  if (!purchase) done("error=not_found");
  if (!purchase.stripePaymentIntentId) done("error=no_payment");
  // Disputed before it was ever credited: the dispute's outcome decides (a win credits it, a loss leaves it), and Stripe
  // normally refuses to refund a disputed charge. Refunding it by hand here would leave the buyer neither coins nor a clear state.
  if (purchase.status === "DISPUTED" && !purchase.paidAt) done("error=dispute_pending");
  if (purchase.status !== "PAID" && purchase.status !== "DISPUTED" && purchase.status !== "REFUND_PENDING") done("error=not_refundable");
  const refund = await refundCoinPayment(purchase.stripePaymentIntentId, purchase.id);
  if (refund === "failed") {
    await captureError(new Error("Admin coin refund failed at Stripe"), { where: "adminRefundCoinPurchase", coinPurchaseId: purchase.id });
    done("error=stripe");
  }
  if (purchase.status === "REFUND_PENDING") {
    // Paid but never credited: there are no coins to take back, only the money was owed.
    await finalizeCoinRefund(purchase.id, new Date());
    done("refunded=1");
  }
  const result = await reverseCoinPurchase({ purchaseId: purchase.id, kind: "refund", actor: admin.id, now: new Date() });
  if (result.outcome === "applied" && result.shortfall > 0) done(`refunded=1&shortfall=${result.shortfall}`);
  done("refunded=1");
}

/** Takes what the buyer can cover now toward a recorded shortfall (never more than their balance). */
export async function adminClawbackCoinShortfall(formData: FormData) {
  const admin = await requireAdmin();
  const id = idSchema.safeParse(formData.get("purchaseId"));
  if (!id.success) done("error=invalid");
  const result = await clawbackShortfall({ purchaseId: id.data, actor: admin.id });
  if (result.outcome === "taken") done(`clawed=${result.taken}&remaining=${result.remaining}`);
  done("error=nothing_owed");
}

/** Lifts a coin store lock (a chargeback with spent coins) after the admin has reviewed the account. */
export async function adminClearCoinStoreLock(formData: FormData) {
  const admin = await requireAdmin();
  const id = idSchema.safeParse(formData.get("userId"));
  if (!id.success) done("error=invalid");
  const cleared = await clearCoinStoreLock({ userId: id.data, actor: admin.id });
  done(cleared ? "unlocked=1" : "error=not_locked");
}

/**
 * Closes stale unpaid purchases for every account (PENDING past the Checkout's lifetime; src/lib/coin-stale.ts), oldest
 * first, at most COIN_STALE_MAX_LIMIT per click. A Checkout Stripe says is complete is never closed (reported to Sentry);
 * one Stripe can't answer for is left for a later click. Shows the counts.
 */
export async function closeStaleCoinPurchasesAdmin() {
  await requireAdmin();
  let r: CoinStaleSweepResult | null;
  try {
    r = await closeStaleCoinPurchases({ now: new Date(), limit: COIN_STALE_MAX_LIMIT });
  } catch (err) {
    await captureError(err, { where: "closeStaleCoinPurchasesAdmin" });
    r = null;
  }
  if (!r) done("error=stale_failed");
  done(
    `stale=1&examined=${r.examined}&closed=${r.closed}&paid=${r.leftPaid}&unreachable=${r.leftUnreachable}` +
      `&recent=${r.leftUnknownTooRecent}&changed=${r.leftChanged}`,
  );
}

/**
 * "Check Stripe for unpaid-looking orders": runs the reconciliation check (src/lib/coin-reconcile.ts) for every account and
 * shows the counts. ALERT-ONLY, like the cron: it asks Stripe about PENDING purchases 15 minutes to 7 days old (at most 20
 * per click) and lists the ones paid at Stripe but still PENDING here (purchase id and age; each reported to Sentry once).
 * It never credits, refunds or changes a purchase: crediting stays the webhook's job (redeliver the event from Stripe).
 */
export async function reconcileCoinPurchasesAdmin() {
  await requireAdmin();
  let r: CoinReconcileResult | null;
  try {
    r = await reconcilePendingCoinPurchases({ now: new Date() });
  } catch (err) {
    await captureError(err, { where: "reconcileCoinPurchasesAdmin" });
    r = null;
  }
  if (!r) done("error=reconcile_failed");
  if (r.skipped) done(`reconcile=1&skipped=${r.reason}`);
  // Ids are our own cuids (no buyer details); ages in whole minutes, as of this run.
  const uncredited = r.paidUncredited.map((p) => `${p.id}:${p.ageMinutes}`).join(",");
  done(
    `reconcile=1&checked=${r.checked}&open=${r.open}&expired=${r.expired}&unpaid=${r.unpaidComplete}` +
      `&notfound=${r.notFound}&unreachable=${r.failed}&meanwhile=${r.resolvedMeanwhile}` +
      (uncredited ? `&uncredited=${encodeURIComponent(uncredited)}` : ""),
  );
}
