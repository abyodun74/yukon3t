-- Bowling online: Quick game (src/lib/games/bowling/match.ts). A Bowling match is either the ten-frame game (as every
-- match so far) or a Quick game (three throws each at a full rack, the pins added up). The format is stored in the
-- existing nullable "GameMatch"."level" column, like Tic-Tac-Toe's board: NULL = the full game (every existing Bowling
-- row), 'quick' = a Quick game. schema.prisma is unchanged ("level" stays String?); no column, enum, index or table is
-- added, altered or dropped (so no HNSW index is touched). Only the hand-written level CHECK changes:
-- "GameMatch_level_check" (NULL or one of the three Games hub levels) is replaced by "GameMatch_level_format_check",
-- whose first two branches are the old check word for word, plus one new branch: 'quick' on a two-player Bowling game
-- that is not part of a best of three (a Quick game is always a single game). The new check is added BEFORE the old one
-- is dropped, so the table is never without a level rule; it is a strict superset of the old one, so every existing row
-- (which the old check already held to NULL or a level) satisfies it. Every comparison is NULL-safe: "level" IS NULL is
-- its own branch, "gameKey" and "isGroup" are NOT NULL, and the series columns are tested with IS NULL.

ALTER TABLE "GameMatch" ADD CONSTRAINT "GameMatch_level_format_check" CHECK (
  "level" IS NULL
  OR "level" IN ('beginner', 'intermediate', 'expert')
  OR (
    "level" = 'quick'
    AND "gameKey" = 'bowling'
    AND NOT "isGroup"
    AND "seriesGame" IS NULL
    AND "seriesId" IS NULL
  )
);

-- Replaced by "GameMatch_level_format_check" above (same rule for NULL and the three levels).
ALTER TABLE "GameMatch" DROP CONSTRAINT "GameMatch_level_check";
