// The Games hub's progress in the database (GameProgress, one row per person and game), server-only: read by the
// /games page and app/actions/games.ts. Rules (what opens which level) are the pure src/lib/games/progress.ts.

import { prisma } from "@/lib/prisma";
import { GAME_KEYS, isGameKey, type GameKey } from "@/lib/games/registry";

/** The puzzles this person has cleared in this game ([] before their first clear). */
export async function loadClearedPuzzleIds(userId: string, gameKey: GameKey): Promise<string[]> {
  const row = await prisma.gameProgress.findUnique({
    where: { userId_gameKey: { userId, gameKey } },
    select: { clearedPuzzleIds: true },
  });
  return row?.clearedPuzzleIds ?? [];
}

/** Every game's cleared puzzles for this person, in one query (the /games page shows each game's levels). */
export async function loadAllClearedPuzzleIds(userId: string): Promise<Record<GameKey, string[]>> {
  const rows = await prisma.gameProgress.findMany({
    where: { userId },
    select: { gameKey: true, clearedPuzzleIds: true },
  });
  const out = Object.fromEntries(GAME_KEYS.map((key) => [key, [] as string[]])) as Record<GameKey, string[]>;
  for (const row of rows) if (isGameKey(row.gameKey)) out[row.gameKey] = row.clearedPuzzleIds;
  return out;
}

/**
 * Records a verified clear, at most once per puzzle. Creates the person's row if needed (skipDuplicates: two first
 * clears at once create one row), then appends the id with an update guarded on the id not being there yet. Postgres
 * re-checks that guard on the locked row, so of two requests clearing the same puzzle at once exactly one appends it
 * (the other gets P2025, "nothing matched", and counts nothing); and because UPDATE ... RETURNING gives the row as
 * this update left it, `before` is exactly `after` without this puzzle, even with other clears racing in.
 */
export async function recordPuzzleCleared(
  userId: string,
  gameKey: GameKey,
  puzzleId: string,
): Promise<{ newlyCleared: boolean; before: string[]; after: string[] }> {
  await prisma.gameProgress.createMany({ data: [{ userId, gameKey }], skipDuplicates: true });
  try {
    const row = await prisma.gameProgress.update({
      where: { userId_gameKey: { userId, gameKey }, NOT: { clearedPuzzleIds: { has: puzzleId } } },
      data: { clearedPuzzleIds: { push: puzzleId } },
      select: { clearedPuzzleIds: true },
    });
    const after = row.clearedPuzzleIds;
    return { newlyCleared: true, before: after.filter((id) => id !== puzzleId), after };
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code !== "P2025") throw err;
    // Already cleared (a replay, or a second submit of the same solve): nothing changes.
    const current = await loadClearedPuzzleIds(userId, gameKey);
    return { newlyCleared: false, before: current, after: current };
  }
}
