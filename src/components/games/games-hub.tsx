"use client";

import { useId, useState, useSyncExternalStore, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { useGamesText } from "@/components/games/games-text";
import { SudokuGame, type SudokuInitial } from "@/components/games/sudoku-game";
import { MemoryGame, type DealInitial } from "@/components/games/memory-game";
import { MergeGame } from "@/components/games/merge-game";
import { FourGame } from "@/components/games/four-game";
import { ChessGame } from "@/components/games/chess-game";
import { CueGame } from "@/components/games/cue-game";
import { WordTilesGame } from "@/components/games/word-tiles-game";
import { SoccerGame } from "@/components/games/soccer-game";
import { RacingGame } from "@/components/games/racing-game";
import { TicTacToeGame } from "@/components/games/tic-tac-toe-game";
import { JigsawGame } from "@/components/games/jigsaw-game";
import { BlackjackGame } from "@/components/games/blackjack-game";
import { BowlingGame } from "@/components/games/bowling-game";
import type { MatchGame } from "@/lib/games/matches";
import { GAMES, isGameKey, type GameKey } from "@/lib/games/registry";

// The Games hub: a game picker (a native <select>, so it stays usable with any number of games) and the chosen
// game's board. Phase 1: solo Sudoku; Phase 2: solo Memory Pairs and Merge; Phase 3: Four in a Row (solo, and shared
// matches with someone from a Circle or Collab; a match link, `/games?match=<id>`, opens it straight away); Phase 4:
// Chess (solo against the computer at three levels, and shared matches the same way); Phase 5: Pool and Snooker (the
// same two modes; the 3D table's three.js code is loaded only inside the cue table with a dynamic import); Phase 6: Word
// Tiles (the same two modes; its half-megabyte dictionary is loaded only on its screen with a dynamic import); Phase 7:
// Penalty Shootout (solo against the computer, or two players on one device; its 3D pitch's three.js code is loaded only
// inside the pitch with a dynamic import); Phase 8: Ghost Racing (time trials against the computer's ghost, and races
// against runs members shared to a Circle or Collab; its 3D track's three.js code is loaded only inside the race stage
// with a dynamic import); Phase 9: Tic-Tac-Toe (solo against the computer, and shared matches) and Jigsaw (solo picture
// puzzles drawn from the deal's seed); Phase 10: Blackjack (solo against the dealer, nothing staked) and Bowling (solo
// against the computer and two to four players on one device; its 3D lane's three.js code is loaded only inside the lane
// stage with a dynamic import; Bowling online adds shared matches, which a match link opens like the others). A new game is one entry in
// src/lib/games/registry.ts plus its board here (BOARDS is typed by GameKey, so a registered game without a board
// doesn't compile). Switching games unmounts the old board (its unfinished game is already saved on this device).

export type GamesHubProps = {
  viewerId: string;
  sudoku: SudokuInitial;
  memory: DealInitial;
  merge: DealInitial;
  fourInARow: DealInitial;
  chess: DealInitial;
  pool: DealInitial;
  snooker: DealInitial;
  wordTiles: DealInitial;
  soccer: DealInitial;
  racing: DealInitial;
  ticTacToe: DealInitial;
  jigsaw: DealInitial;
  blackjack: DealInitial;
  bowling: DealInitial;
  /** A match to open (from a notification's link): starts on its game (`openMatchGame`), "With someone". */
  openMatchId: string | null;
  openMatchGame: MatchGame;
};

const noSubscription = () => () => {};

/** False on the server and during hydration, true after: a board reads this device's saved game when it mounts. */
function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}

const BOARDS: Record<GameKey, (props: GamesHubProps) => ReactNode> = {
  sudoku: ({ viewerId, sudoku }) => <SudokuGame viewerId={viewerId} initial={sudoku} />,
  memory: ({ viewerId, memory }) => <MemoryGame viewerId={viewerId} initial={memory} />,
  merge: ({ viewerId, merge }) => <MergeGame viewerId={viewerId} initial={merge} />,
  fourInARow: ({ viewerId, fourInARow, openMatchId, openMatchGame }) => (
    <FourGame viewerId={viewerId} initial={fourInARow} openMatchId={openMatchGame === "fourInARow" ? openMatchId : null} />
  ),
  chess: ({ viewerId, chess, openMatchId, openMatchGame }) => (
    <ChessGame viewerId={viewerId} initial={chess} openMatchId={openMatchGame === "chess" ? openMatchId : null} />
  ),
  pool: ({ viewerId, pool, openMatchId, openMatchGame }) => (
    <CueGame game="pool" viewerId={viewerId} initial={pool} openMatchId={openMatchGame === "pool" ? openMatchId : null} />
  ),
  snooker: ({ viewerId, snooker, openMatchId, openMatchGame }) => (
    <CueGame game="snooker" viewerId={viewerId} initial={snooker} openMatchId={openMatchGame === "snooker" ? openMatchId : null} />
  ),
  wordTiles: ({ viewerId, wordTiles, openMatchId, openMatchGame }) => (
    <WordTilesGame viewerId={viewerId} initial={wordTiles} openMatchId={openMatchGame === "wordTiles" ? openMatchId : null} />
  ),
  soccer: ({ viewerId, soccer }) => <SoccerGame viewerId={viewerId} initial={soccer} />,
  racing: ({ viewerId, racing }) => <RacingGame viewerId={viewerId} initial={racing} />,
  ticTacToe: ({ viewerId, ticTacToe, openMatchId, openMatchGame }) => (
    <TicTacToeGame viewerId={viewerId} initial={ticTacToe} openMatchId={openMatchGame === "ticTacToe" ? openMatchId : null} />
  ),
  jigsaw: ({ viewerId, jigsaw }) => <JigsawGame viewerId={viewerId} initial={jigsaw} />,
  blackjack: ({ viewerId, blackjack }) => <BlackjackGame viewerId={viewerId} initial={blackjack} />,
  bowling: ({ viewerId, bowling, openMatchId, openMatchGame }) => (
    <BowlingGame viewerId={viewerId} initial={bowling} openMatchId={openMatchGame === "bowling" ? openMatchId : null} />
  ),
};

export function GamesHub(props: GamesHubProps) {
  const { t, locale, dir } = useGamesText();
  const [game, setGame] = useState<GameKey>(props.openMatchId ? props.openMatchGame : GAMES[0].key);
  const selectId = useId();
  const hydrated = useHydrated();

  return (
    <section lang={locale} dir={dir} className="mt-6 space-y-5">
      <div className="space-y-1.5">
        <label htmlFor={selectId} className="block text-sm font-medium">
          {t.gameLabel}
        </label>
        <div className="relative">
          <select
            id={selectId}
            value={game}
            onChange={(e) => {
              if (isGameKey(e.target.value)) setGame(e.target.value);
            }}
            className="min-h-11 w-full appearance-none rounded-xl border border-line bg-surface py-2.5 pe-10 ps-3 text-base font-medium shadow-[var(--shadow-sm)] outline-none focus:border-accent"
          >
            {GAMES.map((entry) => (
              <option key={entry.key} value={entry.key}>
                {t.names[entry.key]}
              </option>
            ))}
          </select>
          <ChevronDown
            size={18}
            aria-hidden="true"
            className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-foreground-soft"
          />
        </div>
      </div>
      {hydrated ? (
        <div key={game}>{BOARDS[game](props)}</div>
      ) : (
        <div aria-busy="true" className="space-y-3">
          <p className="text-sm text-foreground-soft">{t.loading}</p>
          <div className="mx-auto aspect-square w-full max-w-[30rem] rounded-[1.1rem] bg-line" />
        </div>
      )}
    </section>
  );
}
