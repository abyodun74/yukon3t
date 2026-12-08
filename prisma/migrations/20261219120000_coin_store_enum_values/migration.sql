-- Web coin store (src/lib/coin-wallet.ts, src/lib/coin-webhook.ts): the new enum VALUES alone, in a migration of their
-- own, because Postgres can't use an enum value in the same transaction that added it (20261219120100 uses them in a
-- CHECK). IF NOT EXISTS so a re-run is a no-op. Additive only: nothing is dropped, renamed or changed.
ALTER TYPE "CoinLedgerKind" ADD VALUE IF NOT EXISTS 'PURCHASE';
ALTER TYPE "CoinLedgerKind" ADD VALUE IF NOT EXISTS 'CLAWBACK';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'COIN_PURCHASE_REFUNDED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'COIN_CLAWBACK';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'COIN_STORE_LOCKED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'COIN_STORE_UNLOCKED';
