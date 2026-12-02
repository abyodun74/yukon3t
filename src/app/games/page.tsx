import { BackButton } from "@/components/back-button";
import { GuestGatedScreen } from "@/components/guest-preview";
import { GamesHub } from "@/components/games/games-hub";
import { getOnboardedUserOrRedirect } from "@/lib/page-guards";
import { getDictionary } from "@/lib/i18n/server";
import { isAccountVerified } from "@/lib/account-verification";
import { progressView, unlockedDifficulties } from "@/lib/games/progress";
import { loadClearedPuzzleIds } from "@/lib/games/games-data";
import { nextSudokuPuzzle } from "@/lib/games/sudoku-data";

/**
 * The Games hub (Phase 1: solo Sudoku). Members only; a guest preview session sees why. The browser gets the
 * member's own id (the device-only saved board and the once-only celebration key), their own progress counts and one
 * puzzle's id and givens: never a solution, never a User row.
 */
export default async function GamesPage() {
  const me = await getOnboardedUserOrRedirect();
  // Members only: a guest preview session (src/lib/guest-preview.ts) sees why, and how to join.
  if (me.isGuestPreview) return <GuestGatedScreen kind="games" />;
  const dictionary = await getDictionary();
  const t = dictionary.games;

  if (!isAccountVerified(me)) {
    return (
      <div className="mx-auto max-w-xl px-4 py-10">
        <BackButton href="/home" label={dictionary.shell.common.back} />
        <h1 className="font-display text-2xl font-semibold">{t.title}</h1>
        <p className="mt-3 text-sm text-foreground-soft">{t.verifyFirst}</p>
      </div>
    );
  }

  const clearedIds = await loadClearedPuzzleIds(me.id, "sudoku");
  const progress = progressView(clearedIds);
  // Start on the hardest level open to this person; the board on this device may take over (a saved game).
  const difficulty = unlockedDifficulties(progress.cleared).at(-1) ?? "beginner";
  const puzzle = nextSudokuPuzzle(difficulty, clearedIds);

  return (
    <div className="mx-auto max-w-xl px-4 py-10">
      <BackButton href="/home" label={dictionary.shell.common.back} />
      <h1 className="font-display text-2xl font-semibold">{t.title}</h1>
      <p className="mt-1 text-sm text-foreground-soft">{t.intro}</p>
      <GamesHub
        viewerId={me.id}
        sudoku={{ progress, puzzle, cleared: clearedIds.includes(puzzle.id) }}
      />
    </div>
  );
}
