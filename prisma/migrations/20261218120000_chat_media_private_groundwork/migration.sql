-- Private chat media, Phase 0 groundwork (CLAUDE.md "Private chat media"). Additive only: one new enum type, one new
-- AuditAction value, four nullable columns on "Message" (no default, so every existing row reads NULL = "resolve from
-- mediaUrl" exactly as before), one defaulted column on "UploadRecord" ('public', which every existing record is), and
-- two plain btree indexes for the chat-bucket key refcount. Nothing existing is altered in meaning or dropped, no index
-- is touched (so no HNSW index either), no data is rewritten.
-- Generated with `prisma migrate diff --from-schema <previous schema> --to-schema prisma/schema.prisma --script`
-- (schema to schema, no database).
-- CreateEnum
CREATE TYPE "MessageMediaStorage" AS ENUM ('PUBLIC_LEGACY', 'PUBLIC_REF', 'PRIVATE', 'EXTERNAL');

-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE 'CHAT_MEDIA_ADMIN_VIEWED';

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "mediaContentType" TEXT,
ADD COLUMN     "mediaKey" TEXT,
ADD COLUMN     "mediaStorage" "MessageMediaStorage",
ADD COLUMN     "mediaThumbnailKey" TEXT;

-- AlterTable
ALTER TABLE "UploadRecord" ADD COLUMN     "bucket" TEXT NOT NULL DEFAULT 'public';

-- CreateIndex
CREATE INDEX "Message_mediaKey_idx" ON "Message"("mediaKey");

-- CreateIndex
CREATE INDEX "Message_mediaThumbnailKey_idx" ON "Message"("mediaThumbnailKey");

