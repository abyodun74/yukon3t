-- Games hub Phase 3, step 3 of 3: the "Game notifications" switch in Settings -> Notifications (User.gameNotifications,
-- read by notifyMatchInvite / notifyMatchTurn in src/lib/games/matches-data.ts). On by default for every account,
-- existing ones included. Additive only: one column with a constant default, nothing altered or dropped. Generated with
-- `prisma migrate diff --from-schema <previous schema> --to-schema prisma/schema.prisma --script` (schema to schema, no
-- database), so it holds no DROP INDEX for the hand-written HNSW indexes.

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "gameNotifications" BOOLEAN NOT NULL DEFAULT true;
