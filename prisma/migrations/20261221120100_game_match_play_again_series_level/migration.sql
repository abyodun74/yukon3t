-- Games hub shared two-player matches, step 2 of 2: who moves first, the level played, "play again" and best of three,
-- plus the venue rule for the CONNECTION space added by the migration before this one. Additive only: five nullable
-- columns on "GameMatch" (every existing row gets NULL in each, which means exactly what it meant before: the invitee
-- moves first, no level, not a play-again, not part of a best of three), one plain index, one unique index (Postgres
-- treats NULLs as distinct, so every existing row, all NULL, is unaffected), and CHECK constraints. Nothing existing is
-- dropped except "GameMatch_one_space_check", which is replaced by "GameMatch_venue_check" (added first, so the table is
-- never without a venue rule): its CIRCLE and COLLAB branches are the old check word for word (group games included,
-- exactly as before), and the only new branch is CONNECTION with neither circleId nor collabId and never a group game.
-- No DROP INDEX, so no hand-written HNSW index is touched. The column and index DDL was generated with
-- `prisma migrate diff --from-schema <previous schema> --to-schema prisma/schema.prisma --script` (schema to schema, no
-- database; the enum value it also listed is the previous migration); the CHECK constraints are hand-written (Prisma
-- can't express them). "firstMoverId" and "rematchOfId" have no foreign key on purpose: a player's account deletion
-- already cascades the whole match, and deleting an earlier match must not cascade a later one.

-- AlterTable
ALTER TABLE "GameMatch" ADD COLUMN     "firstMoverId" TEXT,
ADD COLUMN     "level" TEXT,
ADD COLUMN     "rematchOfId" TEXT,
ADD COLUMN     "seriesGame" INTEGER,
ADD COLUMN     "seriesId" TEXT;

-- CreateIndex
CREATE INDEX "GameMatch_rematchOfId_idx" ON "GameMatch"("rematchOfId");

-- CreateIndex
CREATE UNIQUE INDEX "GameMatch_seriesId_seriesGame_key" ON "GameMatch"("seriesId", "seriesGame");


-- Where a match is played: a Circle or a Collab exactly as before (never both, never neither), or between two connected
-- people (CONNECTION: no Circle, no Collab, two-player only).
ALTER TABLE "GameMatch" ADD CONSTRAINT "GameMatch_venue_check" CHECK (
  ("spaceKind" = 'CIRCLE' AND "circleId" IS NOT NULL AND "collabId" IS NULL)
  OR ("spaceKind" = 'COLLAB' AND "collabId" IS NOT NULL AND "circleId" IS NULL)
  OR ("spaceKind" = 'CONNECTION' AND "circleId" IS NULL AND "collabId" IS NULL AND NOT "isGroup")
);

-- Replaced by "GameMatch_venue_check" above (same CIRCLE and COLLAB rule).
ALTER TABLE "GameMatch" DROP CONSTRAINT "GameMatch_one_space_check";

-- The first mover is one of the two players (null = the invitee, as on every row made before this column).
ALTER TABLE "GameMatch" ADD CONSTRAINT "GameMatch_first_mover_check" CHECK (
  "firstMoverId" IS NULL OR "firstMoverId" IN ("inviterId", "inviteeId")
);

-- The level, when one is recorded, is one of the three Games hub levels.
ALTER TABLE "GameMatch" ADD CONSTRAINT "GameMatch_level_check" CHECK (
  "level" IS NULL OR "level" IN ('beginner', 'intermediate', 'expert')
);

-- Best of three: not part of one (both null); its first game (1, no seriesId); or a later game (2-5) pointing at the
-- first game through seriesId. Two-player matches only.
ALTER TABLE "GameMatch" ADD CONSTRAINT "GameMatch_series_check" CHECK (
  ("seriesGame" IS NULL AND "seriesId" IS NULL)
  OR (NOT "isGroup" AND "seriesGame" IS NOT NULL AND "seriesGame" = 1 AND "seriesId" IS NULL)
  OR (NOT "isGroup" AND "seriesGame" IS NOT NULL AND "seriesGame" BETWEEN 2 AND 5 AND "seriesId" IS NOT NULL)
);
