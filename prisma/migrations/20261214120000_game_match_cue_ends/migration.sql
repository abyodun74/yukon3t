-- Games hub Phase 5 (Pool and Snooker, solo and shared matches; rules src/lib/games/cue/, shared matches
-- src/lib/games/matches.ts): four new values of the "GameMatchEnd" enum for how a cue match was taken: the 8 potted
-- legally (EIGHT_BALL) or early / with a foul (EIGHT_BALL_FOUL, the other player takes it), the final black potted
-- legally (FINAL_BLACK) or with a foul (FINAL_BLACK_FOUL). Additive only: nothing is altered, dropped or recreated, no
-- table or index is touched (so no HNSW index either). Cue matches reuse the "GameMatch" table as it is (gameKey
-- 'pool' / 'snooker', moves = shot tokens separated by spaces, src/lib/games/cue/shot.ts); a draw (the shot limit) is
-- the existing DRAW value. Generated with `prisma migrate diff --from-schema <previous schema> --to-schema
-- prisma/schema.prisma --script` (schema to schema, no database); IF NOT EXISTS added by hand, as in
-- 20261213120000_game_match_checkmate, so a re-run is harmless. Nothing uses the new values in this transaction
-- (Postgres can't use a new enum value in the transaction that adds it), so they are alone in this migration.

-- AlterEnum
ALTER TYPE "GameMatchEnd" ADD VALUE IF NOT EXISTS 'EIGHT_BALL';
ALTER TYPE "GameMatchEnd" ADD VALUE IF NOT EXISTS 'EIGHT_BALL_FOUL';
ALTER TYPE "GameMatchEnd" ADD VALUE IF NOT EXISTS 'FINAL_BLACK';
ALTER TYPE "GameMatchEnd" ADD VALUE IF NOT EXISTS 'FINAL_BLACK_FOUL';
