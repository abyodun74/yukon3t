-- Games hub Phase 8 (Ghost Racing: members share a run to a Circle or Collab so others there can race it; rules
-- src/lib/games/racing/, server half src/lib/games/ghosts-data.ts, actions src/app/actions/game-ghosts.ts). Additive
-- only: one new table with its indexes and foreign keys (the existing "GameMatchSpace" enum is reused); nothing existing
-- is altered or dropped. Generated with `prisma migrate diff --from-schema <previous schema> --to-schema
-- prisma/schema.prisma --script` (schema to schema, no database), so it holds no DROP INDEX for the hand-written HNSW
-- indexes; the CHECK constraints at the end are hand-written (Prisma can't express them). A shared run is deleted with
-- its owner's account and with its Circle or Collab (ON DELETE CASCADE).

-- CreateTable
CREATE TABLE "GameGhost" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "spaceKind" "GameMatchSpace" NOT NULL,
    "circleId" TEXT,
    "collabId" TEXT,
    "spaceKey" TEXT NOT NULL,
    "trackKey" TEXT NOT NULL,
    "inputs" TEXT NOT NULL,
    "finishTicks" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GameGhost_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GameGhost_circleId_trackKey_idx" ON "GameGhost"("circleId", "trackKey");

-- CreateIndex
CREATE INDEX "GameGhost_collabId_trackKey_idx" ON "GameGhost"("collabId", "trackKey");

-- CreateIndex
CREATE UNIQUE INDEX "GameGhost_userId_spaceKey_trackKey_key" ON "GameGhost"("userId", "spaceKey", "trackKey");

-- AddForeignKey
ALTER TABLE "GameGhost" ADD CONSTRAINT "GameGhost_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameGhost" ADD CONSTRAINT "GameGhost_circleId_fkey" FOREIGN KEY ("circleId") REFERENCES "Circle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameGhost" ADD CONSTRAINT "GameGhost_collabId_fkey" FOREIGN KEY ("collabId") REFERENCES "CollabBoardPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Exactly one space: a Circle or a Collab, never both, never neither (the same rule as "GameMatch"), and "spaceKey"
-- names that same space, so the unique (userId, spaceKey, trackKey) means one shared run per person, space and track.
ALTER TABLE "GameGhost" ADD CONSTRAINT "GameGhost_one_space_check" CHECK (
  ("spaceKind" = 'CIRCLE' AND "circleId" IS NOT NULL AND "collabId" IS NULL AND "spaceKey" = 'circle:' || "circleId")
  OR ("spaceKind" = 'COLLAB' AND "collabId" IS NOT NULL AND "circleId" IS NULL AND "spaceKey" = 'collab:' || "collabId")
);

-- A finished run: at least one tick, at most the simulation's cap (RACING_MAX_TICKS, 5 minutes of 60 ticks), and a
-- stream no longer than the decoder takes (RACING_MAX_STREAM_CHARS).
ALTER TABLE "GameGhost" ADD CONSTRAINT "GameGhost_run_bounds_check" CHECK (
  "finishTicks" > 0 AND "finishTicks" <= 18000 AND char_length("inputs") BETWEEN 1 AND 20000
);
