-- Word Tiles group games (3-4 players in one Circle or Collab; rules src/lib/games/word-tiles/group.ts and
-- group-match.ts, server half src/lib/games/group-matches-data.ts, actions src/app/actions/game-group-matches.ts).
-- Additive only: one new enum type, two new columns on "GameMatch" ("isGroup" NOT NULL DEFAULT false, so every existing
-- row is a two-player match exactly as before; "groupSeats" nullable), one new table with its indexes and cascading
-- foreign keys. Nothing existing is altered in meaning or dropped, no index is touched (so no HNSW index either).
-- Generated with `prisma migrate diff --from-schema <previous schema> --to-schema prisma/schema.prisma --script`
-- (schema to schema, no database); the CHECK constraints at the end are hand-written (Prisma can't express them).
-- A player row goes with its account (the game goes on without that seat) and with its game.
-- CreateEnum
CREATE TYPE "GameMatchPlayerStatus" AS ENUM ('INVITED', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'OUT');

-- AlterTable
ALTER TABLE "GameMatch" ADD COLUMN     "groupSeats" INTEGER,
ADD COLUMN     "isGroup" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "GameMatchPlayer" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "seat" INTEGER,
    "status" "GameMatchPlayerStatus" NOT NULL DEFAULT 'INVITED',
    "respondedAt" TIMESTAMP(3),
    "seenAt" TIMESTAMP(3),
    "leftAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GameMatchPlayer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GameMatchPlayer_userId_status_idx" ON "GameMatchPlayer"("userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "GameMatchPlayer_matchId_userId_key" ON "GameMatchPlayer"("matchId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "GameMatchPlayer_matchId_seat_key" ON "GameMatchPlayer"("matchId", "seat");

-- AddForeignKey
ALTER TABLE "GameMatchPlayer" ADD CONSTRAINT "GameMatchPlayer_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "GameMatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameMatchPlayer" ADD CONSTRAINT "GameMatchPlayer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- A group game has 3 or 4 seats once started (null before); a two-player match never has any.
ALTER TABLE "GameMatch" ADD CONSTRAINT "GameMatch_group_seats_check" CHECK (
  "groupSeats" IS NULL OR ("isGroup" AND "groupSeats" BETWEEN 3 AND 4)
);

-- Seats are turn positions 0-3.
ALTER TABLE "GameMatchPlayer" ADD CONSTRAINT "GameMatchPlayer_seat_check" CHECK ("seat" IS NULL OR "seat" BETWEEN 0 AND 3);
