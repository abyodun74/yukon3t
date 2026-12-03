-- Games hub Phase 6 (Word Tiles), step 2 of 2: one nullable column on "GameMatch", "secretSeed" (32 random bytes as hex,
-- written only when a Word Tiles invite is created; the bag's order and every exchange's re-mix of that match come from
-- it, src/lib/games/word-tiles/match-random.ts). Server-only: never sent to a browser and not in the data export. Null
-- for every other game and for every existing row. Additive only: no default, no backfill, nothing altered or dropped,
-- no index touched (so no HNSW index either). Generated with `prisma migrate diff --from-schema <previous schema>
-- --to-schema prisma/schema.prisma --script` (schema to schema, no database).

-- AlterTable
ALTER TABLE "GameMatch" ADD COLUMN     "secretSeed" TEXT;
