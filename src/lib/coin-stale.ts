import { prisma } from "@/lib/prisma";
import { expireCoinCheckoutSession } from "@/lib/stripe";
import { checkRateLimit } from "@/lib/rate-limit";
import { captureError } from "@/lib/error-tracking";
import { COIN_DELAYED_PAYMENT_WINDOW_MS, COIN_OPEN_PURCHASE_WINDOW_MS } from "@/lib/coin-checkout";
import { reportCoinCompleteButPending } from "@/lib/coin-cancel";

// Web coin store: closing STALE unpaid purchases (2026-12-11, no schema change). Nothing else ever closes a PENDING row
// whose Checkout simply ran out (Stripe expires it after COIN_CHECKOUT_TTL_SECONDS and sends no event we handle), so such
// rows read "Processing" for ever. This closes them as FAILED ("Not completed"), the same status a cancel uses.
//
// A row is STALE when it is PENDING, older than the open window (COIN_OPEN_PURCHASE_WINDOW_MS: the Checkout's lifetime plus
// a margin), and not held open by the delayed-payment backstop (a payment intent recorded while PENDING keeps it open for
// COIN_DELAYED_PAYMENT_WINDOW_MS). So a row is stale exactly when openCoinPurchaseWhere no longer counts it.
//
// Money rules (same as src/lib/coin-cancel.ts):
// - no session id: the Checkout was never created, nothing can be paid: closed directly;
// - Stripe expired the session now, or it had already expired: closed;
// - Stripe says the session is COMPLETE: NEVER closed (money may have been taken; the webhook must credit it) and reported
//   to Sentry as complete-but-pending;
// - Stripe says the session DOES NOT EXIST for this key (`not_found`: made under another key, mode or account, e.g. the
//   sandbox key the hosts held before the live one): it can never be paid through this account, so it is closed, but only
//   once the row is older than COIN_STALE_UNKNOWN_SESSION_MIN_AGE_MS (a day), as a margin against a key mix-up of the moment;
// - Stripe unreachable or anything else: left alone (a later sweep retries).
// Every write is an updateMany guarded on id + PENDING + the session id (and payment intent) read, so a concurrent webhook,
// cancel or checkout always wins. Other statuses are never read for writing. Nothing touches the wallet or the ledger.
// Logs and reports carry ids and counts only.

/** A Checkout Session Stripe doesn't know is closed only once its row is at least this old. */
export const COIN_STALE_UNKNOWN_SESSION_MIN_AGE_MS = 24 * 60 * 60 * 1000;
/** Rows handled per call when no limit is given, and the most any call handles. */
export const COIN_STALE_DEFAULT_LIMIT = 10;
export const COIN_STALE_MAX_LIMIT = 25;
/** Rows the /coins page sweep handles per visit (the viewer's own). */
export const COIN_STALE_PAGE_LIMIT = 5;
/**
 * Stale rows read per call as candidates (oldest first), of which a random `limit` are examined. Rows a sweep leaves alone
 * on purpose (complete at Stripe, Stripe unreachable, unknown to Stripe but under a day) stay PENDING and stale, so taking
 * just the oldest `limit` would pick the same stuck rows every time and never reach newer closable ones. A random sample of
 * this window lets every candidate get its turn. Bounded: a read of ids and dates only, never more Stripe calls than `limit`.
 */
export const COIN_STALE_CANDIDATE_WINDOW = 200;

export type CoinStaleSweepResult = {
  /** Stale rows looked at. */
  examined: number;
  /** Closed now (PENDING -> FAILED). */
  closed: number;
  /** Left alone: Stripe says the Checkout is complete (paid or being paid). Reported to Sentry. */
  leftPaid: number;
  /** Left alone: Stripe could not be reached or gave no clear answer. */
  leftUnreachable: number;
  /** Left alone: Stripe doesn't know the session, but the row is not a day old yet. */
  leftUnknownTooRecent: number;
  /** Left alone: the row changed between the read and the write (a webhook, cancel or checkout got there first). */
  leftChanged: number;
};

/** Prisma filter for stale purchases (see the header); `userId` limits it to one account. */
export function staleCoinPurchaseWhere(now: Date, userId?: string) {
  return {
    ...(userId ? { userId } : {}),
    status: "PENDING" as const,
    createdAt: { lt: new Date(now.getTime() - COIN_OPEN_PURCHASE_WINDOW_MS) },
    OR: [{ stripePaymentIntentId: null }, { createdAt: { lt: new Date(now.getTime() - COIN_DELAYED_PAYMENT_WINDOW_MS) } }],
  };
}

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return COIN_STALE_DEFAULT_LIMIT;
  return Math.max(1, Math.min(COIN_STALE_MAX_LIMIT, Math.floor(limit)));
}

/** Up to `n` items of `items` in random order (partial Fisher-Yates; `random` returns [0, 1)). Does not modify `items`. */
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

/**
 * Closes up to `limit` stale PENDING purchases, picked at random from the oldest COIN_STALE_CANDIDATE_WINDOW (one account's
 * with `userId`, everyone's without). Never throws for a Stripe problem; a database error propagates. Idempotent: a second run finds nothing more to do for what it closed.
 */
export async function closeStaleCoinPurchases({
  userId,
  now,
  limit,
  random = Math.random,
}: {
  userId?: string;
  now: Date;
  limit?: number;
  /** Uniform [0, 1) source for picking which candidates to examine (injectable so tests are deterministic). */
  random?: () => number;
}): Promise<CoinStaleSweepResult> {
  const result: CoinStaleSweepResult = { examined: 0, closed: 0, leftPaid: 0, leftUnreachable: 0, leftUnknownTooRecent: 0, leftChanged: 0 };
  const candidates = await prisma.coinPurchase.findMany({
    where: staleCoinPurchaseWhere(now, userId),
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: COIN_STALE_CANDIDATE_WINDOW,
    select: { id: true, createdAt: true, stripeSessionId: true, stripePaymentIntentId: true },
  });
  const rows = sample(candidates, clampLimit(limit), random);

  for (const row of rows) {
    result.examined++;
    if (!row.stripeSessionId) {
      const closed = await prisma.coinPurchase.updateMany({
        where: { id: row.id, status: "PENDING", stripeSessionId: null, stripePaymentIntentId: row.stripePaymentIntentId },
        data: { status: "FAILED" },
      });
      if (closed.count === 1) result.closed++;
      else result.leftChanged++;
      continue;
    }

    const answer = await expireCoinCheckoutSession(row.stripeSessionId);
    if (answer === "already_complete") {
      result.leftPaid++;
      await reportCoinCompleteButPending(row.id, "closeStaleCoinPurchases");
      continue;
    }
    if (answer === "not_found") {
      if (now.getTime() - row.createdAt.getTime() < COIN_STALE_UNKNOWN_SESSION_MIN_AGE_MS) {
        result.leftUnknownTooRecent++;
        continue;
      }
      const closed = await prisma.coinPurchase.updateMany({
        where: {
          id: row.id,
          status: "PENDING",
          stripeSessionId: row.stripeSessionId,
          stripePaymentIntentId: row.stripePaymentIntentId,
          createdAt: { lt: new Date(now.getTime() - COIN_STALE_UNKNOWN_SESSION_MIN_AGE_MS) },
        },
        data: { status: "FAILED" },
      });
      if (closed.count === 1) result.closed++;
      else result.leftChanged++;
      continue;
    }
    if (answer !== "expired" && answer !== "already_expired") {
      result.leftUnreachable++;
      continue;
    }
    // The session can never be paid now.
    const closed = await prisma.coinPurchase.updateMany({
      where: { id: row.id, status: "PENDING", stripeSessionId: row.stripeSessionId, stripePaymentIntentId: row.stripePaymentIntentId },
      data: { status: "FAILED" },
    });
    if (closed.count === 1) result.closed++;
    else result.leftChanged++;
  }

  if (result.examined > 0) console.info("[coin-stale] sweep", { scope: userId ? "account" : "all", ...result });
  return result;
}

/**
 * The /coins page's self-heal for the signed-in member's OWN stale purchases, run after the response (Next's after()).
 * At most one sweep per account per 5 minutes (limiter coinStaleSweep, fails open: the sweep is bounded anyway). Never
 * throws: any error is reported (ids only) and swallowed, so it can never affect the page.
 */
export async function closeOwnStaleCoinPurchasesQuietly(userId: string, now: Date): Promise<void> {
  try {
    if (!(await checkRateLimit("coinStaleSweep", userId))) return;
    await closeStaleCoinPurchases({ userId, now, limit: COIN_STALE_PAGE_LIMIT });
  } catch (err) {
    await captureError(err, { where: "closeOwnStaleCoinPurchasesQuietly", userId });
  }
}
