-- Lost in Translation (src/lib/lost-in-translation.ts): the cooperative word game two connected people play from their
-- 1:1 chat. Additive only: one enum, two new tables, their indexes and foreign keys; nothing existing is altered or
-- dropped. Hand-written to match what `prisma migrate diff --from-schema <previous schema> --to-schema
-- prisma/schema.prisma --script` produces for the schema change; it holds no DROP INDEX for the hand-written HNSW
-- indexes. Only shared pair progress is stored: no answers, no attempts, nothing per person.
--
-- "LostInTranslationGame_openPairId_key" is a plain unique index on a column that holds the pair id only while a game
-- is OPEN (NULL after): NULLs never collide, so it allows one open game per pair without a partial index.

-- CreateEnum
CREATE TYPE "LostInTranslationStatus" AS ENUM ('OPEN', 'COMPLETED', 'ENDED');

-- CreateTable
CREATE TABLE "LostInTranslationPair" (
    "id" TEXT NOT NULL,
    "userAId" TEXT NOT NULL,
    "userBId" TEXT NOT NULL,
    "level" INTEGER NOT NULL DEFAULT 1,
    "finishedConceptKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LostInTranslationPair_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LostInTranslationGame" (
    "id" TEXT NOT NULL,
    "pairId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "openPairId" TEXT,
    "level" INTEGER NOT NULL,
    "round" INTEGER NOT NULL DEFAULT 1,
    "conceptKeys" TEXT[],
    "status" "LostInTranslationStatus" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "LostInTranslationGame_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LostInTranslationPair_userBId_idx" ON "LostInTranslationPair"("userBId");

-- CreateIndex
CREATE UNIQUE INDEX "LostInTranslationPair_userAId_userBId_key" ON "LostInTranslationPair"("userAId", "userBId");

-- CreateIndex
CREATE UNIQUE INDEX "LostInTranslationGame_messageId_key" ON "LostInTranslationGame"("messageId");

-- CreateIndex
CREATE UNIQUE INDEX "LostInTranslationGame_openPairId_key" ON "LostInTranslationGame"("openPairId");

-- CreateIndex
CREATE INDEX "LostInTranslationGame_pairId_idx" ON "LostInTranslationGame"("pairId");

-- AddForeignKey
ALTER TABLE "LostInTranslationPair" ADD CONSTRAINT "LostInTranslationPair_userAId_fkey" FOREIGN KEY ("userAId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LostInTranslationPair" ADD CONSTRAINT "LostInTranslationPair_userBId_fkey" FOREIGN KEY ("userBId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LostInTranslationGame" ADD CONSTRAINT "LostInTranslationGame_pairId_fkey" FOREIGN KEY ("pairId") REFERENCES "LostInTranslationPair"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LostInTranslationGame" ADD CONSTRAINT "LostInTranslationGame_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

