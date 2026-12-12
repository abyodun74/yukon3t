import { prisma } from "@/lib/prisma";
import { captureError } from "@/lib/error-tracking";
import { isPaymentsConfigured, retrieveCoinCheckoutStatus } from "@/lib/stripe";
import { coinStoreMode } from "@/lib/coin-store";

// Web coin store: RECONCILIATION CHECK for paid-but-uncredited purchases (2026-12-11, no schema change). ALERT-ONLY.
//
// Crediting is the webhook's job (src/lib/coin-webhook.ts). If a webhook never arrives (endpoint misconfigured or down, the
// event not enabled), a paid purchase stays PENDING and nobody knows until the buyer complains. This asks Stripe about
// PENDING purchases that have a Checkout Session and are between COIN_RECONCILE_MIN_AGE_MS (15 min) and
// COIN_RECONCILE_MAX_AGE_MS (7 days) old; a session Stripe reports complete AND paid whose row is still PENDING is reported
// to Sentry ("paid but not credited"). It NEVER credits coins, refunds money, or changes a purchase's status: it makes no
// write at all (reads only). An admin then checks the webhook (Stripe dashboard: redeliver the event, which credits it
// through the normal, idempotent path).
//
// Bounded: one read of at most COIN_RECONCILE_CANDIDATE_WINDOW candidates (ids and dates, oldest first), of which a random
// `limit` (at most COIN_RECONCILE_MAX_LIMIT Stripe calls per run) are asked, so rows that stay PENDING (open sessions, Stripe
// unreachable) cannot starve the rest (same idea as src/lib/coin-stale.ts).
//
// Alerts are de-duplicated: an explicit Sentry fingerprint per purchase (so every report for one purchase groups into ONE
// issue, which alerts once), and a per-server-instance Set so the same instance does not even send a repeat. A new instance
// may send one more event for the same purchase; it lands in the same issue. Reports carry ids only (purchase id and the
// last characters of the session id), never emails or Stripe error text.

export const COIN_RECONCILE_MIN_AGE_MS = 15 * 60 * 1000;
export const COIN_RECONCILE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Stripe calls per run when no limit is given, and the most any run makes. */
export const COIN_RECONCILE_DEFAULT_LIMIT = 20;
export const COIN_RECONCILE_MAX_LIMIT = 20;
/** Candidates read per run (oldest first), of which a random `limit` are asked. */
export const COIN_RECONCILE_CANDIDATE_WINDOW = 200;
/** The per-instance alert memory is cleared past this size (a bound, not a correctness rule: Sentry's fingerprint still groups). */
const ALERTED_MEMORY_MAX = 5000;

export const COIN_PAID_UNCREDITED_MESSAGE = "Coin purchase paid at Stripe but still PENDING here: webhook missing, check the endpoint";

export type CoinReconcileSkipReason = "store_off" | "not_configured" | "nothing_pending";

export type CoinReconcileReport = {
  skipped: false;
  /** Sessions asked at Stripe. */
  checked: number;
  /** Complete and paid at Stripe, still PENDING here after the re-read (the alert case). Age in whole minutes. */
  paidUncredited: Array<{ id: string; ageMinutes: number }>;
  /** Of those, how many were reported to Sentry by this run (the rest were already reported by this instance). */
  alerted: number;
  open: number;
  expired: number;
  /** Complete but not paid (a delayed method still paying). */
  unpaidComplete: number;
  notFound: number;
  /** Stripe could not be reached or gave no clear answer. */
  failed: number;
  /** Stripe said paid but the row was no longer PENDING when re-read (the webhook got there meanwhile). */
  resolvedMeanwhile: number;
};

export type CoinReconcileResult = { skipped: true; reason: CoinReconcileSkipReason } | CoinReconcileReport;

const alertedPurchaseIds = new Set<string>();

/** Tests only: forgets which purchases this instance already reported. */
export function resetCoinReconcileAlertMemory(): void {
  alertedPurchaseIds.clear();
}

/** Prisma filter for the purchases this check asks Stripe about. */
export function reconcileCandidateWhere(now: Date) {
  return {
    status: "PENDING" as const,
    stripeSessionId: { not: null },
    createdAt: {
      lt: new Date(now.getTime() - COIN_RECONCILE_MIN_AGE_MS),
      gt: new Date(now.getTime() - COIN_RECONCILE_MAX_AGE_MS),
    },
  };
}

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return COIN_RECONCILE_DEFAULT_LIMIT;
  return Math.max(1, Math.min(COIN_RECONCILE_MAX_LIMIT, Math.floor(limit)));
}

/** Up to `n` items of `items` in random order (partial Fisher-Yates, as in coin-stale.ts). Does not modify `items`. */
function sample<T>(items: readonly T[], n: number, random: () => number): T[] {
  const pool = items.slice();
  const count = Math.min(n, pool.length);
  for (let i = 0; i < count; i++) {
    const r = random();
    const offset = Number.isFinite(r) ? Math.min(pool.length - i - 1, Math.max(0, Math.floor(r * (pool.length - i)))) : 0;
    const j = i + offset;
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

async function alertPaidUncredited(purchaseId: string, sessionId: string, ageMinutes: number): Promise<boolean> {
  if (alertedPurchaseIds.has(purchaseId)) return false;
  if (alertedPurchaseIds.size >= ALERTED_MEMORY_MAX) alertedPurchaseIds.clear();
  alertedPurchaseIds.add(purchaseId);
  const detail = { where: "coin-reconcile", coinPurchaseId: purchaseId, sessionIdSuffix: sessionId.slice(-8), ageMinutes };
  console.error("[coin-reconcile] paid at Stripe but still PENDING; not credited here (the webhook credits)", detail);
  await captureError(new Error(COIN_PAID_UNCREDITED_MESSAGE), detail, { fingerprint: ["coin-paid-uncredited", purchaseId] });
  return true;
}

/**
 * Asks Stripe about up to `limit` PENDING coin purchases 15 minutes to 7 days old and reports any that are paid there but
 * still PENDING here. READ-ONLY: never writes anything. Skipped (no Stripe call) while COIN_STORE is off, without
 * STRIPE_SECRET_KEY, or when no purchase is in the window. Never throws for a Stripe problem; a database error propagates.
 */
export async function reconcilePendingCoinPurchases({
  now,
  limit,
  random = Math.random,
}: {
  now: Date;
  limit?: number;
  /** Uniform [0, 1) source for picking which candidates to ask about (injectable so tests are deterministic). */
  random?: () => number;
}): Promise<CoinReconcileResult> {
  if (coinStoreMode() === "off") return { skipped: true, reason: "store_off" };
  if (!isPaymentsConfigured()) return { skipped: true, reason: "not_configured" };

  const candidates = await prisma.coinPurchase.findMany({
    where: reconcileCandidateWhere(now),
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: COIN_RECONCILE_CANDIDATE_WINDOW,
    select: { id: true, createdAt: true, stripeSessionId: true },
  });
  if (candidates.length === 0) return { skipped: true, reason: "nothing_pending" };

  const report: CoinReconcileReport = {
    skipped: false,
    checked: 0,
    paidUncredited: [],
    alerted: 0,
    open: 0,
    expired: 0,
    unpaidComplete: 0,
    notFound: 0,
    failed: 0,
    resolvedMeanwhile: 0,
  };

  for (const row of sample(candidates, clampLimit(limit), random)) {
    if (!row.stripeSessionId) continue;
    report.checked++;
    const status = await retrieveCoinCheckoutStatus(row.stripeSessionId);
    if (status === "open") report.open++;
    else if (status === "expired") report.expired++;
    else if (status === "unpaid_complete") report.unpaidComplete++;
    else if (status === "not_found") report.notFound++;
    else if (status !== "paid") report.failed++;
    else {
      // Paid at Stripe. Re-read: the webhook may have credited it while we asked.
      const current = await prisma.coinPurchase.findUnique({ where: { id: row.id }, select: { status: true } });
      if (current?.status !== "PENDING") {
        report.resolvedMeanwhile++;
        continue;
      }
      const ageMinutes = Math.max(0, Math.floor((now.getTime() - row.createdAt.getTime()) / 60_000));
      report.paidUncredited.push({ id: row.id, ageMinutes });
      if (await alertPaidUncredited(row.id, row.stripeSessionId, ageMinutes)) report.alerted++;
    }
  }

  if (report.checked > 0) {
    const { paidUncredited, ...counts } = report;
    console.info("[coin-reconcile] run", { ...counts, paidUncredited: paidUncredited.length });
  }
  return report;
}
