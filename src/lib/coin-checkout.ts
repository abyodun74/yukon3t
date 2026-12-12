import { prisma } from "@/lib/prisma";
import { COIN_CHECKOUT_TTL_SECONDS, COIN_PACK_CURRENCY, type CoinPack } from "@/lib/coin-packs";
import { coinLimitRefusal, type CoinLimitRefusal } from "@/lib/coin-store";

// Web coin store: the server half of starting a Checkout (src/app/actions/coin-store.ts calls it). Creates the PENDING
// CoinPurchase from the SERVER's pack, after the database-backed limits, in one transaction under a per-account advisory
// lock, so two clicks at once can't both pass the pending / daily-cap checks.
//
// Duplicate-purchase guard (2026-12-11): under the same lock, a purchase is refused while the account already has an
// OPEN one (openCoinPurchaseWhere: PENDING and started within the Checkout's lifetime plus a margin, with or without a
// session id yet: a row whose session is still being created counts, so two taps at once can never both open a
// Checkout; or completed at Stripe and still waiting for a delayed payment). The caller then asks the member; to replace
// it, the old one is cancelled first (src/lib/coin-cancel.ts) and this runs again, which refuses again if yet another one
// appeared in between.

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * How long after its row was created a PENDING purchase may still be paid: the Checkout lifetime, plus a margin because
 * the Stripe session (and its expiry clock) starts a moment after the row.
 */
export const COIN_OPEN_PURCHASE_WINDOW_MS = COIN_CHECKOUT_TTL_SECONDS * 1000 + 5 * 60 * 1000;

/**
 * How long a PENDING purchase whose Checkout completed UNPAID (a delayed payment method; the webhook then records its
 * payment intent on the row, src/lib/coin-webhook.ts) still counts as open: its money can arrive days after the Checkout's
 * hour. Coin Checkouts take cards only (createCoinCheckoutSession), so this should never apply; it is the backstop in case
 * one ever completes unpaid. Bounded, so a lost async event can't block an account's buying for ever.
 */
export const COIN_DELAYED_PAYMENT_WINDOW_MS = 30 * DAY_MS;

/**
 * Prisma filter for the account's open purchases: PENDING and either still within the Checkout's lifetime, or completed at
 * Stripe and waiting for a delayed payment (a payment intent recorded while PENDING), within COIN_DELAYED_PAYMENT_WINDOW_MS.
 * Read from our own rows only: no Stripe call on a page view.
 */
export function openCoinPurchaseWhere(userId: string, now: Date) {
  return {
    userId,
    status: "PENDING" as const,
    OR: [
      { createdAt: { gte: new Date(now.getTime() - COIN_OPEN_PURCHASE_WINDOW_MS) } },
      { stripePaymentIntentId: { not: null }, createdAt: { gte: new Date(now.getTime() - COIN_DELAYED_PAYMENT_WINDOW_MS) } },
    ],
  };
}

/** What the server tells the buyer about their open purchase (no Stripe ids). */
export type CoinOpenPurchase = { id: string; coins: number; amountMinor: number; createdAt: Date };

export const COIN_OPEN_PURCHASE_SELECT = { id: true, coins: true, amountMinor: true, createdAt: true } as const;

export type ReserveOutcome =
  | { outcome: "reserved"; purchaseId: string }
  | { outcome: "open_purchase"; purchase: CoinOpenPurchase }
  | { outcome: CoinLimitRefusal };

export async function reserveCoinPurchase(userId: string, pack: CoinPack, now: Date): Promise<ReserveOutcome> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`coin-checkout:${userId}`}))`;
    const open = await tx.coinPurchase.findFirst({
      where: openCoinPurchaseWhere(userId, now),
      orderBy: { createdAt: "desc" },
      select: COIN_OPEN_PURCHASE_SELECT,
    });
    if (open) return { outcome: "open_purchase", purchase: open } as const;
    const [pendingRecent, spent, wallet] = await Promise.all([
      tx.coinPurchase.count({ where: { userId, status: "PENDING", createdAt: { gte: new Date(now.getTime() - HOUR_MS) } } }),
      tx.coinPurchase.aggregate({
        where: {
          userId,
          createdAt: { gte: new Date(now.getTime() - DAY_MS) },
          // Bought or disputed, plus unfinished ones that can still be paid (they expire after an hour).
          OR: [
            { status: { in: ["PAID", "DISPUTED"] } },
            { status: "PENDING", createdAt: { gte: new Date(now.getTime() - HOUR_MS) } },
          ],
        },
        _sum: { amountMinor: true },
      }),
      tx.coinWallet.findUnique({ where: { userId }, select: { balance: true } }),
    ]);
    const refusal = coinLimitRefusal({
      pendingRecent,
      spentLast24hMinor: spent._sum.amountMinor ?? 0,
      priceMinor: pack.webPriceMinor,
      balance: wallet?.balance ?? 0,
      coins: pack.coins,
    });
    if (refusal) return { outcome: refusal } as const;
    const created = await tx.coinPurchase.create({
      data: {
        userId,
        packId: pack.id,
        coins: pack.coins,
        bonusCoins: pack.bonusCoins,
        amountMinor: pack.webPriceMinor,
        currency: COIN_PACK_CURRENCY,
        provider: "STRIPE",
        status: "PENDING",
      },
      select: { id: true },
    });
    return { outcome: "reserved", purchaseId: created.id } as const;
  });
}
