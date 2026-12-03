"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { CheckCircle2, ChevronRight, SkipForward } from "lucide-react";
import { loadSoccerDeal, submitSoccerGame, type GamesError } from "@/app/actions/games";
import { useGamesText } from "@/components/games/games-text";
import { GameLevelPicker } from "@/components/games/game-level-picker";
import { celebrateGameUnlock } from "@/components/games/celebrate-unlock";
import { SoccerPitch, type SoccerCelebration, type SoccerPlayback } from "@/components/games/soccer-pitch";
import { SoccerTally } from "@/components/games/soccer-tally";
import { describeKick } from "@/components/games/soccer-text";
import type { KitLook } from "@/components/games/soccer-renderer";
import type { DealInitial } from "@/components/games/memory-game";
import { unlockCelebrationSound } from "@/lib/celebration-sound";
import { capturePostHogEvent } from "@/lib/posthog-client";
import { format } from "@/lib/i18n/locales";
import type { GameDifficulty } from "@/lib/games/progress";
import { dealView, waitBeforeCheckMs, type PlayDeal } from "@/lib/games/deals";
import { savedGameKey } from "@/lib/games/device-save";
import { SOCCER_BOT_VERSION } from "@/lib/games/soccer/bot";
import { formatDive, formatKick, type KickRecord } from "@/lib/games/soccer/shootout";
import { playerRole, replaySoccerSolo, soccerSoloOutcome, type SoccerSolo as SoloGame } from "@/lib/games/soccer/solo";
import { createSoccerSaveStore, restoreSoccerGame, withSoccerGame } from "@/lib/games/soccer/saved";
import { CLUBS, clubById, kickerFor, opponentClub, type Club } from "@/lib/games/soccer/teams";
import type { Dive, Kick } from "@/lib/games/soccer/resolver";

// The solo Penalty Shootout against the built-in computer (Games hub Phase 7). The player kicks first; on every kick
// the player makes ONE choice (a kick when it's their turn to shoot, a dive when the computer shoots) and the
// computer's half comes from bot.ts (deterministic for the deal's seed, the kick number and the player's earlier
// choices, a few loops on the main thread), so the server replays exactly this shootout. After each kick the result
// stays on the pitch (a goal celebration, or a quieter beat after a save or a miss) until "Next kick": there is no
// clock anywhere. A clear is taking the shootout: the player's choices are sent with the deal's ticket once the
// plausibility floor has passed (waitBeforeCheckMs) and the server replays them (submitSoccerGame); a level it opens
// is celebrated like every other game's. Levels: Beginner / Intermediate / Expert, N = 3 clears each (progress.ts). An
// unfinished shootout is saved on this device (soccer/saved.ts). Reduced motion: no playback, the result shows at once.

type Status = "playing" | "submitting";

const store = createSoccerSaveStore(() => (typeof window === "undefined" ? null : window.localStorage));

function reducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export function kitOf(club: Club, keeper: boolean, number: number): KitLook {
  return keeper
    ? { shirt: club.kit.keeperShirt, shorts: club.kit.shorts, trim: club.kit.trim, numberInk: club.kit.keeperNumber, number }
    : { shirt: club.kit.shirt, shorts: club.kit.shorts, trim: club.kit.trim, numberInk: club.kit.number, number };
}

/** Who kicks and who keeps on kick number `kickNo` (0-based) of a shootout between `clubs`. */
export function sidesFor(state: { kicks: readonly KickRecord[] }, kickNo: number, clubs: [Club, Club]) {
  const kickerSide = (kickNo % 2) as 0 | 1;
  const nth = state.kicks.slice(0, kickNo).filter((k) => k.kicker === kickerSide).length;
  const kickClub = clubs[kickerSide];
  const keepClub = clubs[1 - kickerSide];
  const taker = kickerFor(kickClub, nth);
  return { kickerSide, kickClub, keepClub, taker, keeper: keepClub.keeper };
}

function bootState(initial: DealInitial, key: string) {
  const saved = store.read(key);
  const level = saved?.difficulty;
  const kept = level && initial.progress.unlocked.includes(level) ? restoreSoccerGame(saved.levels[level], level) : null;
  const view = kept && level ? dealView("soccer", level, kept.saved.dealId) : null;
  if (!kept || !view) {
    return { deal: { ...initial.deal, receivedAt: Date.now() } as PlayDeal, cleared: initial.cleared, tokens: [] as string[], club: CLUBS[0].id, restored: false, finished: null as SoloGame | null };
  }
  return {
    deal: { ...view, ticket: kept.saved.ticket, receivedAt: kept.saved.receivedAt } as PlayDeal,
    cleared: kept.saved.dealId === initial.deal.id ? initial.cleared : false,
    tokens: kept.solo.tokens,
    club: kept.saved.club,
    restored: true,
    finished: soccerSoloOutcome(kept.solo) === "cleared" ? kept.solo : null,
  };
}

export function SoccerSolo({ viewerId, initial }: { viewerId: string; initial: DealInitial }) {
  const { t: words, locale, dir } = useGamesText();
  const t = words.soccer;
  const key = savedGameKey("soccer", viewerId);
  const [boot] = useState(() => bootState(initial, key));
  const [progress, setProgress] = useState(initial.progress);
  const [difficulty, setDifficulty] = useState<GameDifficulty>(boot.deal.difficulty);
  const [deal, setDeal] = useState<PlayDeal>(boot.deal);
  const [dealCleared, setDealCleared] = useState(boot.cleared);
  const [tokens, setTokens] = useState<string[]>(boot.tokens);
  const [clubId, setClubId] = useState(boot.club);
  const [status, setStatus] = useState<Status>("playing");
  const [verified, setVerified] = useState(false);
  const [unverifiable, setUnverifiable] = useState(false);
  const [solvedAgain, setSolvedAgain] = useState(false);
  const [restored, setRestored] = useState(boot.restored);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [playback, setPlayback] = useState<SoccerPlayback | null>(null);
  /** The last kick stays on the pitch until "Next kick" (null = choosing). */
  const [showing, setShowing] = useState<boolean>(false);
  const [celebration, setCelebration] = useState<SoccerCelebration | null>(null);
  const requestId = useRef(0);
  const playKey = useRef(0);
  const flip = useRef(false);
  const started = useRef(new Set<string>(boot.restored ? [boot.deal.id] : []));
  const nextButton = useRef<HTMLButtonElement | null>(null);
  const clubSelect = useId();

  const solo: SoloGame = useMemo(
    () => replaySoccerSolo(deal.difficulty, deal.seed, tokens) ?? replaySoccerSolo(deal.difficulty, deal.seed, [])!,
    [deal.difficulty, deal.seed, tokens],
  );
  const club = clubById(clubId) ?? CLUBS[0];
  const rival = useMemo(() => opponentClub(club.id, deal.seed), [club.id, deal.seed]);
  const clubs = useMemo<[Club, Club]>(() => [club, rival], [club, rival]);
  const outcome = soccerSoloOutcome(solo);
  const over = outcome !== "playing";
  const busy = playback !== null;
  const role = !over && !busy && !showing && status === "playing" && !loading ? playerRole(solo) : null;
  const last = solo.state.kicks.at(-1) ?? null;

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

  // Keep the shootout on this device as it changes (a verified clear, an ended or unverifiable one is forgotten; a
  // clear whose check didn't get through stays, so a return checks it again).
  useEffect(() => {
    const saved = store.read(key);
    const keep =
      verified || unverifiable || tokens.length === 0 || (over && outcome !== "cleared")
        ? null
        : { dealId: deal.id, ticket: deal.ticket, receivedAt: deal.receivedAt, bot: SOCCER_BOT_VERSION, club: club.id, tokens: tokens.join(" ") };
    store.write(key, withSoccerGame(saved, deal.difficulty, keep));
  }, [key, deal, tokens, verified, unverifiable, over, outcome, club.id]);

  const submit = useCallback(
    async (played: SoloGame, forDeal: PlayDeal) => {
      setStatus("submitting");
      setError(null);
      announce(t.checking);
      const id = requestId.current;
      try {
        const wait = waitBeforeCheckMs("soccer", played.tokens.length, forDeal.receivedAt, Date.now());
        if (wait > 0) await new Promise((resolve) => window.setTimeout(resolve, wait));
        if (id !== requestId.current) return;
        const res = await submitSoccerGame({ dealId: forDeal.id, choices: played.tokens.join(" "), ticket: forDeal.ticket });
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
        capturePostHogEvent("game_completed", { game: "soccer", difficulty: forDeal.difficulty });
        if (res.unlocked) celebrateGameUnlock({ viewerId, game: "soccer", level: res.unlocked, words, locale, dir });
      } catch {
        if (id !== requestId.current) return;
        setStatus("playing");
        setError(errorText("other"));
      }
    },
    [announce, dir, errorText, locale, t, viewerId, words],
  );

  const autoSubmitted = useRef(false);
  useEffect(() => {
    if (autoSubmitted.current || !boot.finished) return;
    autoSubmitted.current = true;
    void submit(boot.finished, boot.deal);
  }, [boot, submit]);

  const kickText = useCallback(
    (state: SoloGame["state"], kickNo: number) => {
      const record = state.kicks[kickNo];
      const { kickClub, taker } = sidesFor(state, kickNo, clubs);
      return describeKick(t, kickNo + 1, kickClub.short, taker, record.result);
    },
    [t, clubs],
  );

  const settle = useCallback(
    (next: SoloGame) => {
      const kickNo = next.state.kicks.length - 1;
      const record = next.state.kicks[kickNo];
      const scorer = clubs[record.kicker];
      let text = kickText(next.state, kickNo);
      const result = soccerSoloOutcome(next);
      if (result === "cleared") text = `${text} ${format(t.clearedBody, { you: String(next.state.goals[0]), them: String(next.state.goals[1]) })}`;
      else if (result === "computer") text = `${text} ${format(t.computerBody, { you: String(next.state.goals[0]), them: String(next.state.goals[1]) })}`;
      else if (result === "draw") text = `${text} ${t.drawBody}`;
      announce(text);
      const kind = record.result.outcome === "goal" ? "goal" : record.result.outcome === "saved" ? "saved" : "miss";
      setCelebration({ key: next.state.kicks.length, kind, flash: scorer.kit.shirt, club: scorer.short, seed: deal.seed ^ next.state.kicks.length });
    },
    [announce, kickText, t, deal.seed, clubs],
  );

  const choose = (token: string) => {
    if (!role) return;
    const next = replaySoccerSolo(deal.difficulty, deal.seed, [...tokens, token]);
    if (!next) {
      announce(t.illegal);
      return;
    }
    if (!started.current.has(deal.id)) {
      started.current.add(deal.id);
      capturePostHogEvent("game_started", { game: "soccer", difficulty: deal.difficulty });
    }
    setError(null);
    setConfirm(false);
    setRestored(false);
    setTokens(next.tokens);
    setShowing(true);
    if (soccerSoloOutcome(next) === "cleared") void submit(next, deal);
    const record = next.state.kicks.at(-1)!;
    if (reducedMotion()) {
      settle(next);
      return;
    }
    playKey.current += 1;
    setPlayback({ key: playKey.current, kick: record.kick, result: record.result });
    announce(t.playing);
  };

  const onPlaybackDone = useCallback(
    (k: number) => {
      if (k !== playKey.current) return;
      setPlayback(null);
      settle(solo);
    },
    [settle, solo],
  );

  useEffect(() => {
    if (showing && !busy) nextButton.current?.focus();
  }, [showing, busy]);

  const showDeal = useCallback((next: PlayDeal, cleared: boolean) => {
    requestId.current++;
    playKey.current++;
    setPlayback(null);
    setDeal(next);
    setDealCleared(cleared);
    setTokens([]);
    setShowing(false);
    setCelebration(null);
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
        const res = await loadSoccerDeal({ difficulty: level, afterId });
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
    const kept = restoreSoccerGame(store.read(key)?.levels[level], level);
    const view = kept ? dealView("soccer", level, kept.saved.dealId) : null;
    if (kept && view) {
      setLoading(false);
      setError(null);
      const forDeal = { ...view, ticket: kept.saved.ticket, receivedAt: kept.saved.receivedAt };
      showDeal(forDeal, false);
      setTokens(kept.solo.tokens);
      setClubId(kept.saved.club);
      setRestored(true);
      if (soccerSoloOutcome(kept.solo) === "cleared") void submit(kept.solo, forDeal);
      return;
    }
    void loadDeal(level, null);
  };

  const askNewGame = () => {
    if (loading || status === "submitting") return;
    if (tokens.length > 0 && !over && !confirm) {
      setConfirm(true);
      return;
    }
    setConfirm(false);
    void loadDeal(deal.difficulty, deal.id);
  };

  const kickNo = solo.state.kicks.length;
  const current = showing && kickNo > 0 ? sidesFor(solo.state, kickNo - 1, clubs) : sidesFor(solo.state, kickNo, clubs);
  const resultTitle = outcome === "cleared" ? t.clearedTitle : outcome === "computer" ? t.computerTitle : t.drawTitle;
  const goals = { you: String(solo.state.goals[0]), them: String(solo.state.goals[1]) };
  const resultBody =
    outcome === "cleared"
      ? solvedAgain
        ? t.clearedAgainBody
        : format(t.clearedBody, goals)
      : outcome === "computer"
        ? format(t.computerBody, goals)
        : t.drawBody;
  const turnText = over ? null : busy ? t.playing : showing ? null : playerRole(solo) === "kick" ? t.yourKick : t.yourDive;

  return (
    <div className="space-y-5">
      <GameLevelPicker
        game="soccer"
        difficulty={difficulty}
        progress={progress}
        disabled={status === "submitting"}
        onChoose={chooseDifficulty}
        lockReasonText={t.lockReason}
        clearedCountText={t.clearedCount}
      />

      <div className="space-y-1">
        <p className="text-sm">{t.soloIntro}</p>
        <details className="text-sm">
          <summary className="min-h-11 cursor-pointer content-center font-medium">{t.rulesTitle}</summary>
          <div className="space-y-1 pt-1">
            <p>{t.howTo}</p>
            <p>{t.kickHelp}</p>
            <p>{t.diveHelp}</p>
          </div>
        </details>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label htmlFor={clubSelect} className="min-w-[12rem] flex-1 space-y-1 text-sm font-medium">
          <span className="block">{t.clubLabel}</span>
          <select
            id={clubSelect}
            value={club.id}
            disabled={tokens.length > 0 || busy}
            onChange={(e) => setClubId(e.target.value)}
            className="min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-base"
          >
            {CLUBS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <p className="text-xs text-foreground-soft">{t.clubsNote}</p>
      </div>

      <SoccerTally state={solo.state} home={club} away={rival} homeName={club.name} awayName={rival.name} />

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-medium" aria-hidden="true">
          {turnText}
        </span>
      </div>

      {restored && tokens.length > 0 && <p className="text-xs text-foreground-soft">{t.restored}</p>}
      {dealCleared && !verified && tokens.length === 0 && <p className="text-xs text-foreground-soft">{t.alreadyCleared}</p>}

      <SoccerPitch
        kicker={kitOf(current.kickClub, false, current.taker.number)}
        keeper={kitOf(current.keepClub, true, current.keeper.number)}
        kickerLabel={`${current.kickClub.short} ${current.taker.number}`}
        keeperLabel={`${current.keepClub.short} ${current.keeper.number}`}
        role={role}
        turnKey={`${deal.id}:${kickNo}`}
        playback={playback}
        rest={showing ? (last?.result ?? null) : null}
        onPlaybackDone={onPlaybackDone}
        onKick={(k: Kick) => choose(formatKick(k))}
        onDive={(d: Dive) => choose(formatDive(d))}
        celebration={celebration}
        reducedMotion={reducedMotion()}
      />

      {showing && !busy && !over && (
        <button
          ref={nextButton}
          type="button"
          onClick={() => {
            unlockCelebrationSound();
            setShowing(false);
          }}
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink"
        >
          {t.nextKick}
          <ChevronRight size={16} aria-hidden="true" className="rtl:rotate-180" />
        </button>
      )}

      {over && !busy && (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-line bg-surface p-4 text-center">
          {outcome === "cleared" && <CheckCircle2 size={36} aria-hidden="true" className="text-accent" />}
          <p className="text-lg font-bold">{resultTitle}</p>
          <p className="max-w-[24rem] text-sm">{resultBody}</p>
          {status === "submitting" && <p className="text-xs text-foreground-soft">{t.checking}</p>}
          <button
            ref={nextButton}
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
