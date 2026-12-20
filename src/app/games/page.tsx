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
import { matchGameKeyFor } from "@/lib/games/matches-data";
import { isMatchGame } from "@/lib/games/matches";

// Server Actions used on this page run under its function limit. The costliest are submitChessGame (a node-budgeted
// replay of at most CHESS_SOLO_MAX_PLAYER_MOVES computer answers, ~1.4 s on the dev machine) and submitPoolGame /
// submitSnookerGame (a physics replay of at most CUE_SOLO_MAX_PLAYER_SHOTS player shots with every computer shot worked
// out again; games-cue.test.ts guards the measured bound) and submitWordTilesGame (at most WT_SOLO_MAX_PLAYER_TURNS
// player turns, each answered by one budgeted computer search; word-tiles/solo.test.ts guards the measured bound); Netlify cuts functions at about 26-30 s whatever this says,
// Vercel honours it.
export const maxDuration = 30;

/**
 * The Games hub (Phase 1: solo Sudoku; Phase 2: solo Memory Pairs and Merge; Phase 3: Four in a Row, solo and shared
 * matches, whose list and boards load through actions/game-matches.ts; Phase 4: Chess, solo and shared matches; Phase 5:
 * Pool and Snooker, solo and shared matches; Phase 6: Word Tiles, solo and shared matches; Phase 7: Penalty Shootout, solo
 * and two players on one device; Phase 8: Ghost Racing, solo against the computer's ghost and against runs members shared,
 * whose lists load through actions/game-ghosts.ts; Phase 9: Tic-Tac-Toe, solo and shared matches, and Jigsaw, solo; Phase 10: Blackjack, solo against the dealer, and Bowling, solo against the computer, two to four players on one device, and shared matches since Bowling online). Members only; a guest preview session sees why.
 * `?match=<id>` (a match notification's link) opens that match on its game (matchGameKeyFor: only for one of its two
 * players, else Four in a Row as before); the actions decide whether this person may see it. The browser gets the member's own id (the device-only saved games and the once-only celebration key),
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
        <BackButton fallbackHref="/home" label={dictionary.shell.common.back} />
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
  const [memory, merge, fourInARow, chess, pool, snooker, wordTiles, soccer, racing, ticTacToe, jigsaw, blackjack, bowling] = await Promise.all([
    dealt("memory"),
    dealt("merge"),
    dealt("fourInARow"),
    dealt("chess"),
    dealt("pool"),
    dealt("snooker"),
    dealt("wordTiles"),
    dealt("soccer"),
    dealt("racing"),
    dealt("ticTacToe"),
    dealt("jigsaw"),
    dealt("blackjack"),
    dealt("bowling"),
  ]);
  const requested = (await searchParams).match;
  const openMatchId = typeof requested === "string" && /^[a-z0-9]{1,64}$/i.test(requested) ? requested : null;
  const matchGame = openMatchId ? await matchGameKeyFor(me.id, openMatchId) : null;
  const openMatchGame = matchGame && isMatchGame(matchGame) ? matchGame : "fourInARow";

  return (
    <div className="mx-auto max-w-xl px-4 py-10">
      <BackButton fallbackHref="/home" label={dictionary.shell.common.back} />
      <h1 className="font-display text-2xl font-semibold">{t.title}</h1>
      <p className="mt-1 text-sm text-foreground-soft">{t.intro}</p>
      <GamesHub
        key={openMatchId ?? "hub"}
        viewerId={me.id}
        openMatchId={openMatchId}
        openMatchGame={openMatchGame}
        sudoku={{ progress, puzzle, cleared: cleared.sudoku.includes(puzzle.id) }}
        memory={memory}
        merge={merge}
        fourInARow={fourInARow}
        chess={chess}
        pool={pool}
        snooker={snooker}
        wordTiles={wordTiles}
        soccer={soccer}
        racing={racing}
        ticTacToe={ticTacToe}
        jigsaw={jigsaw}
        blackjack={blackjack}
        bowling={bowling}
      />
    </div>
  );
}
