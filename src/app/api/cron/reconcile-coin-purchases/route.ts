import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cron-auth";
import { captureError } from "@/lib/error-tracking";
import { reconcilePendingCoinPurchases } from "@/lib/coin-reconcile";

export const maxDuration = 60;

/**
 * Web coin store reconciliation check (src/lib/coin-reconcile.ts): asks Stripe about PENDING coin purchases 15 minutes to
 * 7 days old and reports to Sentry any that are paid there but still PENDING here (a missing webhook). ALERT-ONLY: it never
 * credits, refunds or changes a purchase. Answers `{ skipped: true }` with no Stripe call while COIN_STORE is off, without
 * STRIPE_SECRET_KEY, or with nothing pending. Every 10 minutes via netlify/functions/reconcile-coin-purchases.mts (on
 * Vercel nothing schedules it, like every cron here). Bounded (at most 20 Stripe reads per run).
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const result = await reconcilePendingCoinPurchases({ now: new Date() });
    if (result.skipped) return NextResponse.json({ error: null, skipped: true, reason: result.reason });
    const { paidUncredited, ...counts } = result;
    return NextResponse.json({ error: null, ...counts, paidUncredited: paidUncredited.length });
  } catch (err) {
    console.error("[reconcile-coin-purchases] run failed");
    await captureError(err, { action: "reconcile-coin-purchases cron" });
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
