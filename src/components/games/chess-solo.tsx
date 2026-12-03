"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, SkipForward, Undo2 } from "lucide-react";
import { loadChessDeal, submitChessGame, type GamesError } from "@/app/actions/games";
import { useGamesText } from "@/components/games/games-text";
import { GameLevelPicker } from "@/components/games/game-level-picker";
import { celebrateGameUnlock } from "@/components/games/celebrate-unlock";
import { ChessBoard } from "@/components/games/chess-board";
import { ChessCaptured, ChessMoveList, describeMove } from "@/components/games/chess-panels";
import type { DealInitial } from "@/components/games/memory-game";
import { unlockCelebrationSound } from "@/lib/celebration-sound";
import { capturePostHogEvent } from "@/lib/posthog-client";
import { format } from "@/lib/i18n/locales";
import type { GameDifficulty } from "@/lib/games/progress";
import { dealView, waitBeforeCheckMs, type PlayDeal } from "@/lib/games/deals";
import { savedGameKey } from "@/lib/games/device-save";
import { CHESS_BOT_VERSION, type ChessBotLevel } from "@/lib/games/chess/bot";
import { createChessBotRunner, type ChessBotRunner } from "@/lib/games/chess/bot-client";
import { CHESS_COLORS, CHESS_MOVE_MS } from "@/lib/games/chess/palette";
import { formatUciList, newChessGame, type ChessGame } from "@/lib/games/chess/rules";
import { restoreSoloChess, soloOutcome, soloPlayerMoves } from "@/lib/games/chess/solo";
import { createChessSaveStore, restoreChessGame, withChessGame } from "@/lib/games/chess/saved";

// Solo Chess against the built-in computer (Games hub Phase 4). The player has White and moves first; after their move
// the computer answers (bot.ts at the level's strength, deterministic for the deal's seed, computed off the main thread
// in the static worker when it can be: bot-client.ts), so the server can replay the same game. A clear is the player's
// checkmate: the player's moves are sent with the deal's ticket once the plausibility floor has passed
// (waitBeforeCheckMs) and the server replays them against the same computer (submitChessGame); a level it opens is
// celebrated like every other game's. Levels: Beginner / Intermediate / Expert, N = 3 clears each (progress.ts).
// "Take back my move" undoes the player's last move and the computer's answer (solo only; shared matches have no
// takeback). An unfinished game is saved on this device (chess/saved.ts, the Memory/Merge/Four ticket scheme) and
// replayed on return. No clocks, no scores: only this game's result is shown.

type Status = "playing" | "submitting";

const saveStore = createChessSaveStore(() => (typeof window === "undefined" ? null : window.localStorage));

function reducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** Where play starts: a game saved on this device takes over from the server's deal when its level is open. */
function bootState(initial: DealInitial, storageKey: string) {
  const saved = saveStore.read(storageKey);
  const level = saved?.difficulty;
  const kept = level && initial.progress.unlocked.includes(level) ? restoreChessGame(saved.levels[level], level) : null;
  const view = kept && level ? dealView("chess", level, kept.saved.dealId) : null;
  if (!kept || !view) {
    return {
      deal: { ...initial.deal, receivedAt: Date.now() } as PlayDeal,
      cleared: initial.cleared,
      moves: [] as string[],
      restored: false,
      finished: null as ChessGame | null,
    };
  }
  return {
    deal: { ...view, ticket: kept.saved.ticket, receivedAt: kept.saved.receivedAt } as PlayDeal,
    cleared: kept.saved.dealId === initial.deal.id ? initial.cleared : false,
    moves: kept.game.moves.map((m) => m.uci),
    restored: true,
    // A checkmate whose check never got through: checked again on mount.
    finished: soloOutcome(kept.game) === "cleared" ? kept.game : null,
  };
}

export function ChessSolo({ viewerId, initial }: { viewerId: string; initial: DealInitial }) {
  const { t: words, locale, dir } = useGamesText();
  const t = words.chess;
  const storageKey = savedGameKey("chess", viewerId);
  const [boot] = useState(() => bootState(initial, storageKey));
  const [progress, setProgress] = useState(initial.progress);
  const [difficulty, setDifficulty] = useState<GameDifficulty>(boot.deal.difficulty);
  const [deal, setDeal] = useState<PlayDeal>(boot.deal);
  const [dealCleared, setDealCleared] = useState(boot.cleared);
  const [moves, setMoves] = useState<string[]>(boot.moves);
  const [status, setStatus] = useState<Status>("playing");
  const [verified, setVerified] = useState(false);
  const [unverifiable, setUnverifiable] = useState(false);
  const [solvedAgain, setSolvedAgain] = useState(false);
  const [restored, setRestored] = useState(boot.restored);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const requestId = useRef(0);
  const flip = useRef(false);
  const started = useRef(new Set<string>(boot.restored ? [boot.deal.id] : []));
  const runner = useRef<ChessBotRunner | null>(null);
  const newGameButton = useRef<HTMLButtonElement | null>(null);

  const game: ChessGame = useMemo(() => restoreSoloChess(moves) ?? newChessGame(), [moves]);
  const outcome = soloOutcome(game);
  const over = outcome !== "playing";
  // The computer's turn (its answer is being worked out): derived, never stored.
  const computerTurn = !over && game.position.turn === 1 && !loading;

  const drawText = useCallback(
    (g: ChessGame) => {
      const end = g.status.over ? g.status.end : null;
      return end && end !== "checkmate" ? t.draws[end] : t.draws.limit;
    },
    [t.draws],
  );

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

  useEffect(() => {
    runner.current = createChessBotRunner();
    return () => {
      runner.current?.dispose();
      runner.current = null;
    };
  }, []);

  // Keep the game on this device as it changes. A verified clear, a lost or drawn game and an unverifiable one are
  // forgotten; a checkmate whose check didn't get through stays, so a return checks it again (below).
  useEffect(() => {
    const saved = saveStore.read(storageKey);
    const keep =
      verified || unverifiable || moves.length === 0 || (over && outcome !== "cleared")
        ? null
        : { dealId: deal.id, ticket: deal.ticket, receivedAt: deal.receivedAt, bot: CHESS_BOT_VERSION, moves: formatUciList(moves) };
    saveStore.write(storageKey, withChessGame(saved, deal.difficulty, keep));
  }, [storageKey, deal, moves, verified, unverifiable, over, outcome]);

  useEffect(() => {
    if (over) newGameButton.current?.focus();
  }, [over]);

  const submit = useCallback(
    async (played: ChessGame, forDeal: PlayDeal) => {
      setStatus("submitting");
      setError(null);
      announce(t.announce.checking);
      const id = requestId.current;
      const playerMoves = soloPlayerMoves(played);
      try {
        const wait = waitBeforeCheckMs("chess", playerMoves.length, forDeal.receivedAt, Date.now());
        if (wait > 0) await new Promise((resolve) => window.setTimeout(resolve, wait));
        if (id !== requestId.current) return;
        const res = await submitChessGame({ dealId: forDeal.id, moves: formatUciList(playerMoves), ticket: forDeal.ticket });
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
        capturePostHogEvent("game_completed", { game: "chess", difficulty: forDeal.difficulty });
        if (res.unlocked) celebrateGameUnlock({ viewerId, game: "chess", level: res.unlocked, words, locale, dir });
      } catch {
        if (id !== requestId.current) return;
        setStatus("playing");
        setError(errorText("other"));
      }
    },
    [announce, dir, errorText, locale, t, viewerId, words],
  );

  // A game restored from this device that was already a checkmate (its check never got through): check it now.
  const autoSubmitted = useRef(false);
  useEffect(() => {
    if (autoSubmitted.current || !boot.finished) return;
    autoSubmitted.current = true;
    void submit(boot.finished, boot.deal);
  }, [boot, submit]);

  // The computer's turn (after the player's move, or a game restored on its turn): asked off the main thread.
  useEffect(() => {
    if (!computerTurn) return;
    const id = requestId.current;
    const forDeal = deal;
    const history = moves;
    const timer = window.setTimeout(
      () => {
        const run = runner.current;
        if (!run) return;
        void run.move(history, forDeal.difficulty as ChessBotLevel, forDeal.seed).then((answer) => {
          if (id !== requestId.current || !answer) return;
          const next = [...history, answer];
          const after = restoreSoloChess(next);
          if (!after) return;
          setMoves(next);
          const played = after.moves[after.moves.length - 1];
          const text = describeMove(played, "computer", t);
          const result = soloOutcome(after);
          if (result === "computer") announce(`${text} ${t.computerTitle}. ${t.computerBody}`);
          else if (result === "draw") announce(`${text} ${t.drawTitle}. ${drawText(after)}`);
          else announce(after.status.check ? `${text} ${t.inCheck}` : text);
        });
      },
      reducedMotion() ? 0 : CHESS_MOVE_MS + 120,
    );
    return () => window.clearTimeout(timer);
  }, [computerTurn, moves, deal, t, announce, drawText]);

  const showDeal = useCallback((next: PlayDeal, cleared: boolean) => {
    requestId.current++;
    setDeal(next);
    setDealCleared(cleared);
    setMoves([]);
    setStatus("playing");
    setVerified(false);
    setUnverifiable(false);
    setSolvedAgain(false);
    setRestored(false);
    setConfirm(false);
  }, []);

  const loadDeal = useCallback(
    async (level: GameDifficulty, afterId: string | null) => {
      const id = ++requestId.current;
      setLoading(true);
      setError(null);
      try {
        const res = await loadChessDeal({ difficulty: level, afterId });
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
    setConfirm(false);
    const kept = restoreChessGame(saveStore.read(storageKey)?.levels[level], level);
    const view = kept ? dealView("chess", level, kept.saved.dealId) : null;
    if (kept && view) {
      setLoading(false);
      setError(null);
      showDeal({ ...view, ticket: kept.saved.ticket, receivedAt: kept.saved.receivedAt }, false);
      setMoves(kept.game.moves.map((m) => m.uci));
      setRestored(true);
      if (soloOutcome(kept.game) === "cleared") void submit(kept.game, { ...view, ticket: kept.saved.ticket, receivedAt: kept.saved.receivedAt });
      return;
    }
    void loadDeal(level, null);
  };

  const play = (uci: string) => {
    if (status !== "playing" || loading || over || computerTurn) return;
    const next = [...moves, uci];
    const after = restoreSoloChess(next);
    if (!after) {
      announce(t.announce.illegal);
      return;
    }
    if (!started.current.has(deal.id)) {
      started.current.add(deal.id);
      capturePostHogEvent("game_started", { game: "chess", difficulty: deal.difficulty });
    }
    setError(null);
    setConfirm(false);
    setRestored(false);
    setMoves(next);
    const played = after.moves[after.moves.length - 1];
    const text = describeMove(played, "you", t);
    const result = soloOutcome(after);
    if (result === "cleared") {
      announce(`${text} ${t.clearedTitle}`);
      // This move may open a level: let its applause play (celebration-sound.ts needs a tap or key press).
      unlockCelebrationSound();
      void submit(after, deal);
    } else if (result === "draw") announce(`${text} ${t.drawTitle}. ${drawText(after)}`);
    else announce(text);
  };

  const takeBack = () => {
    if (status !== "playing" || loading || computerTurn || moves.length === 0 || outcome === "cleared") return;
    // Back to the player's turn: their last move and the computer's answer (if it came).
    const cut = moves.length % 2 === 0 ? moves.length - 2 : moves.length - 1;
    requestId.current++;
    setMoves(moves.slice(0, Math.max(0, cut)));
    setConfirm(false);
    setError(null);
    announce(t.announce.takenBack);
  };

  const askNewGame = () => {
    if (loading || status === "submitting") return;
    if (moves.length > 0 && !over && !confirm) {
      setConfirm(true);
      return;
    }
    setConfirm(false);
    void loadDeal(deal.difficulty, deal.id);
  };

  return (
    <div className="space-y-5">
      <GameLevelPicker
        game="chess"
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
        <span>{format(t.youPlay, { side: t.sides.white })}</span>
        <span className="font-medium" aria-hidden="true">
          {over ? null : computerTurn ? t.computerThinking : game.status.check ? t.inCheck : t.yourTurn}
        </span>
      </div>

      {restored && moves.length > 0 && <p className="text-xs text-foreground-soft">{t.restored}</p>}
      {dealCleared && !verified && moves.length === 0 && <p className="text-xs text-foreground-soft">{t.alreadyCleared}</p>}

      <div className="relative">
        <ChessBoard
          key={deal.id}
          game={game}
          orientation={0}
          playerColor={0}
          canMove={status === "playing" && !loading && !over && !computerTurn}
          onMove={play}
          announce={announce}
        />
        {over && (
          <div className="chess-overlay absolute inset-x-3 top-1/3 flex flex-col items-center gap-2 rounded-2xl bg-white/95 p-4 text-center shadow-[0_12px_30px_rgb(15_23_42/0.35)]">
            {outcome === "cleared" && <CheckCircle2 size={36} aria-hidden="true" style={{ color: "#15803d" }} />}
            <p className="text-lg font-bold" style={{ color: CHESS_COLORS.text }}>
              {outcome === "cleared" ? t.clearedTitle : outcome === "computer" ? t.computerTitle : t.drawTitle}
            </p>
            <p className="max-w-[20rem] text-sm" style={{ color: CHESS_COLORS.text }}>
              {outcome === "cleared"
                ? solvedAgain
                  ? t.clearedAgainBody
                  : t.clearedBody
                : outcome === "computer"
                  ? t.computerBody
                  : drawText(game)}
            </p>
            {status === "submitting" && (
              <p className="text-xs" style={{ color: CHESS_COLORS.text }}>
                {t.announce.checking}
              </p>
            )}
            <button
              ref={newGameButton}
              type="button"
              onClick={askNewGame}
              disabled={loading || status === "submitting"}
              className="inline-flex min-h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold disabled:opacity-50"
              style={{ background: CHESS_COLORS.frame, color: "#ffffff" }}
            >
              <SkipForward size={16} aria-hidden="true" />
              {t.newGame}
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {outcome !== "cleared" && (
          <button
            type="button"
            disabled={loading || status !== "playing" || computerTurn || moves.length === 0}
            onClick={takeBack}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-medium hover:border-accent hover:text-accent disabled:opacity-50"
          >
            <Undo2 size={16} aria-hidden="true" className="rtl:-scale-x-100" />
            {t.takeBack}
          </button>
        )}
        {!over && (
          <button
            type="button"
            disabled={loading || status === "submitting"}
            onClick={askNewGame}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-medium hover:border-accent hover:text-accent disabled:opacity-50"
          >
            <SkipForward size={16} aria-hidden="true" />
            {t.newGame}
          </button>
        )}
      </div>

      {outcome === "cleared" && !verified && !unverifiable && status === "playing" && error && (
        // Checkmate, but the check didn't go through (offline, a refusal): try it again.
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

      <div className="grid gap-4 sm:grid-cols-2">
        <ChessCaptured game={game} />
        <ChessMoveList game={game} />
      </div>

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
