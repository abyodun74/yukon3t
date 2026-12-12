-- Idempotent Story and Collab creates (POST /api/stories and POST /api/collab carry a clientRequestId; Muse already has
-- one): a retried or double-sent submission with the same key resolves to the row already stored. Additive only: one
-- nullable column and one unique index on (authorId, clientRequestId) per table. Postgres treats NULLs as distinct, so
-- every existing row (all NULL) is unaffected and many NULLs per author stay allowed. Nothing existing is altered or
-- dropped; no DROP INDEX for the hand-written HNSW indexes. No backfill.

-- AlterTable
ALTER TABLE "Story" ADD COLUMN     "clientRequestId" TEXT;

-- AlterTable
ALTER TABLE "CollabBoardPost" ADD COLUMN     "clientRequestId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Story_authorId_clientRequestId_key" ON "Story"("authorId", "clientRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "CollabBoardPost_authorId_clientRequestId_key" ON "CollabBoardPost"("authorId", "clientRequestId");
