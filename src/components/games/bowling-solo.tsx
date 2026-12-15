"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, FastForward, Loader2, SkipForward } from "lucide-react";
import { loadBowlingDeal, submitBowlingGame, type GamesError } from "@/app/actions/games";
import { useGamesText } from "@/components/games/games-text";
import { GameLevelPicker } from "@/components/games/game-level-picker";
import { celebrateGameUnlock } from "@/components/games/celebrate-unlock";
import { BowlingLane } from "@/components/games/bowling-lane";
import { BowlingScoresheet } from "@/components/games/bowling-scoresheet";
import { useBowlingPlayback } from "@/components/games/bowling-playback";
import { countsAfter, describeThrow } from "@/components/games/bowling-text";
import type { DealInitial } from "@/components/games/memory-game";
import { unlockCelebrationSound } from "@/lib/celebration-sound";
import { capturePostHogEvent } from "@/lib/posthog-client";
import { format } from "@/lib/i18n/locales";
import type { GameDifficulty } from "@/lib/games/progress";
import { dealView, waitBeforeCheckMs, type PlayDeal } from "@/lib/games/deals";
import { savedGameKey } from "@/lib/games/device-save";
import { BOWLING_BOT_VERSION } from "@/lib/games/bowling/bot";
import { FULL_RACK } from "@/lib/games/bowling/physics";
import { totals, type BowlingGame } from "@/lib/games/bowling/game";
import { BALL_COLORS } from "@/lib/games/bowling/palette";
import { formatRolls, type Roll } from "@/lib/games/bowling/roll";
import { BOWLING_SOLO_COMPUTER, BOWLING_SOLO_PLAYER, newBowlingSolo, replayBowlingSolo, soloOutcome } from "@/lib/games/bowling/solo";
import { createBowlingSaveStore, restoreBowlingGame, withBest, withBowlingGame } from "@/lib/games/bowling/saved";

// Solo Bowling against the computer (Games hub Phase 10). The person and the computer take frames in turn, the person
// first; the computer's throws come from bot.ts (deterministic for the deal's seed and its throw number, aim noise by
// level) and every throw is released with the same seeded wobble (game.ts), so the server replays exactly this game from
// the person's aimed throws. A clear is a higher total than the computer's after ten frames each (a tie clears nothing):
// the throws are sent with the deal's ticket once the plausibility floor has passed (waitBeforeCheckMs) and the server
// replays them (submitBowlingGame); a level it opens is celebrated like every other game's (N = 3, progress.ts).
// On this device only (saved.ts, one key per person, cleared on sign-out): the unfinished game per level, and the
// person's own highest total per level, shown only to them on this screen, never sent anywhere or compared with anyone.
// The result shows below the lane, and "cleared" only once the server confirmed it. Reduced motion: no playback.

type Status = "playing" | "submitting";

const store = createBowlingSaveStore(() => (typeof window === "undefined" ? null : window.localStorage));

function reducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function bootState(initial: DealInitial, key: string) {
  const saved = store.read(key);
  const level = saved?.difficulty;
  const kept = level && initial.progress.unlocked.includes(level) ? restoreBowlingGame(saved.levels[level], level) : null;
  const view = kept && level ? dealView("bowling", level, kept.saved.dealId) : null;
  if (!kept || !view) {
    return { deal: { ...initial.deal, receivedAt: Date.now() } as PlayDeal, cleared: initial.cleared, rolls: [] as Roll[], restored: false, finished: null as BowlingGame | null };
  }
  const rolls = kept.game.throws.filter((th) => th.player === BOWLING_SOLO_PLAYER).map((th) => th.aimed);
  return {
    deal: { ...view, ticket: kept.saved.ticket, receivedAt: kept.saved.receivedAt } as PlayDeal,
    cleared: kept.saved.dealId === initial.deal.id ? initial.cleared : false,
    rolls,
    restored: true,
    finished: soloOutcome(kept.game) === "cleared" ? kept.game : null,
  };
}

export function BowlingSolo({ viewerId, initial }: { viewerId: string; initial: DealInitial }) {
  const { t: words, locale, dir } = useGamesText();
  const t = words.bowling;
  const key = savedGameKey("bowling", viewerId);
  const [boot] = useState(() => bootState(initial, key));
  const [progress, setProgress] = useState(initial.progress);
  const [difficulty, setDifficulty] = useState<GameDifficulty>(boot.deal.difficulty);
  const [deal, setDeal] = useState<PlayDeal>(boot.deal);
  const [dealCleared, setDealCleared] = useState(boot.cleared);
  const [rolls, setRolls] = useState<Roll[]>(boot.rolls);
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

  const announce = useCallback((text: string) => {
    flip.current = !flip.current;
    setAnnouncement(flip.current ? text : `${text} `);
  }, []);
  const { playback, pending, enqueue, onPlaybackDone, skip, clear } = useBowlingPlayback(announce);

  const game: BowlingGame = useMemo(
    () => replayBowlingSolo(deal.difficulty, deal.seed, rolls) ?? newBowlingSolo(deal.seed),
    [deal.difficulty, deal.seed, rolls],
  );
  const outcome = soloOutcome(game);
  const over = outcome !== "playing";
  const showingResult = over && pending === 0;
  const names = useMemo(() => [t.you, t.computer], [t.you, t.computer]);
  const [you, computer] = totals(game);
  // The person's own highest total at this level (this device only): what was kept before this deal, and this game's
  // total once it is over (the effect below keeps it too).
  const storedBest = useMemo(() => store.read(key)?.best[deal.difficulty] ?? null, [key, deal]);
  const best = over ? Math.max(storedBest ?? 0, you) : storedBest;

  const errorText = useCallback(
    (code: GamesError | "other") => {
      if (code === "invalid" || code === "not_solved") return t.errors[code];
      return code in words.errors ? words.errors[code] : words.errors.other;
    },
    [t.errors, words.errors],
  );

  // Keep the game on this device as it changes (a verified clear, an ended or unverifiable one is forgotten; a clear
  // whose check didn't get through stays, so a return checks it again), and the level's own highest total once a game
  // is over.
  useEffect(() => {
    const saved = store.read(key);
    const keep =
      verified || unverifiable || rolls.length === 0 || (over && outcome !== "cleared")
        ? null
        : { dealId: deal.id, ticket: deal.ticket, receivedAt: deal.receivedAt, bot: BOWLING_BOT_VERSION, rolls: formatRolls(rolls) };
    let next = withBowlingGame(saved, deal.difficulty, keep);
    if (over) next = withBest(next, deal.difficulty, totals(game)[BOWLING_SOLO_PLAYER]);
    store.write(key, next);
  }, [key, deal, rolls, verified, unverifiable, over, outcome, game]);

  const submit = useCallback(
    async (played: Roll[], forDeal: PlayDeal) => {
      setStatus("submitting");
      setError(null);
      const id = requestId.current;
      try {
        const wait = waitBeforeCheckMs("bowling", played.length, forDeal.receivedAt, Date.now());
        if (wait > 0) await new Promise((resolve) => window.setTimeout(resolve, wait));
        if (id !== requestId.current) return;
        const res = await submitBowlingGame({ dealId: forDeal.id, rolls: formatRolls(played), ticket: forDeal.ticket });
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
        capturePostHogEvent("game_completed", { game: "bowling", difficulty: forDeal.difficulty });
        if (res.unlocked) celebrateGameUnlock({ viewerId, game: "bowling", level: res.unlocked, words, locale, dir });
      } catch {
        if (id !== requestId.current) return;
        setStatus("playing");
        setError(errorText("other"));
      }
    },
    [announce, dir, errorText, locale, viewerId, words],
  );

  const autoSubmitted = useRef(false);
  useEffect(() => {
    if (autoSubmitted.current || !boot.finished) return;
    autoSubmitted.current = true;
    void submit(boot.rolls, boot.deal);
  }, [boot, submit]);

  const roll = (aimed: Roll) => {
    if (game.turn !== BOWLING_SOLO_PLAYER || over || pending > 0 || status !== "playing" || loading) return;
    const nextRolls = [...rolls, aimed];
    const next = replayBowlingSolo(deal.difficulty, deal.seed, nextRolls);
    if (!next) return;
    if (!started.current.has(deal.id)) {
      started.current.add(deal.id);
      capturePostHogEvent("game_started", { game: "bowling", difficulty: deal.difficulty });
    }
    unlockCelebrationSound();
    setError(null);
    setConfirm(false);
    setRestored(false);
    setRolls(nextRolls);
    const fresh = next.throws.slice(game.throws.length);
    enqueue(
      fresh.map((thrown) => ({
        thrown,
        ballColor: BALL_COLORS[thrown.player],
        text: describeThrow(t, names[thrown.player], thrown, thrown.before === FULL_RACK),
      })),
      reducedMotion(),
    );
    const result = soloOutcome(next);
    if (result === "cleared") void submit(nextRolls, deal);
  };

  const showDeal = useCallback(
    (next: PlayDeal, cleared: boolean) => {
      requestId.current++;
      clear();
      setDeal(next);
      setDealCleared(cleared);
      setRolls([]);
      setStatus("playing");
      setVerified(false);
      setUnverifiable(false);
      setSolvedAgain(false);
      setRestored(false);
      setConfirm(false);
    },
    [clear],
  );

  const loadDeal = useCallback(
    async (level: GameDifficulty, afterId: string | null) => {
      const id = ++requestId.current;
      setLoading(true);
      setError(null);
      try {
        const res = await loadBowlingDeal({ difficulty: level, afterId });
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
    const saved = store.read(key);
    const kept = restoreBowlingGame(saved?.levels[level], level);
    const view = kept ? dealView("bowling", level, kept.saved.dealId) : null;
    if (kept && view) {
      setLoading(false);
      setError(null);
      const forDeal = { ...view, ticket: kept.saved.ticket, receivedAt: kept.saved.receivedAt };
      const keptRolls = kept.game.throws.filter((th) => th.player === BOWLING_SOLO_PLAYER).map((th) => th.aimed);
      showDeal(forDeal, false);
      setRolls(keptRolls);
      setRestored(true);
      if (soloOutcome(kept.game) === "cleared") void submit(keptRolls, forDeal);
      return;
    }
    void loadDeal(level, null);
  };

  const askNewGame = () => {
    if (loading || status === "submitting") return;
    if (rolls.length > 0 && !over && !confirm) {
      setConfirm(true);
      return;
    }
    setConfirm(false);
    void loadDeal(deal.difficulty, deal.id);
  };

  const turnText = over ? null : game.turn === BOWLING_SOLO_COMPUTER || pending > 0 ? t.turn.computer : t.turn.you;
  const totalsText = { you, computer };

  return (
    <div className="space-y-5">
      <GameLevelPicker
        game="bowling"
        difficulty={difficulty}
        progress={progress}
        disabled={status === "submitting"}
        onChoose={chooseDifficulty}
        lockReasonText={t.lockReason}
        clearedCountText={t.clearedCount}
      />

      <div className="space-y-1">
        <p className="text-sm">{t.soloIntro}</p>
        <p className="text-sm">{t.levelRules[deal.difficulty]}</p>
        <details className="text-sm">
          <summary className="min-h-11 cursor-pointer content-center font-medium">{t.rulesTitle}</summary>
          <div className="space-y-1 pt-1">
            <p>{t.howTo}</p>
            <p>{t.scoringHelp}</p>
          </div>
        </details>
      </div>

      <p className="text-sm">
        {best === null ? t.ownBestNone : format(t.ownBest, { n: best })} <span className="text-xs text-foreground-soft">{t.ownBestNote}</span>
      </p>

      <BowlingScoresheet names={names} counts={countsAfter(game, game.throws.length - pending)} turn={over ? null : game.turn} />

      {turnText && (
        <p className="text-sm font-medium" aria-hidden="true">
          {turnText}
        </p>
      )}
      {restored && rolls.length > 0 && <p className="text-xs text-foreground-soft">{t.restored}</p>}
      {dealCleared && !verified && rolls.length === 0 && <p className="text-xs text-foreground-soft">{t.alreadyCleared}</p>}

      <BowlingLane
        standing={game.standing}
        ballColor={BALL_COLORS[game.turn ?? BOWLING_SOLO_PLAYER]}
        who={game.turn === BOWLING_SOLO_COMPUTER ? t.turn.computer : t.turn.you}
        canRoll={!over && game.turn === BOWLING_SOLO_PLAYER && pending === 0 && status === "playing" && !loading}
        turnKey={`${deal.id}:${game.counts[BOWLING_SOLO_PLAYER].length === 0 ? "start" : "go"}`}
        playback={playback}
        onPlaybackDone={onPlaybackDone}
        onRoll={roll}
      />

      {pending > 0 && (
        <button
          type="button"
          onClick={skip}
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-medium hover:border-accent hover:text-accent"
        >
          <FastForward size={16} aria-hidden="true" />
          {t.skip}
        </button>
      )}

      {showingResult && (
        // Below the lane, in the page's flow. A game is shown as cleared only after the server confirmed it.
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-line bg-surface p-4 text-center">
          {outcome === "cleared" ? (
            verified ? (
              <>
                <CheckCircle2 size={36} aria-hidden="true" className="text-accent" />
                <p className="text-lg font-bold">{t.clearedTitle}</p>
                <p className="max-w-[24rem] text-sm">{solvedAgain ? t.clearedAgainBody : format(t.clearedBody, totalsText)}</p>
              </>
            ) : status === "submitting" ? (
              <p className="inline-flex items-center gap-2 text-sm text-foreground-soft">
                <Loader2 size={16} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
                {t.checking}
              </p>
            ) : null
          ) : (
            <>
              <p className="text-lg font-bold">{outcome === "computer" ? t.computerTitle : t.tieTitle}</p>
              <p className="max-w-[24rem] text-sm">{format(outcome === "computer" ? t.computerBody : t.tieBody, totalsText)}</p>
            </>
          )}
          <button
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
          onClick={() => void submit(rolls, deal)}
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
