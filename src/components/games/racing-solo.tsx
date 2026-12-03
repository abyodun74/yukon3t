"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { CheckCircle2, SkipForward } from "lucide-react";
import { loadRacingDeal, submitRacingGame, type GamesError } from "@/app/actions/games";
import { useGamesText } from "@/components/games/games-text";
import { GameLevelPicker } from "@/components/games/game-level-picker";
import { celebrateGameUnlock } from "@/components/games/celebrate-unlock";
import { RacingStage, type RaceResult } from "@/components/games/racing-stage";
import { RacingShare } from "@/components/games/racing-share";
import { raceSentence, raceTitle } from "@/components/games/racing-text";
import type { DealInitial } from "@/components/games/memory-game";
import { capturePostHogEvent } from "@/lib/posthog-client";
import { format } from "@/lib/i18n/locales";
import type { GameDifficulty } from "@/lib/games/progress";
import { waitBeforeCheckMs, type PlayDeal } from "@/lib/games/deals";
import { ASSIST_DRIVER, computerGhost } from "@/lib/games/racing/ai";
import { decodeInputs } from "@/lib/games/racing/inputs";
import { GHOST_LOOK, type CarLook } from "@/lib/games/racing/palette";
import { RACING_TRACK_FOR_LEVEL, trackForLevel } from "@/lib/games/racing/solo";

// Solo Ghost Racing against the built-in computer ghost (Games hub Phase 8). Each level has its own track and its own
// computer ghost (racing/ai.ts, driven from the deal's seed with that level's pace and mistakes, computed on this device
// in a few milliseconds and again on the server). A run that finishes ahead of the ghost is a clear: its recorded input
// stream is sent with the deal's ticket once the plausibility floor has passed (waitBeforeCheckMs: the run's own ticks
// at 16 ms each, plus 3 s) and the server replays the run and the ghost (submitRacingGame); a level it opens is celebrated
// like every other game's. Levels: Beginner / Intermediate / Expert, N = 3 clears each (progress.ts).
// Assists: "Accelerate automatically" (on by default for Beginner); "Assisted run" (the car steers itself along the line:
// the accessible way to race, see the FAQ; it is never sent, never opens a level and can't be shared, because the car
// drove its own line; the server refuses one anyway, racing/check.ts, answering "assisted"). No device save: a race is a minute or so, and leaving one simply ends it.
// The time is shown only inside the one race, to say how it ended (racing-text.ts).

type Props = { viewerId: string; initial: DealInitial; car: CarLook; reducedMotion: boolean; announce: (text: string) => void };

type Finished = RaceResult & { assisted: boolean; dealId: string; ticket: string };

export function RacingSolo({ viewerId, initial, car, reducedMotion, announce }: Props) {
  const { t: words, locale, dir } = useGamesText();
  const t = words.racing;
  const [progress, setProgress] = useState(initial.progress);
  const [deal, setDeal] = useState<PlayDeal>(() => ({ ...initial.deal, receivedAt: Date.now() }));
  const [difficulty, setDifficulty] = useState<GameDifficulty>(initial.deal.difficulty);
  const [dealCleared, setDealCleared] = useState(initial.cleared);
  const [autoThrottle, setAutoThrottle] = useState(initial.deal.difficulty === "beginner");
  const [assisted, setAssisted] = useState(false);
  const [racing, setRacing] = useState(false);
  const [finished, setFinished] = useState<Finished | null>(null);
  const [checking, setChecking] = useState(false);
  const [verified, setVerified] = useState<"new" | "again" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const requestId = useRef(0);
  const started = useRef(new Set<string>());

  const track = trackForLevel(deal.difficulty);
  const trackName = t.tracks[RACING_TRACK_FOR_LEVEL[deal.difficulty]];
  const ghostRun = useMemo(() => computerGhost(track, deal.difficulty, deal.seed), [track, deal.difficulty, deal.seed]);
  const ghost = useMemo(
    () => ({ symbols: decodeInputs(ghostRun.stream)!, finishTicks: ghostRun.finishTicks, look: GHOST_LOOK, label: format(t.computerGhost, { level: words.difficulties[deal.difficulty] }) }),
    [ghostRun, t.computerGhost, words.difficulties, deal.difficulty],
  );
  const assist = assisted ? ASSIST_DRIVER : null;

  const errorText = useCallback(
    (code: GamesError | "assisted" | "other") => {
      if (code === "invalid" || code === "not_solved" || code === "assisted") return t.errors[code];
      return code in words.errors ? words.errors[code] : words.errors.other;
    },
    [t.errors, words.errors],
  );

  const submit = useCallback(
    async (run: Finished, forDeal: PlayDeal) => {
      const id = requestId.current;
      setChecking(true);
      setError(null);
      announce(t.checking);
      try {
        const ticks = run.finishTicks ?? 0;
        const wait = waitBeforeCheckMs("racing", ticks, forDeal.receivedAt, Date.now());
        if (wait > 0) await new Promise((resolve) => window.setTimeout(resolve, wait));
        if (id !== requestId.current) return;
        const res = await submitRacingGame({ dealId: forDeal.id, inputs: run.stream, ticket: forDeal.ticket });
        if (id !== requestId.current) return;
        if (res.error) {
          setError(errorText(res.error));
          announce(errorText(res.error));
          return;
        }
        setProgress(res.progress);
        setVerified(res.newlyCleared ? "new" : "again");
        setDealCleared(true);
        capturePostHogEvent("game_completed", { game: "racing", difficulty: forDeal.difficulty });
        if (res.unlocked) celebrateGameUnlock({ viewerId, game: "racing", level: res.unlocked, words, locale, dir });
      } catch {
        if (id === requestId.current) setError(errorText("other"));
      } finally {
        if (id === requestId.current) setChecking(false);
      }
    },
    [announce, dir, errorText, locale, t.checking, viewerId, words],
  );

  const onFinished = (result: RaceResult) => {
    setRacing(false);
    const run: Finished = { ...result, assisted, dealId: deal.id, ticket: deal.ticket };
    setFinished(run);
    setVerified(null);
    announce(`${raceTitle(t, result.outcome)} ${raceSentence(t, result.outcome, result.finishTicks, result.ghostTicks, locale)}`);
    if (result.outcome === "ahead" && !assisted) void submit(run, deal);
  };

  const showDeal = (next: PlayDeal, cleared: boolean) => {
    requestId.current++;
    setDeal(next);
    setDealCleared(cleared);
    setFinished(null);
    setVerified(null);
    setChecking(false);
    setError(null);
  };

  const loadDeal = async (level: GameDifficulty, afterId: string | null) => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const res = await loadRacingDeal({ difficulty: level, afterId });
      if (id !== requestId.current) return;
      if (res.error) {
        setError(errorText(res.error));
        setDifficulty(deal.difficulty);
        return;
      }
      setProgress(res.progress);
      setDifficulty(level);
      if (level !== deal.difficulty) setAutoThrottle(level === "beginner");
      showDeal({ ...res.deal, receivedAt: Date.now() }, res.cleared);
    } catch {
      if (id === requestId.current) {
        setError(errorText("other"));
        setDifficulty(deal.difficulty);
      }
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  };

  const chooseDifficulty = (level: GameDifficulty) => {
    if (level === difficulty || racing || checking || !progress.unlocked.includes(level)) return;
    setDifficulty(level);
    void loadDeal(level, null);
  };

  return (
    <div className="space-y-5">
      <GameLevelPicker
        game="racing"
        difficulty={difficulty}
        progress={progress}
        disabled={racing || checking}
        onChoose={chooseDifficulty}
        lockReasonText={t.lockReason}
        clearedCountText={t.clearedCount}
      />

      <div className="space-y-1">
        <p className="text-sm">{t.soloIntro}</p>
        <p className="text-sm font-medium">{format(t.trackLine, { track: trackName, laps: String(track.laps), metres: String(track.lapMetres) })}</p>
        <details className="text-sm">
          <summary className="min-h-11 cursor-pointer content-center font-medium">{t.rulesTitle}</summary>
          <div className="space-y-1 pt-1">
            <p>{t.howTo}</p>
            <p>{t.controlsHelp}</p>
            <p>{t.roadHelp}</p>
            <p>{t.a11yNote}</p>
          </div>
        </details>
      </div>

      <fieldset className="space-y-2" disabled={racing}>
        <legend className="sr-only">{t.assistsLabel}</legend>
        <label className="flex min-h-11 items-start gap-3 text-sm">
          <input type="checkbox" className="mt-1 h-5 w-5" checked={autoThrottle} onChange={(e) => setAutoThrottle(e.target.checked)} />
          <span>
            <span className="block font-medium">{t.autoThrottle}</span>
            <span className="block text-xs text-foreground-soft">{t.autoThrottleHint}</span>
          </span>
        </label>
        <label className="flex min-h-11 items-start gap-3 text-sm">
          <input type="checkbox" className="mt-1 h-5 w-5" checked={assisted} onChange={(e) => setAssisted(e.target.checked)} />
          <span>
            <span className="block font-medium">{t.assisted}</span>
            <span className="block text-xs text-foreground-soft">{t.assistedHint}</span>
          </span>
        </label>
      </fieldset>

      {dealCleared && !finished && <p className="text-xs text-foreground-soft">{t.alreadyCleared}</p>}
      <p className="text-sm">
        <span className="font-medium">{t.ghostCar}: </span>
        {ghost.label}
      </p>

      <RacingStage
        key={`${deal.id}:${car.id}:${assisted ? "a" : "d"}`}
        track={track}
        trackName={trackName}
        car={car}
        ghost={ghost}
        autoThrottle={autoThrottle}
        assist={assist}
        reducedMotion={reducedMotion}
        disabled={loading || checking}
        onStart={() => {
          setRacing(true);
          setFinished(null);
          setVerified(null);
          setError(null);
          if (!started.current.has(deal.id)) {
            started.current.add(deal.id);
            capturePostHogEvent("game_started", { game: "racing", difficulty: deal.difficulty });
          }
        }}
        onFinished={onFinished}
        announce={announce}
      />

      {finished && (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-line bg-surface p-4 text-center">
          {finished.outcome === "ahead" && !finished.assisted && <CheckCircle2 size={36} aria-hidden="true" className="text-accent" />}
          <p className="text-lg font-bold">{raceTitle(t, finished.outcome)}</p>
          <p className="max-w-[26rem] text-sm">{raceSentence(t, finished.outcome, finished.finishTicks, finished.ghostTicks, locale)}</p>
          {finished.assisted ? (
            <p className="max-w-[26rem] text-xs text-foreground-soft">{t.assistedDone}</p>
          ) : finished.outcome === "ahead" ? (
            <p className="max-w-[26rem] text-sm">{verified === "again" ? t.clearedAgainBody : verified === "new" ? t.clearedBody : checking ? t.checking : null}</p>
          ) : finished.outcome !== "unfinished" ? (
            <p className="max-w-[26rem] text-xs text-foreground-soft">{t.tryAgainBody}</p>
          ) : null}
          {finished.outcome === "ahead" && !finished.assisted && !verified && !checking && error && (
            <button
              type="button"
              onClick={() => void submit(finished, deal)}
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink"
            >
              {t.retry}
            </button>
          )}
          <div className="flex flex-wrap justify-center gap-2">
            {!finished.assisted && finished.finishTicks !== null && (
              <RacingShare track={RACING_TRACK_FOR_LEVEL[deal.difficulty]} inputs={finished.stream} dealId={finished.dealId} ticket={finished.ticket} />
            )}
            <button
              type="button"
              onClick={() => void loadDeal(deal.difficulty, deal.id)}
              disabled={loading || checking}
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink disabled:opacity-50"
            >
              <SkipForward size={16} aria-hidden="true" />
              {t.newRace}
            </button>
          </div>
        </div>
      )}

      {!finished && !racing && (
        <button
          type="button"
          disabled={loading || checking}
          onClick={() => void loadDeal(deal.difficulty, deal.id)}
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-medium hover:border-accent hover:text-accent disabled:opacity-50"
        >
          <SkipForward size={16} aria-hidden="true" />
          {t.newRace}
        </button>
      )}

      {loading && <p className="text-sm text-foreground-soft">{t.loading}</p>}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
