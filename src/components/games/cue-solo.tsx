"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, SkipForward } from "lucide-react";
import {
  loadPoolDeal,
  loadSnookerDeal,
  submitPoolGame,
  submitSnookerGame,
  type GamesError,
} from "@/app/actions/games";
import { useGamesText } from "@/components/games/games-text";
import { GameLevelPicker } from "@/components/games/game-level-picker";
import { celebrateGameUnlock } from "@/components/games/celebrate-unlock";
import { CueTable, type CuePlayback } from "@/components/games/cue-table";
import { cueBallName, cueBallsOnTable, cueStatusLine, describeCueShot, type CueActor } from "@/components/games/cue-text";
import type { DealInitial } from "@/components/games/memory-game";
import { unlockCelebrationSound } from "@/lib/celebration-sound";
import { capturePostHogEvent } from "@/lib/posthog-client";
import type { GameDifficulty } from "@/lib/games/progress";
import { dealView, waitBeforeCheckMs, type PlayDeal } from "@/lib/games/deals";
import { savedGameKey } from "@/lib/games/device-save";
import { CUE_BOT_VERSION, chooseCueBotShot, type CueBotLevel } from "@/lib/games/cue/bot";
import { playCueShot, type ShotOutcome } from "@/lib/games/cue/rules";
import { formatShotList, type Shot } from "@/lib/games/cue/shot";
import { restoreSoloCue, soloOutcome, soloPlayerShots, type SoloGame } from "@/lib/games/cue/solo";
import { createCueSaveStore, restoreCueGame, withCueGame } from "@/lib/games/cue/saved";
import type { CueGameKey } from "@/lib/games/cue/table";

// Solo Pool or Snooker against the built-in computer (Games hub Phase 5). The player breaks; the computer's shots come
// from bot.ts (deterministic for the deal's seed, the state and the shot number, run on this device's main thread: a
// bounded handful of physics tries, a few milliseconds on a desktop), so the server can replay the same game. A clear
// is the player taking the game: the player's shots are sent with the deal's ticket once the plausibility floor has
// passed (waitBeforeCheckMs) and the server replays them against the same computer (submitPoolGame /
// submitSnookerGame); a level it opens is celebrated like every other game's. Levels: Beginner / Intermediate / Expert,
// N = 3 clears each (progress.ts). An unfinished game is saved on this device (cue/saved.ts) and replayed on return.
// Reduced motion: no roll animation, the table jumps straight to where the balls stop. No clocks, no scores.

type Status = "playing" | "submitting";
type Step = { shot: Shot; by: "you" | "computer" };

const YOU: CueActor = { kind: "you" };
const COMPUTER: CueActor = { kind: "computer" };

function reducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

const stores = {
  pool: createCueSaveStore("pool", () => (typeof window === "undefined" ? null : window.localStorage)),
  snooker: createCueSaveStore("snooker", () => (typeof window === "undefined" ? null : window.localStorage)),
};

function bootState(game: CueGameKey, initial: DealInitial, storageKey: string) {
  const saved = stores[game].read(storageKey);
  const level = saved?.difficulty;
  const kept = level && initial.progress.unlocked.includes(level) ? restoreCueGame(game, saved.levels[level], level) : null;
  const view = kept && level ? dealView(game, level, kept.saved.dealId) : null;
  if (!kept || !view) {
    return {
      deal: { ...initial.deal, receivedAt: Date.now() } as PlayDeal,
      cleared: initial.cleared,
      history: [] as Step[],
      restored: false,
      finished: null as SoloGame | null,
    };
  }
  return {
    deal: { ...view, ticket: kept.saved.ticket, receivedAt: kept.saved.receivedAt } as PlayDeal,
    cleared: kept.saved.dealId === initial.deal.id ? initial.cleared : false,
    history: kept.solo.steps.map((s) => ({ shot: s.shot, by: s.by })),
    restored: true,
    // A clear whose check never got through: checked again on mount.
    finished: soloOutcome(kept.solo) === "cleared" ? kept.solo : null,
  };
}

export function CueSolo({ game, viewerId, initial }: { game: CueGameKey; viewerId: string; initial: DealInitial }) {
  const { t: words, locale, dir } = useGamesText();
  const t = words.cue;
  const g = words[game];
  const storageKey = savedGameKey(game, viewerId);
  const [boot] = useState(() => bootState(game, initial, storageKey));
  const [progress, setProgress] = useState(initial.progress);
  const [difficulty, setDifficulty] = useState<GameDifficulty>(boot.deal.difficulty);
  const [deal, setDeal] = useState<PlayDeal>(boot.deal);
  const [dealCleared, setDealCleared] = useState(boot.cleared);
  const [history, setHistory] = useState<Step[]>(boot.history);
  const [status, setStatus] = useState<Status>("playing");
  const [verified, setVerified] = useState(false);
  const [unverifiable, setUnverifiable] = useState(false);
  const [solvedAgain, setSolvedAgain] = useState(false);
  const [restored, setRestored] = useState(boot.restored);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [playback, setPlayback] = useState<CuePlayback | null>(null);
  const requestId = useRef(0);
  const playKey = useRef(0);
  const flip = useRef(false);
  const pendingText = useRef<string | null>(null);
  const started = useRef(new Set<string>(boot.restored ? [boot.deal.id] : []));
  const newGameButton = useRef<HTMLButtonElement | null>(null);

  const solo: SoloGame = useMemo(
    () => restoreSoloCue(game, deal.seed, history) ?? restoreSoloCue(game, deal.seed, [])!,
    [game, deal.seed, history],
  );
  const outcome = soloOutcome(solo);
  const over = outcome !== "playing";
  const busy = playback !== null;
  const computerTurn = !over && solo.state.toMove === 1 && !loading;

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

  const resultTitle = outcome === "cleared" ? g.clearedTitle : outcome === "computer" ? g.computerTitle : t.drawTitle;
  const resultBody =
    outcome === "cleared"
      ? solvedAgain
        ? t.clearedAgainBody
        : solo.state.end === "lost"
          ? g.clearedFoulBody
          : g.clearedBody
      : outcome === "computer"
        ? solo.state.end === "lost"
          ? g.computerFoulBody
          : g.computerBody
        : t.drawBody;

  // Keep the game on this device as it changes (a verified clear, an ended game or an unverifiable one is forgotten;
  // a clear whose check didn't get through stays, so a return checks it again).
  useEffect(() => {
    const saved = stores[game].read(storageKey);
    const keep =
      verified || unverifiable || history.length === 0 || (over && outcome !== "cleared")
        ? null
        : {
            dealId: deal.id,
            ticket: deal.ticket,
            receivedAt: deal.receivedAt,
            bot: CUE_BOT_VERSION,
            shots: formatShotList(history.map((h) => h.shot)),
            by: history.map((h) => (h.by === "you" ? "y" : "c")).join(""),
          };
    stores[game].write(storageKey, withCueGame(saved, deal.difficulty, keep));
  }, [game, storageKey, deal, history, verified, unverifiable, over, outcome]);

  useEffect(() => {
    if (over && !busy) newGameButton.current?.focus();
  }, [over, busy]);

  const submit = useCallback(
    async (played: SoloGame, forDeal: PlayDeal) => {
      setStatus("submitting");
      setError(null);
      announce(t.announce.checking);
      const id = requestId.current;
      const shots = soloPlayerShots(played);
      try {
        const wait = waitBeforeCheckMs(game, shots.length, forDeal.receivedAt, Date.now());
        if (wait > 0) await new Promise((resolve) => window.setTimeout(resolve, wait));
        if (id !== requestId.current) return;
        const input = { dealId: forDeal.id, shots: formatShotList(shots), ticket: forDeal.ticket };
        const res = game === "pool" ? await submitPoolGame(input) : await submitSnookerGame(input);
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
        capturePostHogEvent("game_completed", { game, difficulty: forDeal.difficulty });
        if (res.unlocked) celebrateGameUnlock({ viewerId, game, level: res.unlocked, words, locale, dir });
      } catch {
        if (id !== requestId.current) return;
        setStatus("playing");
        setError(errorText("other"));
      }
    },
    [announce, dir, errorText, game, locale, t, viewerId, words],
  );

  // A game restored from this device that was already cleared (its check never got through): check it now.
  const autoSubmitted = useRef(false);
  useEffect(() => {
    if (autoSubmitted.current || !boot.finished) return;
    autoSubmitted.current = true;
    void submit(boot.finished, boot.deal);
  }, [boot, submit]);

  /** Applies a shot: animated unless reduced motion, then the sentence about it. */
  const applyShot = useCallback(
    (shot: Shot, by: "you" | "computer", out: ShotOutcome) => {
      const after = [...history, { shot, by }];
      const nextSolo = restoreSoloCue(game, deal.seed, after);
      if (!nextSolo) return;
      const shooter = by === "you" ? YOU : COMPUTER;
      const next = nextSolo.state.toMove === 0 ? YOU : COMPUTER;
      let text = describeCueShot(words, game, out.summary, shooter, next, out.state, 0, COMPUTER);
      const result = soloOutcome(nextSolo);
      if (result !== "playing") {
        const body =
          result === "cleared"
            ? nextSolo.state.end === "lost"
              ? g.clearedFoulBody
              : g.clearedBody
            : result === "computer"
              ? nextSolo.state.end === "lost"
                ? g.computerFoulBody
                : g.computerBody
              : t.drawBody;
        text = `${text} ${body}`;
      }
      setHistory(after);
      if (result === "cleared") {
        unlockCelebrationSound();
        void submit(nextSolo, deal);
      }
      if (reducedMotion() || !out.sim.frames) {
        announce(text);
        return;
      }
      pendingText.current = text;
      playKey.current += 1;
      setPlayback({ key: playKey.current, frames: out.sim.frames, ids: out.sim.balls.map((b) => b.id) });
      announce(t.rolling);
    },
    [announce, deal, g, game, history, submit, t, words],
  );

  const onPlaybackDone = useCallback(
    (key: number) => {
      if (key !== playKey.current) return;
      setPlayback(null);
      if (pendingText.current) announce(pendingText.current);
      pendingText.current = null;
    },
    [announce],
  );

  // The computer's turn (after the player's shot has played back, or a game restored on its turn).
  useEffect(() => {
    if (!computerTurn || busy || status !== "playing") return;
    const id = requestId.current;
    const timer = window.setTimeout(
      () => {
        if (id !== requestId.current) return;
        const shot = chooseCueBotShot(solo.state, deal.difficulty as CueBotLevel, deal.seed, solo.steps.length);
        const out = playCueShot(solo.state, shot, !reducedMotion());
        if (out) applyShot(shot, "computer", out);
      },
      reducedMotion() ? 0 : 450,
    );
    return () => window.clearTimeout(timer);
  }, [computerTurn, busy, status, solo, deal, applyShot]);

  const showDeal = useCallback((next: PlayDeal, cleared: boolean) => {
    requestId.current++;
    playKey.current++;
    setPlayback(null);
    setDeal(next);
    setDealCleared(cleared);
    setHistory([]);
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
        const input = { difficulty: level, afterId };
        const res = game === "pool" ? await loadPoolDeal(input) : await loadSnookerDeal(input);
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
    [deal.difficulty, errorText, game, showDeal],
  );

  const chooseDifficulty = (level: GameDifficulty) => {
    if (level === difficulty || !progress.unlocked.includes(level) || status === "submitting") return;
    setDifficulty(level);
    setConfirm(false);
    const kept = restoreCueGame(game, stores[game].read(storageKey)?.levels[level], level);
    const view = kept ? dealView(game, level, kept.saved.dealId) : null;
    if (kept && view) {
      setLoading(false);
      setError(null);
      const forDeal = { ...view, ticket: kept.saved.ticket, receivedAt: kept.saved.receivedAt };
      showDeal(forDeal, false);
      setHistory(kept.solo.steps.map((s) => ({ shot: s.shot, by: s.by })));
      setRestored(true);
      if (soloOutcome(kept.solo) === "cleared") void submit(kept.solo, forDeal);
      return;
    }
    void loadDeal(level, null);
  };

  const shoot = (shot: Shot) => {
    if (status !== "playing" || loading || over || busy || solo.state.toMove !== 0) return;
    const out = playCueShot(solo.state, shot, !reducedMotion());
    if (!out) {
      announce(t.announce.illegal);
      return;
    }
    if (!started.current.has(deal.id)) {
      started.current.add(deal.id);
      capturePostHogEvent("game_started", { game, difficulty: deal.difficulty });
    }
    setError(null);
    setConfirm(false);
    setRestored(false);
    applyShot(shot, "you", out);
  };

  const askNewGame = () => {
    if (loading || status === "submitting") return;
    if (history.length > 0 && !over && !confirm) {
      setConfirm(true);
      return;
    }
    setConfirm(false);
    void loadDeal(deal.difficulty, deal.id);
  };

  const ballName = useCallback((id: number) => cueBallName(words, game, id), [words, game]);
  const turnText = over ? null : busy ? t.rolling : computerTurn ? t.computerThinking : t.yourShot;

  return (
    <div className="space-y-5">
      <GameLevelPicker
        game={game}
        difficulty={difficulty}
        progress={progress}
        disabled={status === "submitting"}
        onChoose={chooseDifficulty}
        lockReasonText={t.lockReason}
        clearedCountText={t.clearedCount}
      />

      <div className="space-y-1">
        <p className="text-sm">{g.howTo}</p>
        <p className="text-sm">{g.soloIntro}</p>
        {game === "snooker" && <p className="text-xs text-foreground-soft">{words.snooker.orderNote}</p>}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>{cueStatusLine(words, solo.state, 0, COMPUTER)}</span>
        <span className="font-medium" aria-hidden="true">
          {turnText}
        </span>
      </div>

      {restored && history.length > 0 && <p className="text-xs text-foreground-soft">{t.restored}</p>}
      {dealCleared && !verified && history.length === 0 && <p className="text-xs text-foreground-soft">{t.alreadyCleared}</p>}

      <CueTable
        key={deal.id}
        game={game}
        state={solo.state}
        canShoot={status === "playing" && !loading && !over && !busy && solo.state.toMove === 0}
        playback={playback}
        onPlaybackDone={onPlaybackDone}
        onShoot={shoot}
        ballName={ballName}
      />

      {over && !busy && (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-line bg-surface p-4 text-center">
          {outcome === "cleared" && <CheckCircle2 size={36} aria-hidden="true" className="text-accent" />}
          <p className="text-lg font-bold">{resultTitle}</p>
          <p className="max-w-[24rem] text-sm">{resultBody}</p>
          {status === "submitting" && <p className="text-xs text-foreground-soft">{t.announce.checking}</p>}
          <button
            ref={newGameButton}
            type="button"
            onClick={askNewGame}
            disabled={loading || status === "submitting"}
            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink disabled:opacity-50"
          >
            <SkipForward size={16} aria-hidden="true" />
            {t.newGame}
          </button>
        </div>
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

      {outcome === "cleared" && !verified && !unverifiable && status === "playing" && error && (
        <button
          type="button"
          onClick={() => {
            unlockCelebrationSound();
            void submit(solo, deal);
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

      <details className="rounded-xl border border-line bg-surface p-3 text-sm">
        <summary className="min-h-11 cursor-pointer content-center font-medium">{t.ballsTitle}</summary>
        <p className="mt-2">{cueBallsOnTable(words, solo.state)}</p>
      </details>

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
