-- Muse downloads (actions/muse-download.ts). Additive only: one defaulted column; nothing existing is altered or
-- dropped. Hand-written to match what `prisma migrate diff --from-schema <previous schema> --to-schema
-- prisma/schema.prisma --script` produces for the schema change; it holds no DROP INDEX for the hand-written HNSW
-- indexes.

-- Settings -> Privacy "Allow others to download my Muses": on by default for everyone, existing accounts included.
-- AlterTable
ALTER TABLE "User" ADD COLUMN     "allowMuseDownloads" BOOLEAN NOT NULL DEFAULT true;
