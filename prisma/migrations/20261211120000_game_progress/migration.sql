-- Games hub (/games; rules src/lib/games/progress.ts, actions src/app/actions/games.ts): one person's progress in one
-- solo puzzle game. Additive only: one new table, its unique key and its foreign key; nothing existing is altered or
-- dropped. Generated with `prisma migrate diff --from-schema <previous schema> --to-schema prisma/schema.prisma
-- --script` (schema to schema, no database), so it holds no DROP INDEX for the hand-written HNSW indexes. Only which
-- puzzles the server verified this person solved is stored: no moves, times, attempts or scores. Deleted with the
-- account (ON DELETE CASCADE).

-- CreateTable
CREATE TABLE "GameProgress" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "gameKey" TEXT NOT NULL,
    "clearedPuzzleIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GameProgress_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GameProgress_userId_gameKey_key" ON "GameProgress"("userId", "gameKey");

-- AddForeignKey
ALTER TABLE "GameProgress" ADD CONSTRAINT "GameProgress_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
