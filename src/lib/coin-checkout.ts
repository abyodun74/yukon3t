import { prisma } from "@/lib/prisma";
import { COIN_PACK_CURRENCY, type CoinPack } from "@/lib/coin-packs";
import { coinLimitRefusal, type CoinLimitRefusal } from "@/lib/coin-store";

// Web coin store: the server half of starting a Checkout (src/app/actions/coin-store.ts calls it). Creates the PENDING
// CoinPurchase from the SERVER's pack, after the database-backed limits, in one transaction under a per-account advisory
// lock, so two clicks at once can't both pass the pending / daily-cap checks.

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export type ReserveOutcome = { outcome: "reserved"; purchaseId: string } | { outcome: CoinLimitRefusal };

export async function reserveCoinPurchase(userId: string, pack: CoinPack, now: Date): Promise<ReserveOutcome> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`coin-checkout:${userId}`}))`;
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
