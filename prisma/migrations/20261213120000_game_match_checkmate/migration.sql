-- Games hub Phase 4 (Chess, solo and shared matches; rules src/lib/games/chess/, shared matches src/lib/games/matches.ts):
-- one new value of the "GameMatchEnd" enum for a match won by checkmate. Additive only: nothing is altered, dropped or
-- recreated, no table or index is touched (so no HNSW index either). Chess matches reuse the "GameMatch" table as it is
-- (gameKey 'chess', moves = UCI moves separated by spaces); a chess draw is the existing DRAW value. Generated with
-- `prisma migrate diff --from-schema <previous schema> --to-schema prisma/schema.prisma --script` (schema to schema, no
-- database); IF NOT EXISTS added by hand, as in 20261212120000_game_match_notification_types, so a re-run is harmless.
-- The value is alone in this migration because Postgres can't use a new enum value in the transaction that adds it.

-- AlterEnum
ALTER TYPE "GameMatchEnd" ADD VALUE IF NOT EXISTS 'CHECKMATE';
