-- Games hub Phase 3 (shared Four in a Row matches, src/lib/games/matches-data.ts), step 1 of 2. The two new
-- notification types only, in a migration of their own: Postgres can't use an enum value in the same transaction that
-- added it. IF NOT EXISTS so a re-run (or a value added by hand while recovering) is a no-op. Additive only: nothing is
-- dropped.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'GAME_MATCH_INVITE';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'GAME_MATCH_TURN';
