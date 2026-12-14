"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Loader2, SkipForward } from "lucide-react";
import { loadTicTacToeDeal, submitTicTacToeGame, type GamesError } from "@/app/actions/games";
import { useGamesText } from "@/components/games/games-text";
import { GameLevelPicker } from "@/components/games/game-level-picker";
import { celebrateGameUnlock } from "@/components/games/celebrate-unlock";
import { TicTacToeBoard, TicTacToeMark } from "@/components/games/tic-tac-toe-board";
import type { DealInitial } from "@/components/games/memory-game";
import { unlockCelebrationSound } from "@/lib/celebration-sound";
import { capturePostHogEvent } from "@/lib/posthog-client";
import { format } from "@/lib/i18n/locales";
import type { GameDifficulty } from "@/lib/games/progress";
import { waitBeforeCheckMs, type PlayDeal } from "@/lib/games/deals";
import { TTT_COLORS, TTT_MARK_MS } from "@/lib/games/tictactoe/palette";
import { TTT_VARIANTS, formatCells } from "@/lib/games/tictactoe/rules";
import {
  TTT_SOLO_COMPUTER,
  TTT_SOLO_PLAYER,
  newTttSoloGame,
  tttSoloComputerStep,
  tttSoloPlayerCells,
  tttSoloPlayerStep,
  type TttSoloGame,
} from "@/lib/games/tictactoe/solo";

// Solo Tic-Tac-Toe against the built-in computer (Games hub Phase 9). The player is X and moves first, on the level's own
// board (3 x 3; 4 x 4 three in a row; 5 x 5 four in a row: tictactoe/rules.ts); after their mark the computer answers as O
// (tictactoe/ai.ts, the level's strength, deterministic for the deal's seed, so the server replays the same game). A
// clear is the player's line: their squares are sent with the deal's ticket once the plausibility floor has passed
// (waitBeforeCheckMs) and the server replays them against the same computer (submitTicTacToeGame); a level it opens is
// celebrated like every other game's. Levels: N = 3 clears each (progress.ts). Nothing is saved on the device: a game
// is short, and leaving it simply leaves it. No scores or timers; only this game's result is shown.

type Status = "playing" | "computer" | "submitting";

/** How long the computer waits after the player's mark before answering (none under reduced motion). */
function answerDelayMs(): number {
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return 0;
  return TTT_MARK_MS + 260;
}

export function TicTacToeSolo({ viewerId, initial }: { viewerId: string; initial: DealInitial }) {
  const { t: words, locale, dir } = useGamesText();
  const t = words.ticTacToe;
  const [progress, setProgress] = useState(initial.progress);
  const [difficulty, setDifficulty] = useState<GameDifficulty>(initial.deal.difficulty);
  const [deal, setDeal] = useState<PlayDeal>(() => ({ ...initial.deal, receivedAt: Date.now() }));
  const [dealCleared, setDealCleared] = useState(initial.cleared);
  const [game, setGame] = useState<TttSoloGame>(() => newTttSoloGame(initial.deal.difficulty));
  const [status, setStatus] = useState<Status>("playing");
  const [verified, setVerified] = useState(false);
  const [unverifiable, setUnverifiable] = useState(false);
  const [solvedAgain, setSolvedAgain] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const requestId = useRef(0);
  const computerTimer = useRef<number | null>(null);
  const flip = useRef(false);
  const started = useRef(new Set<string>());
  const newGameButton = useRef<HTMLButtonElement | null>(null);

  const variant = TTT_VARIANTS[deal.difficulty];

  const announce = useCallback((text: string) => {
    flip.current = !flip.current;
    setAnnouncement(flip.current ? text : `${text} `);
  }, []);

  const errorText = useCallback(
    (code: GamesError | "other") => {
      if (code === "invalid" || code === "not_solved") return t.errors[code];
      return code in words.errors ? words.errors[code] : words.errors.other;
    },
    [t.errors, words.errors],
  );

  useEffect(
    () => () => {
      if (computerTimer.current !== null) window.clearTimeout(computerTimer.current);
    },
    [],
  );

  const over = game.outcome !== "playing";
  useEffect(() => {
    if (over) newGameButton.current?.focus();
  }, [over]);

  const owners = useMemo(() => ({ [TTT_SOLO_PLAYER]: t.ownerYou, [TTT_SOLO_COMPUTER]: t.ownerComputer }) as const, [t]);

  const submit = useCallback(
    async (played: TttSoloGame, forDeal: PlayDeal) => {
      setStatus("submitting");
      setError(null);
      announce(t.announce.checking);
      const id = requestId.current;
      const cells = tttSoloPlayerCells(played.state);
      try {
        const wait = waitBeforeCheckMs("ticTacToe", cells.length, forDeal.receivedAt, Date.now());
        if (wait > 0) await new Promise((resolve) => window.setTimeout(resolve, wait));
        if (id !== requestId.current) return;
        const res = await submitTicTacToeGame({ dealId: forDeal.id, moves: formatCells(cells), ticket: forDeal.ticket });
        if (id !== requestId.current) return;
        setStatus("playing");
        if (res.error) {
          if (res.error === "check_failed") setUnverifiable(true);
          setError(errorText(res.error));
          announce(errorText(res.error));
          return;
        }
        setProgress(res.progress);
        setVerified(true);
        setSolvedAgain(!res.newlyCleared);
        setDealCleared(true);
        announce(`${t.clearedTitle} ${res.newlyCleared ? t.clearedBody : t.clearedAgainBody}`);
        capturePostHogEvent("game_completed", { game: "ticTacToe", difficulty: forDeal.difficulty });
        if (res.unlocked) celebrateGameUnlock({ viewerId, game: "ticTacToe", level: res.unlocked, words, locale, dir });
      } catch {
        if (id !== requestId.current) return;
        setStatus("playing");
        setError(errorText("other"));
      }
    },
    [announce, dir, errorText, locale, t, viewerId, words],
  );

  const showDeal = useCallback((next: PlayDeal, cleared: boolean) => {
    if (computerTimer.current !== null) window.clearTimeout(computerTimer.current);
    computerTimer.current = null;
    setDeal(next);
    setDealCleared(cleared);
    setGame(newTttSoloGame(next.difficulty));
    setStatus("playing");
    setVerified(false);
    setUnverifiable(false);
    setSolvedAgain(false);
    setConfirm(false);
  }, []);

  const loadDeal = useCallback(
    async (level: GameDifficulty, afterId: string | null) => {
      const id = ++requestId.current;
      setLoading(true);
      setError(null);
      try {
        const res = await loadTicTacToeDeal({ difficulty: level, afterId });
        if (id !== requestId.current) return;
        if (res.error) {
          setError(errorText(res.error));
          setDifficulty(deal.difficulty);
          return;
        }
        setProgress(res.progress);
        setDifficulty(level);
        showDeal({ ...res.deal, receivedAt: Date.now() }, res.cleared);
      } catch {
        if (id !== requestId.current) return;
        setError(errorText("other"));
        setDifficulty(deal.difficulty);
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [deal.difficulty, errorText, showDeal],
  );

  const chooseDifficulty = (level: GameDifficulty) => {
    if (level === difficulty || !progress.unlocked.includes(level) || status === "submitting") return;
    setDifficulty(level);
    void loadDeal(level, null);
  };

  const squareText = (who: "you" | "computer", cell: number) =>
    format(t.announce[who], { row: Math.floor(cell / variant.size) + 1, col: (cell % variant.size) + 1 });

  const play = (cell: number) => {
    if (status !== "playing" || loading || over) return;
    const afterPlayer = tttSoloPlayerStep(game, cell);
    if (!afterPlayer) {
      announce(t.announce.taken);
      return;
    }
    if (!started.current.has(deal.id)) {
      started.current.add(deal.id);
      capturePostHogEvent("game_started", { game: "ticTacToe", difficulty: deal.difficulty });
    }
    setError(null);
    setConfirm(false);
    setGame(afterPlayer);
    if (afterPlayer.outcome !== "playing") {
      // A line is celebrated only once the server has confirmed it (submit announces "checking", then the result).
      announce(afterPlayer.outcome === "cleared" ? squareText("you", cell) : `${squareText("you", cell)} ${t.drawTitle}. ${t.drawBody}`);
      if (afterPlayer.outcome === "cleared") {
        // This mark may open a level: let its applause play (celebration-sound.ts needs a tap or key press).
        unlockCelebrationSound();
        void submit(afterPlayer, deal);
      }
      return;
    }
    announce(squareText("you", cell));
    setStatus("computer");
    const forDeal = deal;
    computerTimer.current = window.setTimeout(() => {
      computerTimer.current = null;
      const afterComputer = tttSoloComputerStep(afterPlayer, forDeal.difficulty, forDeal.seed);
      if (!afterComputer) {
        setStatus("playing");
        return;
      }
      const answered = afterComputer.state.moves[afterComputer.state.moves.length - 1];
      setGame(afterComputer);
      setStatus("playing");
      const text = squareText("computer", answered);
      if (afterComputer.outcome === "computer") announce(`${text} ${t.computerTitle}. ${t.computerBody}`);
      else if (afterComputer.outcome === "draw") announce(`${text} ${t.drawTitle}. ${t.drawBody}`);
      else announce(text);
    }, answerDelayMs());
  };

  const askNewGame = () => {
    if (loading || status === "submitting") return;
    if (game.state.moves.length > 0 && !over && !confirm) {
      setConfirm(true);
      return;
    }
    setConfirm(false);
    void loadDeal(deal.difficulty, deal.id);
  };

  const outcome = game.outcome;
  const legendClass = "inline-flex items-center gap-1.5";

  return (
    <div className="space-y-5">
      <GameLevelPicker
        game="ticTacToe"
        difficulty={difficulty}
        progress={progress}
        disabled={status === "submitting"}
        onChoose={chooseDifficulty}
        lockReasonText={t.lockReason}
        clearedCountText={t.clearedCount}
      />

      <div className="space-y-1">
        <p className="text-sm">{format(t.howTo, { connect: variant.connect })}</p>
        <p className="text-sm">{format(t.levelBoards[deal.difficulty], { size: variant.size, connect: variant.connect })}</p>
        <p className="text-sm">{t.soloIntro}</p>
        <p className="text-xs text-foreground-soft">{t.keyboardHint}</p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="flex flex-wrap gap-x-4 gap-y-1">
          <span className={legendClass}>
            <TicTacToeMark player={TTT_SOLO_PLAYER} className="ttt-swatch" />
            {format(t.legend, { owner: t.legendYou, mark: t.markX })}
          </span>
          <span className={legendClass}>
            <TicTacToeMark player={TTT_SOLO_COMPUTER} className="ttt-swatch" />
            {format(t.legend, { owner: t.legendComputer, mark: t.markO })}
          </span>
        </span>
        <span className="font-medium" aria-hidden="true">
          {over ? null : status === "computer" ? t.computerThinking : t.yourTurn}
        </span>
      </div>

      {dealCleared && !verified && game.state.moves.length === 0 && <p className="text-xs text-foreground-soft">{t.alreadyCleared}</p>}

      <TicTacToeBoard
        key={deal.id}
        variant={variant}
        moves={game.state.moves}
        line={game.state.line}
        owners={owners}
        canPlay={status === "playing" && !loading && !over}
        onPlay={play}
      />

      {over && (
        // Below the board, in the page's flow, so the outlined line stays in view. A line is shown as cleared only
        // after the server confirmed it: until then a neutral "checking" line; on a refusal only the error and Retry.
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-line bg-surface p-4 text-center">
          {outcome === "cleared" ? (
            verified ? (
              <>
                <CheckCircle2 size={36} aria-hidden="true" style={{ color: "#15803d" }} />
                <p className="text-lg font-bold">{t.clearedTitle}</p>
                <p className="max-w-[20rem] text-sm">{solvedAgain ? t.clearedAgainBody : t.clearedBody}</p>
              </>
            ) : status === "submitting" ? (
              <p className="inline-flex items-center gap-2 text-sm text-foreground-soft">
                <Loader2 size={16} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
                {t.announce.checking}
              </p>
            ) : null
          ) : (
            <>
              <p className="text-lg font-bold">{outcome === "computer" ? t.computerTitle : t.drawTitle}</p>
              <p className="max-w-[20rem] text-sm">{outcome === "computer" ? t.computerBody : t.drawBody}</p>
            </>
          )}
          <button
            ref={newGameButton}
            type="button"
            onClick={askNewGame}
            disabled={loading || status === "submitting"}
            className="inline-flex min-h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold disabled:opacity-50"
            style={{ background: TTT_COLORS.board, color: "#ffffff" }}
          >
            <SkipForward size={16} aria-hidden="true" />
            {t.newGame}
          </button>
        </div>
      )}

      {!over && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={loading || status === "submitting"}
            onClick={askNewGame}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-medium hover:border-accent hover:text-accent disabled:opacity-50"
          >
            <SkipForward size={16} aria-hidden="true" />
            {t.newGame}
          </button>
        </div>
      )}

      {outcome === "cleared" && !verified && !unverifiable && status === "playing" && error && (
        // A line, but the check didn't go through (offline, a refusal): try it again.
        <button
          type="button"
          onClick={() => {
            unlockCelebrationSound();
            void submit(game, deal);
          }}
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink"
        >
          {t.retry}
        </button>
      )}

      {confirm && (
        <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
          <p className="text-sm">{t.skipConfirm}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={askNewGame}
              disabled={loading}
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-50"
            >
              {t.newGame}
            </button>
            <button type="button" onClick={() => setConfirm(false)} className="inline-flex min-h-11 items-center rounded-full border border-line px-4 text-sm font-medium">
              {t.keepPlaying}
            </button>
          </div>
        </div>
      )}

      {loading && <p className="text-sm text-foreground-soft">{t.loading}</p>}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
