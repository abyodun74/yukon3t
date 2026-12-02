-- Games hub Phase 3 (shared Four in a Row matches; rules src/lib/games/matches.ts, actions
-- src/app/actions/game-matches.ts), step 2 of 2. Additive only: one new table with its enums, indexes and foreign keys,
-- one nullable column (+ index + foreign key) on "Notification"; nothing existing is altered or dropped. Generated with
-- `prisma migrate diff --from-schema <previous schema> --to-schema prisma/schema.prisma --script` (schema to schema, no
-- database), so it holds no DROP INDEX for the hand-written HNSW indexes; the enum values went into the migration
-- before this one, and the CHECK at the end is hand-written (Prisma can't express it). A match is deleted with either
-- player's account and with its Circle or Collab (ON DELETE CASCADE); its bell rows go with it.

-- CreateEnum
CREATE TYPE "GameMatchSpace" AS ENUM ('CIRCLE', 'COLLAB');

-- CreateEnum
CREATE TYPE "GameMatchStatus" AS ENUM ('INVITED', 'ACTIVE', 'FINISHED', 'DECLINED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "GameMatchEnd" AS ENUM ('FOUR_IN_A_ROW', 'DRAW', 'RESIGNED', 'ABANDONED', 'ENDED');

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "gameMatchId" TEXT;

-- CreateTable
CREATE TABLE "GameMatch" (
    "id" TEXT NOT NULL,
    "gameKey" TEXT NOT NULL,
    "spaceKind" "GameMatchSpace" NOT NULL,
    "circleId" TEXT,
    "collabId" TEXT,
    "inviterId" TEXT NOT NULL,
    "inviteeId" TEXT NOT NULL,
    "status" "GameMatchStatus" NOT NULL DEFAULT 'INVITED',
    "moves" TEXT NOT NULL DEFAULT '',
    "moveCount" INTEGER NOT NULL DEFAULT 0,
    "openPairKey" TEXT,
    "winnerId" TEXT,
    "endReason" "GameMatchEnd",
    "inviteExpiresAt" TIMESTAMP(3) NOT NULL,
    "lastMoveAt" TIMESTAMP(3),
    "inviterSeenAt" TIMESTAMP(3),
    "inviteeSeenAt" TIMESTAMP(3),
    "respondedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GameMatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GameMatch_openPairKey_key" ON "GameMatch"("openPairKey");

-- CreateIndex
CREATE INDEX "GameMatch_inviterId_status_idx" ON "GameMatch"("inviterId", "status");

-- CreateIndex
CREATE INDEX "GameMatch_inviteeId_status_idx" ON "GameMatch"("inviteeId", "status");

-- CreateIndex
CREATE INDEX "GameMatch_circleId_idx" ON "GameMatch"("circleId");

-- CreateIndex
CREATE INDEX "GameMatch_collabId_idx" ON "GameMatch"("collabId");

-- CreateIndex
CREATE INDEX "Notification_gameMatchId_idx" ON "Notification"("gameMatchId");

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_gameMatchId_fkey" FOREIGN KEY ("gameMatchId") REFERENCES "GameMatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameMatch" ADD CONSTRAINT "GameMatch_inviterId_fkey" FOREIGN KEY ("inviterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameMatch" ADD CONSTRAINT "GameMatch_inviteeId_fkey" FOREIGN KEY ("inviteeId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameMatch" ADD CONSTRAINT "GameMatch_circleId_fkey" FOREIGN KEY ("circleId") REFERENCES "Circle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameMatch" ADD CONSTRAINT "GameMatch_collabId_fkey" FOREIGN KEY ("collabId") REFERENCES "CollabBoardPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Exactly one space: a Circle or a Collab, never both, never neither (the same rule as spaceKind).
ALTER TABLE "GameMatch" ADD CONSTRAINT "GameMatch_one_space_check" CHECK (
  ("spaceKind" = 'CIRCLE' AND "circleId" IS NOT NULL AND "collabId" IS NULL)
  OR ("spaceKind" = 'COLLAB' AND "collabId" IS NOT NULL AND "circleId" IS NULL)
);
