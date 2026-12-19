-- Ghost Racing runs shared with your connections (no Circle, no Collab; src/lib/games/ghosts-data.ts). Hand-written:
-- schema.prisma is unchanged (the "GameMatchSpace" value CONNECTION already exists, added by
-- 20261221120000_game_match_connection_space, and Prisma can't express CHECK constraints). Nothing is dropped except
-- "GameGhost_one_space_check", which is replaced by "GameGhost_space_check" (added first, so the table is never without a
-- space rule): its CIRCLE and COLLAB branches are the old check word for word, and the only new branch is CONNECTION with
-- neither circleId nor collabId and "spaceKey" = 'connections', so the existing unique (userId, spaceKey, trackKey)
-- means one connections run per person and track. Every existing row satisfies the old check, so it satisfies the new
-- one. The whole expression is wrapped in COALESCE(..., FALSE): a CHECK that evaluates to NULL passes in Postgres, so a
-- NULL can never let a row through. No DROP INDEX, so no hand-written HNSW index is touched; no table, column or index
-- is created or altered.

-- Where a shared run lives: a Circle or a Collab exactly as before (never both), or the owner's connections (neither).
ALTER TABLE "GameGhost" ADD CONSTRAINT "GameGhost_space_check" CHECK (
  COALESCE(
    ("spaceKind" = 'CIRCLE' AND "circleId" IS NOT NULL AND "collabId" IS NULL AND "spaceKey" = 'circle:' || "circleId")
    OR ("spaceKind" = 'COLLAB' AND "collabId" IS NOT NULL AND "circleId" IS NULL AND "spaceKey" = 'collab:' || "collabId")
    OR ("spaceKind" = 'CONNECTION' AND "circleId" IS NULL AND "collabId" IS NULL AND "spaceKey" = 'connections'),
    FALSE
  )
);

-- Replaced by "GameGhost_space_check" above (same CIRCLE and COLLAB rule).
ALTER TABLE "GameGhost" DROP CONSTRAINT "GameGhost_one_space_check";
