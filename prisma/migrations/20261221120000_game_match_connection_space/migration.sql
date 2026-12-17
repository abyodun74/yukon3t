-- Games hub shared matches between two connected people outside any Circle or Collab, step 1 of 2: the new
-- "GameMatchSpace" value only, in a migration of its own, because Postgres can't use an enum value in the same
-- transaction that added it (the venue CHECK in the next migration names it). IF NOT EXISTS added by hand so a re-run
-- (or a value added by hand while recovering) is a no-op. Generated with `prisma migrate diff --from-schema <previous
-- schema> --to-schema prisma/schema.prisma --script` (schema to schema, no database). Additive only: nothing is
-- altered in meaning, dropped or recreated, no table or index is touched (so no HNSW index either). "GameGhost" also
-- uses this enum; its "GameGhost_one_space_check" only accepts CIRCLE (with circleId) or COLLAB (with collabId), so it
-- keeps refusing a CONNECTION row.

-- AlterEnum
ALTER TYPE "GameMatchSpace" ADD VALUE IF NOT EXISTS 'CONNECTION';
