import { BackButton } from "@/components/back-button";
import { GuestGatedScreen } from "@/components/guest-preview";
import { GamesHub } from "@/components/games/games-hub";
import { getOnboardedUserOrRedirect } from "@/lib/page-guards";
import { getDictionary } from "@/lib/i18n/server";
import { isAccountVerified } from "@/lib/account-verification";
import { progressView, unlockedDifficulties } from "@/lib/games/progress";
import { loadAllClearedPuzzleIds } from "@/lib/games/games-data";
import { nextSudokuPuzzle } from "@/lib/games/sudoku-data";
import { nextDeal, type DealtGame } from "@/lib/games/deals";
import { dealTicketSecret, issueDealTicket } from "@/lib/games/deal-ticket";

/**
 * The Games hub (Phase 1: solo Sudoku; Phase 2: solo Memory Pairs and Merge; Phase 3: Four in a Row, solo and shared
 * matches, whose list and boards load through actions/game-matches.ts). Members only; a guest preview session sees why.
 * `?match=<id>` (a match notification's link) opens that match; the actions decide whether this person may see it. The browser gets the member's own id (the device-only saved games and the once-only celebration key),
 * their own progress counts per game, one Sudoku puzzle's id and givens and one deal's id, seed and opaque ticket
 * (src/lib/games/deal-ticket.ts) per seeded game: never a Sudoku solution, never a User row.
 */
export default async function GamesPage({ searchParams }: { searchParams: Promise<{ match?: string | string[] }> }) {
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

  const cleared = await loadAllClearedPuzzleIds(me.id);
  const progress = progressView(cleared.sudoku, "sudoku");
  // Start on the hardest level open to this person; the board on this device may take over (a saved game).
  const difficulty = unlockedDifficulties(progress.cleared, "sudoku").at(-1) ?? "beginner";
  const puzzle = nextSudokuPuzzle(difficulty, cleared.sudoku);
  const dealt = async (game: DealtGame) => {
    const view = progressView(cleared[game], game);
    const deal = nextDeal(game, unlockedDifficulties(view.cleared, game).at(-1) ?? "beginner", cleared[game]);
    const ticket = await issueDealTicket(dealTicketSecret(), { userId: me.id, game, dealId: deal.id });
    return { progress: view, deal: { ...deal, ticket }, cleared: cleared[game].includes(deal.id) };
  };
  const [memory, merge, fourInARow] = await Promise.all([dealt("memory"), dealt("merge"), dealt("fourInARow")]);
  const requested = (await searchParams).match;
  const openMatchId = typeof requested === "string" && /^[a-z0-9]{1,64}$/i.test(requested) ? requested : null;

  return (
    <div className="mx-auto max-w-xl px-4 py-10">
      <BackButton href="/home" label={dictionary.shell.common.back} />
      <h1 className="font-display text-2xl font-semibold">{t.title}</h1>
      <p className="mt-1 text-sm text-foreground-soft">{t.intro}</p>
      <GamesHub
        key={openMatchId ?? "hub"}
        viewerId={me.id}
        openMatchId={openMatchId}
        sudoku={{ progress, puzzle, cleared: cleared.sudoku.includes(puzzle.id) }}
        memory={memory}
        merge={merge}
        fourInARow={fourInARow}
      />
    </div>
  );
}
