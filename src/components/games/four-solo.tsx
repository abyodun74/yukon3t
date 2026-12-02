"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, SkipForward } from "lucide-react";
import { loadFourDeal, submitFourGame, type GamesError } from "@/app/actions/games";
import { useGamesText } from "@/components/games/games-text";
import { GameLevelPicker } from "@/components/games/game-level-picker";
import { celebrateGameUnlock } from "@/components/games/celebrate-unlock";
import { FourBoard, FourDiscSwatch } from "@/components/games/four-board";
import type { DealInitial } from "@/components/games/memory-game";
import { unlockCelebrationSound } from "@/lib/celebration-sound";
import { capturePostHogEvent } from "@/lib/posthog-client";
import { format } from "@/lib/i18n/locales";
import type { GameDifficulty } from "@/lib/games/progress";
import { waitBeforeCheckMs, type PlayDeal } from "@/lib/games/deals";
import { FOUR_COLORS, fourDropMs } from "@/lib/games/four/palette";
import { landingRows } from "@/lib/games/four/rules";
import {
  SOLO_COMPUTER,
  SOLO_PLAYER,
  newSoloGame,
  soloComputerStep,
  soloPlayerColumns,
  soloPlayerStep,
  type SoloGame,
} from "@/lib/games/four/solo";

// Solo Four in a Row against the built-in computer (Games hub Phase 3). The player has the ring discs and moves first;
// after their disc lands the computer answers (four/ai.ts, the level's strength, deterministic for the deal's seed, so
// the server replays the same game). A clear is the player's four in a row: the player's columns are sent with the
// deal's ticket once the plausibility floor has passed (waitBeforeCheckMs) and the server replays them against the
// same computer (submitFourGame); a level it opens is celebrated like every other game's. Levels: Beginner /
// Intermediate / Expert, N = 3 clears each (progress.ts). Nothing is saved on the device: a game is short, and leaving
// it simply leaves it. No scores or timers; only this game's result is shown.

type Status = "playing" | "computer" | "submitting";

/** How long the computer waits after the player's disc lands before answering (none under reduced motion). */
function answerDelayMs(row: number): number {
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return 0;
  return fourDropMs(row + 1) + 220;
}

export function FourSolo({ viewerId, initial }: { viewerId: string; initial: DealInitial }) {
  const { t: words, locale, dir } = useGamesText();
  const t = words.four;
  const [progress, setProgress] = useState(initial.progress);
  const [difficulty, setDifficulty] = useState<GameDifficulty>(initial.deal.difficulty);
  const [deal, setDeal] = useState<PlayDeal>(() => ({ ...initial.deal, receivedAt: Date.now() }));
  const [dealCleared, setDealCleared] = useState(initial.cleared);
  const [game, setGame] = useState<SoloGame>(newSoloGame);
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

  const owners = useMemo(() => ({ [SOLO_PLAYER]: t.discYou, [SOLO_COMPUTER]: t.discComputer }) as const, [t]);

  const submit = useCallback(
    async (played: SoloGame, forDeal: PlayDeal) => {
      setStatus("submitting");
      setError(null);
      announce(t.announce.checking);
      const id = requestId.current;
      const columns = soloPlayerColumns(played.state);
      try {
        const wait = waitBeforeCheckMs("fourInARow", columns.length, forDeal.receivedAt, Date.now());
        if (wait > 0) await new Promise((resolve) => window.setTimeout(resolve, wait));
        if (id !== requestId.current) return;
        const res = await submitFourGame({ dealId: forDeal.id, moves: columns.join(""), ticket: forDeal.ticket });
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
        capturePostHogEvent("game_completed", { game: "fourInARow", difficulty: forDeal.difficulty });
        if (res.unlocked) celebrateGameUnlock({ viewerId, game: "fourInARow", level: res.unlocked, words, locale, dir });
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
    setGame(newSoloGame());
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
        const res = await loadFourDeal({ difficulty: level, afterId });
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

  const dropText = (who: "you" | "computer", column: number, row: number) =>
    format(t.announce[who], { col: column + 1, row: row + 1 });

  const drop = (column: number) => {
    if (status !== "playing" || loading || over) return;
    const afterPlayer = soloPlayerStep(game, column);
    if (!afterPlayer) {
      announce(format(t.announce.full, { col: column + 1 }));
      return;
    }
    if (!started.current.has(deal.id)) {
      started.current.add(deal.id);
      capturePostHogEvent("game_started", { game: "fourInARow", difficulty: deal.difficulty });
    }
    setError(null);
    setConfirm(false);
    setGame(afterPlayer);
    const rows = landingRows(afterPlayer.state.moves) ?? [];
    const playerRow = rows[rows.length - 1] ?? 0;
    if (afterPlayer.outcome !== "playing") {
      announce(`${dropText("you", column, playerRow)} ${afterPlayer.outcome === "cleared" ? t.clearedTitle : `${t.drawTitle}. ${t.drawBody}`}`);
      if (afterPlayer.outcome === "cleared") {
        // This disc may open a level: let its applause play (celebration-sound.ts needs a tap or key press).
        unlockCelebrationSound();
        void submit(afterPlayer, deal);
      }
      return;
    }
    announce(dropText("you", column, playerRow));
    setStatus("computer");
    const forDeal = deal;
    computerTimer.current = window.setTimeout(() => {
      computerTimer.current = null;
      const afterComputer = soloComputerStep(afterPlayer, forDeal.difficulty, forDeal.seed);
      if (!afterComputer) {
        setStatus("playing");
        return;
      }
      const all = landingRows(afterComputer.state.moves) ?? [];
      const answered = afterComputer.state.moves[afterComputer.state.moves.length - 1];
      setGame(afterComputer);
      setStatus("playing");
      const text = dropText("computer", answered, all[all.length - 1] ?? 0);
      if (afterComputer.outcome === "computer") announce(`${text} ${t.computerTitle}. ${t.computerBody}`);
      else if (afterComputer.outcome === "draw") announce(`${text} ${t.drawTitle}. ${t.drawBody}`);
      else announce(text);
    }, answerDelayMs(playerRow));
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
        game="fourInARow"
        difficulty={difficulty}
        progress={progress}
        disabled={status === "submitting"}
        onChoose={chooseDifficulty}
        lockReasonText={t.lockReason}
        clearedCountText={t.clearedCount}
      />

      <div className="space-y-1">
        <p className="text-sm">{t.howTo}</p>
        <p className="text-sm">{t.soloIntro}</p>
        <p className="text-xs text-foreground-soft">{t.keyboardHint}</p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="flex flex-wrap gap-x-4 gap-y-1">
          <span className={legendClass}>
            <FourDiscSwatch player={SOLO_PLAYER} />
            {format(t.legend, { owner: t.legendYou, mark: t.markRing })}
          </span>
          <span className={legendClass}>
            <FourDiscSwatch player={SOLO_COMPUTER} />
            {format(t.legend, { owner: t.legendComputer, mark: t.markCross })}
          </span>
        </span>
        <span className="font-medium" aria-hidden="true">
          {over ? null : status === "computer" ? t.computerThinking : t.yourTurn}
        </span>
      </div>

      {dealCleared && !verified && game.state.moves.length === 0 && (
        <p className="text-xs text-foreground-soft">{t.alreadyCleared}</p>
      )}

      <div className="relative">
        <FourBoard
          key={deal.id}
          moves={game.state.moves}
          line={game.state.line}
          owners={owners}
          canPlay={status === "playing" && !loading && !over}
          onDrop={drop}
        />
        {over && (
          <div className="four-overlay absolute inset-x-3 bottom-3 flex flex-col items-center gap-2 rounded-2xl bg-white/95 p-4 text-center shadow-[0_12px_30px_rgb(15_23_42/0.35)]">
            {outcome === "cleared" && <CheckCircle2 size={36} aria-hidden="true" style={{ color: "#15803d" }} />}
            <p className="text-lg font-bold" style={{ color: "#172554" }}>
              {outcome === "cleared" ? t.clearedTitle : outcome === "computer" ? t.computerTitle : t.drawTitle}
            </p>
            <p className="max-w-[20rem] text-sm" style={{ color: "#172554" }}>
              {outcome === "cleared"
                ? solvedAgain
                  ? t.clearedAgainBody
                  : t.clearedBody
                : outcome === "computer"
                  ? t.computerBody
                  : t.drawBody}
            </p>
            {status === "submitting" && <p className="text-xs" style={{ color: "#172554" }}>{t.announce.checking}</p>}
            <button
              ref={newGameButton}
              type="button"
              onClick={askNewGame}
              disabled={loading || status === "submitting"}
              className="inline-flex min-h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold disabled:opacity-50"
              style={{ background: FOUR_COLORS.frame, color: "#ffffff" }}
            >
              <SkipForward size={16} aria-hidden="true" />
              {t.newGame}
            </button>
          </div>
        )}
      </div>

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
        // Four in a row, but the check didn't go through (offline, a refusal): try it again.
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
            <button
              type="button"
              onClick={() => setConfirm(false)}
              className="inline-flex min-h-11 items-center rounded-full border border-line px-4 text-sm font-medium"
            >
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
