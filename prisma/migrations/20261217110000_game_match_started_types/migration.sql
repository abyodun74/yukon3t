-- Word Tiles group games (3-4 players): the two "game started" bell/push types alone, in their own migration before
-- the table migration (as Phase 3 added GAME_MATCH_INVITE / GAME_MATCH_TURN), so no statement in the same transaction
-- uses a value it adds. Additive only (IF NOT EXISTS, nothing altered or dropped, no index touched). Generated with
-- `prisma migrate diff --from-schema <previous schema> --to-schema prisma/schema.prisma --script`, IF NOT EXISTS added.

ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'GAME_MATCH_STARTED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'GAME_MATCH_STARTED_YOU_FIRST';
