-- Games hub Phase 6 (Word Tiles, solo and shared matches; rules src/lib/games/word-tiles/, shared matches
-- src/lib/games/matches.ts), step 1 of 2: one new value of the "GameMatchEnd" enum, FINAL_TALLY (a Word Tiles game that
-- ended by its rules, the bag empty and a rack played out or six turns in a row with no tile placed, taken by the player
-- with more points in THAT game; equal totals are the existing DRAW). Additive only: nothing is altered, dropped or
-- recreated, no table or index is touched (so no HNSW index either). Generated with `prisma migrate diff --from-schema
-- <previous schema> --to-schema prisma/schema.prisma --script` (schema to schema, no database); IF NOT EXISTS added by
-- hand, as in 20261214120000_game_match_cue_ends, so a re-run is harmless. Nothing uses the new value in this
-- transaction (Postgres can't use a new enum value in the transaction that adds it), so it is alone in this migration.

-- AlterEnum
ALTER TYPE "GameMatchEnd" ADD VALUE IF NOT EXISTS 'FINAL_TALLY';
