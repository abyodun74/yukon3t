-- Cipher Quest (src/lib/circle-quest.ts): a Circle's shared progress through a cooperative puzzle quest. Additive
-- only: one new table, its unique key and its foreign key; nothing existing is altered or dropped. Hand-written to
-- match what `prisma migrate diff --from-schema <previous schema> --to-schema prisma/schema.prisma --script` produces
-- for the schema change; it holds no DROP INDEX for the hand-written HNSW indexes. Only shared progress is stored:
-- no user id, no attempts, no per-person standing.

-- CreateTable
CREATE TABLE "CircleQuestProgress" (
    "id" TEXT NOT NULL,
    "circleId" TEXT NOT NULL,
    "questKey" TEXT NOT NULL,
    "currentLevel" INTEGER NOT NULL DEFAULT 1,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CircleQuestProgress_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CircleQuestProgress_circleId_questKey_key" ON "CircleQuestProgress"("circleId", "questKey");

-- AddForeignKey
ALTER TABLE "CircleQuestProgress" ADD CONSTRAINT "CircleQuestProgress_circleId_fkey" FOREIGN KEY ("circleId") REFERENCES "Circle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
