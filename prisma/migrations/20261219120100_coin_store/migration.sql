-- Web coin store (src/lib/coin-packs.ts, coin-wallet.ts, coin-webhook.ts). Additive and idempotent: two new enum types,
-- one new table with its keys and hand-written CHECKs, one new User column (NOT NULL DEFAULT false, so every existing row
-- keeps its meaning). No existing row is changed or deleted and no table is dropped. The CoinLedgerEntry sign CHECK is
-- widened (dropped and re-added) to know the two new kinds from 20261219120000: every row that passed the old rule passes
-- the new one, and the append-only trigger is untouched. The store ships OFF (COIN_STORE), so nothing writes any of this
-- until the owner turns it on.

-- CreateEnum
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CoinPurchaseStatus') THEN
    CREATE TYPE "CoinPurchaseStatus" AS ENUM ('PENDING', 'PAID', 'REFUNDED', 'DISPUTED', 'FAILED', 'MISMATCH', 'REFUND_PENDING');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CoinPurchaseProvider') THEN
    CREATE TYPE "CoinPurchaseProvider" AS ENUM ('STRIPE', 'APPLE', 'GOOGLE');
  END IF;
END $$;

-- AlterTable
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "coinStoreBlocked" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE IF NOT EXISTS "CoinPurchase" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "packId" TEXT NOT NULL,
    "coins" INTEGER NOT NULL,
    "bonusCoins" INTEGER NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "provider" "CoinPurchaseProvider" NOT NULL DEFAULT 'STRIPE',
    "status" "CoinPurchaseStatus" NOT NULL DEFAULT 'PENDING',
    "stripeSessionId" TEXT,
    "stripePaymentIntentId" TEXT,
    "stripeChargeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paidAt" TIMESTAMP(3),
    "refundedAt" TIMESTAMP(3),
    "clawedBackCoins" INTEGER NOT NULL DEFAULT 0,
    "shortfallCoins" INTEGER NOT NULL DEFAULT 0,
    "disputeClawedBackCoins" INTEGER NOT NULL DEFAULT 0,
    "disputeShortfallCoins" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "CoinPurchase_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "CoinPurchase_stripeSessionId_key" ON "CoinPurchase"("stripeSessionId");
CREATE UNIQUE INDEX IF NOT EXISTS "CoinPurchase_stripePaymentIntentId_key" ON "CoinPurchase"("stripePaymentIntentId");
CREATE INDEX IF NOT EXISTS "CoinPurchase_userId_createdAt_idx" ON "CoinPurchase"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "CoinPurchase_status_createdAt_idx" ON "CoinPurchase"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "CoinPurchase_stripeChargeId_idx" ON "CoinPurchase"("stripeChargeId");

-- AddForeignKey, and hand-written CHECKs
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CoinPurchase_userId_fkey') THEN
    ALTER TABLE "CoinPurchase" ADD CONSTRAINT "CoinPurchase_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CoinPurchase_amounts') THEN
    ALTER TABLE "CoinPurchase" ADD CONSTRAINT "CoinPurchase_amounts" CHECK (
      "coins" > 0 AND "bonusCoins" >= 0 AND "bonusCoins" < "coins" AND "amountMinor" > 0
      AND "clawedBackCoins" >= 0 AND "shortfallCoins" >= 0
      AND "disputeClawedBackCoins" >= 0 AND "disputeShortfallCoins" >= 0
    );
  END IF;
  -- Widened sign rule: PURCHASE adds coins, CLAWBACK takes them (the balance never goes below zero: CoinWallet's CHECK).
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CoinLedgerEntry_amount_sign') THEN
    ALTER TABLE "CoinLedgerEntry" DROP CONSTRAINT "CoinLedgerEntry_amount_sign";
  END IF;
  ALTER TABLE "CoinLedgerEntry" ADD CONSTRAINT "CoinLedgerEntry_amount_sign" CHECK (
    ("kind" IN ('SPEND', 'CLAWBACK') AND "amount" < 0) OR ("kind" IN ('GRANT', 'REFUND', 'PURCHASE') AND "amount" > 0)
  );
END $$;
