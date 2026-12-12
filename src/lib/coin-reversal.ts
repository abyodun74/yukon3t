import { prisma, type TransactionClient } from "@/lib/prisma";
import { COIN_BALANCE_MAX, coinClawbackKey, coinRestoreKey } from "@/lib/coins";

// Web coin store: taking coins back (a refund or a chargeback) and giving them back (a dispute won). Server half, every
// function one transaction, all serialised per purchase by a row lock (SELECT ... FOR UPDATE on the CoinPurchase) and per
// wallet by a lock on the wallet row, so Stripe's duplicate / out-of-order deliveries, an admin's click and a gift spend
// at the same moment can't double-count or push a balance below zero.
//
// Rules (owner decisions, 2026-12-07):
// - Never let the balance go negative: a clawback takes min(balance, owed), as ONE ledger row (kind CLAWBACK, signed
//   negative, key coinclaw:<purchaseId>:<n>). A correction is always a new compensating row; the ledger is append-only.
// - What could not be taken (the coins were already spent) is recorded as the purchase's shortfallCoins and in the audit
//   log, never as a negative balance. A chargeback with a shortfall LOCKS the account (User.coinStoreBlocked: no coin
//   buying, no gift sending) until an admin reviews it. A refund with a shortfall does not lock (an admin chose it).
// - Nothing here revokes gifts. A gift the coins already paid for stays delivered: revokeGiftSend
//   (src/lib/gift-revoke.ts) is moderation's tool, takes the gift back from the recipient and returns NO coins to the
//   sender, and is deliberately not called automatically. An admin who wants a fraudulent gift gone uses the report flow.
// - Idempotent: the owed total is tracked on the purchase (clawedBackCoins + shortfallCoins); a repeated event computes a
//   delta of 0 and writes nothing.

export type ReverseKind = "refund" | "dispute";

export type CoinReverseInput = {
  purchaseId: string;
  kind: ReverseKind;
  /** refund: money refunded so far on the charge, and the charge's captured amount (both minor units). Absent = full. */
  refundedMinor?: number | null;
  capturedMinor?: number | null;
  /** Who is acting, for the audit row: "stripe-webhook" or an admin's user id. */
  actor: string;
  now: Date;
  /** Charge id to remember on the purchase (from a charge.* event). */
  chargeId?: string | null;
};

export type CoinReverseOutcome =
  | { outcome: "applied"; clawedBack: number; shortfall: number; status: string; locked: boolean }
  /** The purchase was PENDING and the refund covers it all: closed as REFUNDED, no coins ever credited. */
  | { outcome: "closed_before_credit" }
  /** A partial refund for a purchase not credited yet: nothing done; the caller must be retried later (credit comes first). */
  | { outcome: "retry_later" }
  /** Nothing to do (already fully handled, or the purchase never gave coins). */
  | { outcome: "no_change" }
  | { outcome: "not_found" };

/** Coins owed back for a refund of `refundedMinor` of `capturedMinor` on a purchase worth `coins`; full when unknown or total. */
export function coinsOwedForRefund(coins: number, refundedMinor: number | null | undefined, capturedMinor: number | null | undefined): number {
  if (typeof refundedMinor !== "number" || typeof capturedMinor !== "number" || capturedMinor <= 0) return coins;
  if (refundedMinor >= capturedMinor) return coins;
  if (refundedMinor <= 0) return 0;
  return Math.min(coins, Math.floor((coins * refundedMinor) / capturedMinor));
}

async function lockPurchase(tx: TransactionClient, purchaseId: string) {
  await tx.$queryRaw`SELECT "id" FROM "CoinPurchase" WHERE "id" = ${purchaseId} FOR UPDATE`;
}

async function lockedWalletBalance(tx: TransactionClient, userId: string): Promise<number> {
  const rows = await tx.$queryRaw<{ balance: number }[]>`SELECT "balance" FROM "CoinWallet" WHERE "userId" = ${userId} FOR UPDATE`;
  return rows[0]?.balance ?? 0;
}

/** Takes min(balance, wanted) from a wallet (row already locked), writing the CLAWBACK row. Returns what was taken. */
async function takeCoins(tx: TransactionClient, userId: string, purchaseId: string, wanted: number): Promise<number> {
  if (wanted <= 0) return 0;
  const balance = await lockedWalletBalance(tx, userId);
  const take = Math.min(balance, wanted);
  if (take <= 0) return 0;
  const debited = await tx.coinWallet.updateMany({
    where: { userId, balance: { gte: take } },
    data: { balance: { decrement: take } },
  });
  if (debited.count !== 1) return 0;
  const n = (await tx.coinLedgerEntry.count({ where: { userId, purchaseId, kind: "CLAWBACK" } })) + 1;
  await tx.coinLedgerEntry.create({
    data: {
      userId,
      kind: "CLAWBACK",
      amount: -take,
      balanceAfter: balance - take,
      idempotencyKey: coinClawbackKey(purchaseId, n),
      purchaseId,
    },
    select: { id: true },
  });
  return take;
}

async function audit(
  tx: TransactionClient,
  userId: string,
  action: "COIN_PURCHASE_REFUNDED" | "COIN_CLAWBACK" | "COIN_STORE_LOCKED" | "COIN_STORE_UNLOCKED",
  reason: string,
  actor: string,
) {
  await tx.auditLog.create({ data: { targetId: userId, action, reason, performedBy: actor }, select: { id: true } });
}

/** A refund or a chargeback on a coin purchase. See the header for the rules. */
export async function reverseCoinPurchase(input: CoinReverseInput): Promise<CoinReverseOutcome> {
  return prisma.$transaction(async (tx) => {
    await lockPurchase(tx, input.purchaseId);
    const p = await tx.coinPurchase.findUnique({
      where: { id: input.purchaseId },
      select: { id: true, userId: true, coins: true, status: true, paidAt: true, clawedBackCoins: true, shortfallCoins: true },
    });
    if (!p) return { outcome: "not_found" as const };
    const chargeData = input.chargeId ? { stripeChargeId: input.chargeId } : {};
    const fullRefund =
      input.kind === "refund" &&
      coinsOwedForRefund(p.coins, input.refundedMinor, input.capturedMinor) >= p.coins;

    if (p.status === "PENDING") {
      // The money moved back before (or without) the credit: never credit it afterwards.
      if (input.kind === "refund" && !fullRefund) return { outcome: "retry_later" as const };
      await tx.coinPurchase.updateMany({
        where: { id: p.id, status: "PENDING" },
        data: {
          status: input.kind === "refund" ? "REFUNDED" : "DISPUTED",
          ...(input.kind === "refund" ? { refundedAt: input.now } : {}),
          ...chargeData,
        },
      });
      return { outcome: "closed_before_credit" as const };
    }
    if (p.status === "FAILED" || p.status === "MISMATCH") return { outcome: "no_change" as const };
    // Paid but never credited (the cap or a deleted account): its money is already being refunded by us. Stripe's own
    // refund event for that is what finishes it; a dispute on it changes no coins.
    if (p.status === "REFUND_PENDING") {
      if (input.kind === "refund" && fullRefund) {
        await tx.coinPurchase.updateMany({
          where: { id: p.id, status: "REFUND_PENDING" },
          data: { status: "REFUNDED", refundedAt: input.now, ...chargeData },
        });
      }
      return { outcome: "no_change" as const };
    }
    // Coins were credited only if the purchase was ever PAID (paidAt): a purchase closed REFUNDED by the cap/no-account
    // path never gave any, so the refund of its money takes nothing back.
    if (!p.paidAt) return { outcome: "no_change" as const };
    // A charge already refunded in full can't also be a live dispute for coins.
    if (input.kind === "dispute" && p.status === "REFUNDED") return { outcome: "no_change" as const };

    const target = input.kind === "dispute" ? p.coins : coinsOwedForRefund(p.coins, input.refundedMinor, input.capturedMinor);
    const owed = p.clawedBackCoins + p.shortfallCoins;
    const delta = Math.max(0, target - owed);
    let taken = 0;
    if (delta > 0 && p.userId) taken = await takeCoins(tx, p.userId, p.id, delta);
    const shortfall = p.userId ? delta - taken : 0;

    const nextStatus = input.kind === "dispute" ? "DISPUTED" : fullRefund ? "REFUNDED" : p.status;
    const statusChanged = nextStatus !== p.status;
    if (delta === 0 && !statusChanged) {
      // Nothing to take or change: at most remember the charge id.
      if (input.chargeId) await tx.coinPurchase.update({ where: { id: p.id }, data: chargeData, select: { id: true } });
      return { outcome: "no_change" as const };
    }
    await tx.coinPurchase.update({
      where: { id: p.id },
      data: {
        clawedBackCoins: { increment: taken },
        shortfallCoins: { increment: shortfall },
        // What a dispute took is tracked apart from a refund's share, so winning restores only its own part.
        ...(input.kind === "dispute" ? { disputeClawedBackCoins: { increment: taken }, disputeShortfallCoins: { increment: shortfall } } : {}),
        status: nextStatus,
        ...(nextStatus === "REFUNDED" && p.status !== "REFUNDED" ? { refundedAt: input.now } : {}),
        ...chargeData,
      },
      select: { id: true },
    });

    let locked = false;
    if (p.userId) {
      if (fullRefund && statusChanged) {
        await audit(tx, p.userId, "COIN_PURCHASE_REFUNDED", `Coin purchase ${p.id} refunded`, input.actor);
      }
      if (delta > 0) {
        await audit(
          tx,
          p.userId,
          "COIN_CLAWBACK",
          `Coin purchase ${p.id} (${input.kind}): took ${taken} of ${delta} owed coins, shortfall ${shortfall}`,
          input.actor,
        );
      }
      if (input.kind === "dispute" && shortfall > 0) {
        const res = await tx.user.updateMany({ where: { id: p.userId, coinStoreBlocked: false }, data: { coinStoreBlocked: true } });
        if (res.count === 1) {
          locked = true;
          await audit(
            tx,
            p.userId,
            "COIN_STORE_LOCKED",
            `Chargeback on coin purchase ${p.id} with ${shortfall} coins already spent: coin buying and gift sending locked for admin review`,
            input.actor,
          );
        }
      }
    }
    return { outcome: "applied" as const, clawedBack: taken, shortfall, status: nextStatus, locked };
  });
}

export type CoinRestoreOutcome =
  | { outcome: "restored"; coins: number; forgone: number; unlocked: boolean }
  /**
   * The dispute hit a purchase that was never credited and YuKon3t won. NOTHING is changed here: the caller credits it with
   * creditCoinPurchase({ reopenDisputed: true }), which reopens and credits in ONE transaction, so a failure leaves the
   * purchase DISPUTED and the retried dispute event comes back here.
   */
  | {
      outcome: "credit_needed";
      sessionId: string;
      paymentIntentId: string | null;
      purchase: { packId: string; coins: number; bonusCoins: number; amountMinor: number; currency: string };
    }
  /** The purchase is REFUND_PENDING (its credit was refused): the caller re-runs the refund it still owes. */
  | { outcome: "refund_pending"; paymentIntentId: string | null }
  | { outcome: "no_change" }
  | { outcome: "not_found" };

/**
 * The account's purchases whose dispute still holds the coin store lock in place, so a won (or inquiry-closed) dispute on
 * ANOTHER purchase must not lift it: every DISPUTED purchase whose dispute is still open, and a DISPUTED purchase whose
 * dispute was LOST (refundedAt set by recordCoinDisputeLost: the money went back to the buyer) only while that dispute's
 * shortfall is still unrecovered (spent coins we lost the money for: the owner's rule is that such a lock waits for an
 * admin). A lost dispute whose coins were all taken back caused no lock and no longer blocks the automatic unlock.
 * No status of its own: a lost dispute stays DISPUTED, so a late win (Stripe can turn a lost dispute into a won one)
 * still restores it.
 */
export function lockHoldingDisputesWhere(userId: string) {
  return {
    userId,
    status: "DISPUTED" as const,
    OR: [{ refundedAt: null }, { disputeShortfallCoins: { gt: 0 } }],
  };
}

/**
 * A dispute that YuKon3t won (charge.dispute.closed, status won): the money stays, so what the DISPUTE took returns and the
 * purchase is PAID again. (Never called for warning_closed: see the comment in coin-webhook.ts handleCharge.) Only the dispute's own part (disputeClawedBackCoins) is restored, never what an earlier
 * partial refund took, and never above COIN_BALANCE_MAX (the part that doesn't fit is reported as `forgone`). The
 * compensating PURCHASE row's key carries the dispute id (coinrestore:<purchase>:<dispute>), so a later dispute on the
 * same purchase restores under its own key. The lock is lifted only when no other purchase of the account still holds it
 * (lockHoldingDisputesWhere). Never for a purchase that isn't DISPUTED. A purchase disputed BEFORE it was ever credited
 * (no paidAt) gave no coins to restore: the caller credits it through creditCoinPurchase (cap and idempotency rules),
 * which reopens it in the same transaction. A late win on a dispute recorded as lost clears that mark (refundedAt).
 */
export async function restoreCoinPurchaseAfterDispute(input: {
  purchaseId: string;
  disputeId: string;
  actor: string;
  now: Date;
}): Promise<CoinRestoreOutcome> {
  return prisma.$transaction(async (tx) => {
    await lockPurchase(tx, input.purchaseId);
    const p = await tx.coinPurchase.findUnique({
      where: { id: input.purchaseId },
      select: {
        id: true,
        userId: true,
        status: true,
        paidAt: true,
        stripeSessionId: true,
        stripePaymentIntentId: true,
        packId: true,
        coins: true,
        bonusCoins: true,
        amountMinor: true,
        currency: true,
        disputeClawedBackCoins: true,
        disputeShortfallCoins: true,
      },
    });
    if (!p) return { outcome: "not_found" as const };
    if (p.status === "REFUND_PENDING") return { outcome: "refund_pending" as const, paymentIntentId: p.stripePaymentIntentId };
    if (p.status !== "DISPUTED") return { outcome: "no_change" as const };
    if (!p.paidAt) {
      if (!p.stripeSessionId) return { outcome: "no_change" as const };
      return {
        outcome: "credit_needed" as const,
        sessionId: p.stripeSessionId,
        paymentIntentId: p.stripePaymentIntentId,
        purchase: { packId: p.packId, coins: p.coins, bonusCoins: p.bonusCoins, amountMinor: p.amountMinor, currency: p.currency },
      };
    }
    let restored = 0;
    let forgone = 0;
    if (p.userId && p.disputeClawedBackCoins > 0) {
      await tx.coinWallet.upsert({
        where: { userId: p.userId },
        create: { userId: p.userId, balance: 0 },
        update: {},
        select: { userId: true },
      });
      const balance = await lockedWalletBalance(tx, p.userId);
      restored = Math.min(p.disputeClawedBackCoins, Math.max(0, COIN_BALANCE_MAX - balance));
      forgone = p.disputeClawedBackCoins - restored;
      if (restored > 0) {
        await tx.coinWallet.updateMany({ where: { userId: p.userId }, data: { balance: { increment: restored } } });
        await tx.coinLedgerEntry.create({
          data: {
            userId: p.userId,
            kind: "PURCHASE",
            amount: restored,
            balanceAfter: balance + restored,
            idempotencyKey: coinRestoreKey(p.id, input.disputeId),
            purchaseId: p.id,
          },
          select: { id: true },
        });
      }
    }
    await tx.coinPurchase.update({
      where: { id: p.id },
      data: {
        status: "PAID",
        // A late win on a dispute recorded as lost: it is no longer lost.
        refundedAt: null,
        clawedBackCoins: { decrement: p.disputeClawedBackCoins },
        shortfallCoins: { decrement: p.disputeShortfallCoins },
        disputeClawedBackCoins: 0,
        disputeShortfallCoins: 0,
      },
      select: { id: true },
    });
    let unlocked = false;
    if (p.userId) {
      await audit(
        tx,
        p.userId,
        "COIN_CLAWBACK",
        `Coin purchase ${p.id}: dispute won, ${restored} coins restored${forgone > 0 ? `, ${forgone} not restored (balance cap)` : ""}`,
        input.actor,
      );
      const stillHolding = await tx.coinPurchase.count({ where: lockHoldingDisputesWhere(p.userId) });
      if (stillHolding === 0) {
        const res = await tx.user.updateMany({ where: { id: p.userId, coinStoreBlocked: true }, data: { coinStoreBlocked: false } });
        if (res.count === 1) {
          unlocked = true;
          await audit(tx, p.userId, "COIN_STORE_UNLOCKED", `Dispute on coin purchase ${p.id} won: coin store lock lifted`, input.actor);
        }
      }
    }
    return { outcome: "restored" as const, coins: restored, forgone, unlocked };
  });
}

export type CoinDisputeLostOutcome =
  | { outcome: "recorded"; shortfall: number }
  /** Not DISPUTED here (nothing to mark), or already recorded as lost. */
  | { outcome: "no_change" }
  | { outcome: "not_found" };

/**
 * A dispute YuKon3t LOST (charge.dispute.closed status lost, or a dispute that opened already lost): nothing about the
 * coins changes (the clawback and any shortfall stay, no credit, no restore, the lock stays for an admin). It only records
 * that this purchase's dispute is over, on the existing `refundedAt` column (the money went back to the buyer; never set on
 * a DISPUTED purchase otherwise) and in the audit log, so lockHoldingDisputesWhere stops counting it as an open dispute
 * once its shortfall is recovered. The status stays DISPUTED (no new status), so a late win still restores. Guarded and
 * idempotent: only a DISPUTED purchase not yet marked.
 */
export async function recordCoinDisputeLost(input: {
  purchaseId: string;
  disputeId: string;
  actor: string;
  now: Date;
}): Promise<CoinDisputeLostOutcome> {
  return prisma.$transaction(async (tx) => {
    await lockPurchase(tx, input.purchaseId);
    const p = await tx.coinPurchase.findUnique({
      where: { id: input.purchaseId },
      select: { id: true, userId: true, status: true, refundedAt: true, disputeShortfallCoins: true },
    });
    if (!p) return { outcome: "not_found" as const };
    if (p.status !== "DISPUTED" || p.refundedAt) return { outcome: "no_change" as const };
    const marked = await tx.coinPurchase.updateMany({
      where: { id: p.id, status: "DISPUTED", refundedAt: null },
      data: { refundedAt: input.now },
    });
    if (marked.count !== 1) return { outcome: "no_change" as const };
    if (p.userId) {
      await audit(
        tx,
        p.userId,
        "COIN_CLAWBACK",
        `Coin purchase ${p.id}: dispute ${input.disputeId} lost, clawback kept${
          p.disputeShortfallCoins > 0 ? `, ${p.disputeShortfallCoins} coins still owed` : ""
        }; any coin store lock stays for admin review`,
        input.actor,
      );
    }
    return { outcome: "recorded" as const, shortfall: p.disputeShortfallCoins };
  });
}

export type ShortfallOutcome = { outcome: "taken"; taken: number; remaining: number } | { outcome: "nothing_owed" } | { outcome: "not_found" };

/** Admin: takes what is now available toward a recorded shortfall (the buyer has coins again). Never more than the balance. */
export async function clawbackShortfall(input: { purchaseId: string; actor: string }): Promise<ShortfallOutcome> {
  return prisma.$transaction(async (tx) => {
    await lockPurchase(tx, input.purchaseId);
    const p = await tx.coinPurchase.findUnique({
      where: { id: input.purchaseId },
      select: { id: true, userId: true, shortfallCoins: true, disputeShortfallCoins: true },
    });
    if (!p) return { outcome: "not_found" as const };
    if (!p.userId || p.shortfallCoins <= 0) return { outcome: "nothing_owed" as const };
    const taken = await takeCoins(tx, p.userId, p.id, p.shortfallCoins);
    if (taken > 0) {
      await tx.coinPurchase.update({
        where: { id: p.id },
        data: {
          shortfallCoins: { decrement: taken },
          clawedBackCoins: { increment: taken },
          // A dispute's shortfall is paid down first, so a later win restores what the dispute really took.
          disputeShortfallCoins: { decrement: Math.min(taken, p.disputeShortfallCoins) },
          disputeClawedBackCoins: { increment: Math.min(taken, p.disputeShortfallCoins) },
        },
        select: { id: true },
      });
      await audit(tx, p.userId, "COIN_CLAWBACK", `Coin purchase ${p.id}: admin clawed back ${taken} of ${p.shortfallCoins} shortfall coins`, input.actor);
    }
    return { outcome: "taken" as const, taken, remaining: p.shortfallCoins - taken };
  });
}

/** Admin: lifts a coin store lock after review. */
export async function clearCoinStoreLock(input: { userId: string; actor: string }): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const res = await tx.user.updateMany({ where: { id: input.userId, coinStoreBlocked: true }, data: { coinStoreBlocked: false } });
    if (res.count !== 1) return false;
    await audit(tx, input.userId, "COIN_STORE_UNLOCKED", "Coin store lock cleared by an admin after review", input.actor);
    return true;
  });
}
