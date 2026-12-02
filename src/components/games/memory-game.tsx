"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { CheckCircle2, RotateCw, SkipForward } from "lucide-react";
import { loadMemoryDeal, submitMemoryGame, type GamesError } from "@/app/actions/games";
import { useGamesText } from "@/components/games/games-text";
import { GameLevelPicker } from "@/components/games/game-level-picker";
import { celebrateGameUnlock } from "@/components/games/celebrate-unlock";
import { MemoryIcon } from "@/components/games/memory-icons";
import { unlockCelebrationSound } from "@/lib/celebration-sound";
import { capturePostHogEvent } from "@/lib/posthog-client";
import { format, plural } from "@/lib/i18n/locales";
import type { GameDifficulty, GameProgressView } from "@/lib/games/progress";
import { dealView, waitBeforeCheckMs, type DealView, type IssuedDeal, type PlayDeal } from "@/lib/games/deals";
import { savedGameKey } from "@/lib/games/device-save";
import { MEMORY_CARD_COLORS } from "@/lib/games/memory/icons";
import {
  MEMORY_FLIP_MS,
  MEMORY_LEVELS,
  MEMORY_MISMATCH_DELAY_MS,
  cardPosition,
  flipCard,
  isMemoryDone,
  memoryDeck,
  moveCardFocus,
  newMemoryState,
  replayMemory,
  settleMismatch,
  type MemoryState,
} from "@/lib/games/memory/rules";
import { createMemorySaveStore, withMemoryGame } from "@/lib/games/memory/saved";

// Memory Pairs in the Games hub (/games): find the pairs among face-down picture cards. Everything about play is local
// and pure (memory/rules.ts); the server hands out numbered deals (id + seed) and decides, by replaying the flips,
// whether a game is finished (actions/games.ts), which is also where a level unlock comes from. The grid is
// `dir="ltr"` in every language (arrow keys never mirror), a `role="grid"` with one roving tab stop (Enter or Space
// turns a card), `data-no-tab-swipe` + `touch-action: manipulation` so a touch on it never switches tabs or zooms.
// Cards are pictures only (no words), named for assistive technology from the dictionary. CSS 3D flip (`.memory-*` in
// globals.css): tween only, an instant swap under reduced motion. Colours from memory/icons.ts (contrast-tested).
// A deal comes with its ticket (opaque, kept in the saved game with when this device received it); a finished game is
// sent only once the plausibility floor has passed (waitBeforeCheckMs), so the server never refuses an honest game as
// too quick. A game the server can't check ("check_failed": its ticket ran out or was tampered with) isn't kept.

export type DealInitial = {
  progress: GameProgressView;
  deal: IssuedDeal;
  cleared: boolean;
};

type Status = "playing" | "submitting" | "solved";

const saveStore = createMemorySaveStore(() => (typeof window === "undefined" ? null : window.localStorage));

const WIDE_QUERY = "(min-width: 640px)";

function subscribeWide(onChange: () => void): () => void {
  const query = window.matchMedia(WIDE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** Wide screens lay the cards out 4 / 6 / 8 across, phones 3 / 4 / 6 across (taller grids, cards of 44px or more). */
function useWideLayout(): boolean {
  return useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE_QUERY).matches,
    () => false,
  );
}

/** The flips of a game replayed into its state (a pending mismatch already turned back over). */
function stateFromFlips(deal: DealView, flips: readonly number[]): MemoryState {
  const replay = replayMemory(memoryDeck(deal.difficulty, deal.seed), flips);
  return replay.ok ? settleMismatch(replay.state) : newMemoryState(MEMORY_LEVELS[deal.difficulty].pairs * 2);
}

/** Where play starts: a game saved on this device takes over from the server's deal when its level is open. */
function bootState(initial: DealInitial, storageKey: string) {
  const saved = saveStore.read(storageKey);
  const level = saved?.difficulty;
  const kept = level && initial.progress.unlocked.includes(level) ? saved.levels[level] : undefined;
  const view = kept && level ? dealView("memory", level, kept.dealId) : null;
  const deal: PlayDeal | null = kept && view ? { ...view, ticket: kept.ticket, receivedAt: kept.receivedAt } : null;
  if (!kept || !deal) {
    return {
      deal: { ...initial.deal, receivedAt: Date.now() },
      cleared: initial.cleared,
      flips: [] as number[],
      restored: false,
      finished: false,
    };
  }
  return {
    deal,
    cleared: kept.dealId === initial.deal.id ? initial.cleared : false,
    flips: kept.flips,
    restored: kept.flips.length > 0,
    finished: isMemoryDone(stateFromFlips(deal, kept.flips)),
  };
}

export function MemoryGame({ viewerId, initial }: { viewerId: string; initial: DealInitial }) {
  const { t: words, locale, dir } = useGamesText();
  const t = words.memory;
  const storageKey = savedGameKey("memory", viewerId);
  const [boot] = useState(() => bootState(initial, storageKey));

  const [progress, setProgress] = useState(initial.progress);
  const [difficulty, setDifficulty] = useState<GameDifficulty>(boot.deal.difficulty);
  const [deal, setDeal] = useState<PlayDeal>(boot.deal);
  const [dealCleared, setDealCleared] = useState(boot.cleared);
  const [flips, setFlips] = useState<number[]>(boot.flips);
  const [game, setGame] = useState<MemoryState>(() => stateFromFlips(boot.deal, boot.flips));
  const [focused, setFocused] = useState(0);
  const [status, setStatus] = useState<Status>("playing");
  const [solvedAgain, setSolvedAgain] = useState(false);
  const [restored, setRestored] = useState(boot.restored);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The server can't check this game (its ticket ran out or doesn't fit): it isn't kept and can't be sent again.
  const [unverifiable, setUnverifiable] = useState(false);
  const [confirmSkip, setConfirmSkip] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  // Cards turning back over: their picture stays drawn until the turn has finished.
  const [closing, setClosing] = useState<number[]>([]);

  const wide = useWideLayout();
  const deck = useMemo(() => memoryDeck(deal.difficulty, deal.seed), [deal]);
  const columns = wide ? MEMORY_LEVELS[deal.difficulty].wide : MEMORY_LEVELS[deal.difficulty].narrow;
  const rows = deck.length / columns;

  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);
  const focusCard = useRef(false);
  const requestId = useRef(0);
  const started = useRef(new Set<string>(boot.restored ? [boot.deal.id] : []));
  const nextButton = useRef<HTMLButtonElement | null>(null);
  const flip = useRef(false);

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

  // Keep the game on this device as it changes; a verified clear is forgotten (the next deal starts fresh). A finished
  // game whose check didn't get through stays, so a reload checks it again (below).
  useEffect(() => {
    const saved = saveStore.read(storageKey);
    const keep =
      status === "solved" || unverifiable ? null : { dealId: deal.id, ticket: deal.ticket, receivedAt: deal.receivedAt, flips };
    saveStore.write(storageKey, withMemoryGame(saved, deal.difficulty, keep));
  }, [storageKey, deal, flips, status, unverifiable]);

  // Two different cards turn back over after the delay; until then every tap is ignored (rules.ts).
  useEffect(() => {
    if (game.open.length !== 2) return;
    const pair = game.open;
    const timer = window.setTimeout(() => {
      setClosing(pair);
      setGame((current) => settleMismatch(current));
    }, MEMORY_MISMATCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [game]);

  useEffect(() => {
    if (closing.length === 0) return;
    const timer = window.setTimeout(() => setClosing([]), MEMORY_FLIP_MS);
    return () => window.clearTimeout(timer);
  }, [closing]);

  // Keyboard moves and taps move focus with the selection (one roving tab stop).
  useEffect(() => {
    if (!focusCard.current) return;
    focusCard.current = false;
    cardRefs.current[focused]?.focus();
  }, [focused]);

  useEffect(() => {
    if (status === "solved") nextButton.current?.focus();
  }, [status]);

  const playing = status === "playing" && !loading;
  const pairsLeft = deck.length / 2 - game.matched.filter(Boolean).length / 2;
  const pictureName = (i: number) => t.icons[deck[i]];

  const showDeal = useCallback((next: PlayDeal, cleared: boolean) => {
    setClosing([]);
    setUnverifiable(false);
    setDeal(next);
    setDealCleared(cleared);
    setFlips([]);
    setGame(newMemoryState(MEMORY_LEVELS[next.difficulty].pairs * 2));
    setFocused(0);
    setStatus("playing");
    setSolvedAgain(false);
    setRestored(false);
    setConfirmSkip(false);
  }, []);

  const loadDeal = useCallback(
    async (level: GameDifficulty, afterId: string | null) => {
      const id = ++requestId.current;
      setLoading(true);
      setError(null);
      try {
        const res = await loadMemoryDeal({ difficulty: level, afterId });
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
    setConfirmSkip(false);
    const saved = saveStore.read(storageKey)?.levels[level];
    const found = saved ? dealView("memory", level, saved.dealId) : null;
    const view: PlayDeal | null = saved && found ? { ...found, ticket: saved.ticket, receivedAt: saved.receivedAt } : null;
    if (saved && view) {
      requestId.current++; // a deal still loading for another level is no longer wanted
      setLoading(false);
      setError(null);
      showDeal(view, false);
      setFlips(saved.flips);
      const restoredGame = stateFromFlips(view, saved.flips);
      setGame(restoredGame);
      setRestored(saved.flips.length > 0);
      if (isMemoryDone(restoredGame)) void submit(saved.flips, view);
      return;
    }
    void loadDeal(level, null);
  };

  const submit = useCallback(
    async (played: number[], forDeal: PlayDeal) => {
      setStatus("submitting");
      setError(null);
      announce(t.announce.checking);
      const id = requestId.current;
      try {
        // Never sooner than the server's plausibility floor (deals.ts), counted from when this device got the deal.
        const wait = waitBeforeCheckMs("memory", played.length, forDeal.receivedAt, Date.now());
        if (wait > 0) await new Promise((resolve) => window.setTimeout(resolve, wait));
        if (id !== requestId.current) return;
        const res = await submitMemoryGame({
          dealId: forDeal.id,
          flips: played,
          ticket: forDeal.ticket,
        });
        if (id !== requestId.current) return;
        if (res.error) {
          if (res.error === "check_failed") setUnverifiable(true);
          setStatus("playing");
          setError(errorText(res.error));
          announce(errorText(res.error));
          return;
        }
        setProgress(res.progress);
        setStatus("solved");
        setSolvedAgain(!res.newlyCleared);
        setDealCleared(true);
        announce(`${t.solvedTitle} ${res.newlyCleared ? t.solvedBody : t.solvedAgainBody}`);
        capturePostHogEvent("game_completed", {
          game: "memory",
          difficulty: forDeal.difficulty,
        });
        if (res.unlocked)
          celebrateGameUnlock({
            viewerId,
            game: "memory",
            level: res.unlocked,
            words,
            locale,
            dir,
          });
      } catch {
        if (id !== requestId.current) return;
        setStatus("playing");
        setError(errorText("other"));
      }
    },
    [announce, dir, errorText, locale, t, viewerId, words],
  );

  // A game restored from this device that was already finished (its check never got through): check it now.
  const autoSubmitted = useRef(false);
  useEffect(() => {
    if (autoSubmitted.current || !boot.finished) return;
    autoSubmitted.current = true;
    void submit(boot.flips, boot.deal);
  }, [boot, submit]);

  const turnCard = (index: number) => {
    if (!playing) return;
    const result = flipCard(game, deck, index);
    if (result.kind === "ignored") return;
    const played = [...flips, index];
    setGame(result.state);
    setFlips(played);
    setError(null);
    setRestored(false);
    if (!started.current.has(deal.id)) {
      started.current.add(deal.id);
      capturePostHogEvent("game_started", {
        game: "memory",
        difficulty: deal.difficulty,
      });
    }
    const n = index + 1;
    if (result.kind === "revealed") announce(format(t.announce.revealed, { n, picture: pictureName(index) }));
    else if (result.kind === "mismatch") announce(format(t.announce.mismatch, { n, picture: pictureName(index) }));
    else {
      const left = deck.length / 2 - result.state.matched.filter(Boolean).length / 2;
      announce(`${format(t.announce.matched, { picture: pictureName(index) })} ${plural(locale, t.pairsLeft, left)}`);
      if (result.done) {
        // This tap may open a level: let its applause play (celebration-sound.ts needs a tap).
        unlockCelebrationSound();
        void submit(played, deal);
      }
    }
  };

  const nextDeal = () => {
    if (loading) return;
    if (status !== "solved" && !unverifiable && flips.length > 0 && !confirmSkip) {
      setConfirmSkip(true);
      return;
    }
    setConfirmSkip(false);
    void loadDeal(deal.difficulty, deal.id);
  };

  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const move = moveCardFocus(focused, e.key, deck.length, columns);
    if (move !== null) {
      e.preventDefault();
      focusCard.current = true;
      setFocused(move);
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      turnCard(focused);
    }
  };

  const cardLabel = (i: number) => {
    const n = i + 1;
    if (game.matched[i]) return format(t.cardMatched, { n, picture: pictureName(i) });
    if (game.open.includes(i)) return format(t.cardUp, { n, picture: pictureName(i) });
    return format(t.cardDown, { n });
  };

  const hintId = "memory-keyboard-hint";
  const gap = columns >= 6 ? "gap-1 sm:gap-2" : "gap-2";

  return (
    <div className="space-y-5">
      <GameLevelPicker
        game="memory"
        difficulty={difficulty}
        progress={progress}
        disabled={status === "submitting"}
        onChoose={chooseDifficulty}
        lockReasonText={t.lockReason}
        clearedCountText={t.clearedCount}
      />

      <div className="space-y-1">
        <p className="text-sm">{t.howTo}</p>
        <p id={hintId} className="hidden text-xs text-foreground-soft sm:block">
          {t.keyboardHint}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-medium">{plural(locale, t.pairsLeft, pairsLeft)}</span>
        {/* Only this player ever sees it: a count of their own turns, no time, nothing compared. */}
        <span className="text-foreground-soft">{plural(locale, t.turns, game.turns)}</span>
      </div>

      {(restored || dealCleared) && status !== "solved" && (
        <p className="text-xs text-foreground-soft">{restored ? t.restored : t.alreadyCleared}</p>
      )}

      <div className="memory-stage relative mx-auto w-full" data-no-tab-swipe="">
        <div
          role="grid"
          aria-label={t.board}
          aria-describedby={hintId}
          aria-rowcount={rows}
          aria-colcount={columns}
          aria-busy={loading || undefined}
          dir="ltr"
          data-no-tab-swipe=""
          onKeyDown={onGridKey}
          className={`memory-board flex flex-col rounded-[1.1rem] p-1 sm:p-2 ${gap} ${loading ? "opacity-60" : ""}`}
        >
          {Array.from({ length: rows }, (_, r) => (
            <div
              key={r}
              role="row"
              className={`grid ${gap}`}
              style={{
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              }}
            >
              {Array.from({ length: columns }, (_, c) => {
                const i = r * columns + c;
                const faceUp = game.matched[i] || game.open.includes(i);
                const matched = game.matched[i];
                return (
                  <div
                    key={`${deal.id}-${i}`}
                    ref={(el) => {
                      cardRefs.current[i] = el;
                    }}
                    role="gridcell"
                    tabIndex={i === focused ? 0 : -1}
                    aria-label={cardLabel(i)}
                    aria-colindex={cardPosition(i, columns).col + 1}
                    aria-disabled={matched || undefined}
                    data-face-up={faceUp || undefined}
                    data-matched={matched || undefined}
                    onClick={() => {
                      focusCard.current = true;
                      setFocused(i);
                      turnCard(i);
                    }}
                    onFocus={() => setFocused(i)}
                    className="memory-card relative aspect-[3/4] min-h-11 min-w-0 cursor-pointer rounded-lg outline-none"
                    style={
                      {
                        "--memory-face": matched ? MEMORY_CARD_COLORS.matchedFace : MEMORY_CARD_COLORS.face,
                        "--memory-back-top": MEMORY_CARD_COLORS.backTop,
                        "--memory-back-bottom": MEMORY_CARD_COLORS.backBottom,
                        "--memory-ink": MEMORY_CARD_COLORS.ink,
                        "--memory-ring": MEMORY_CARD_COLORS.ring,
                        "--memory-matched": MEMORY_CARD_COLORS.matchedMark,
                      } as CSSProperties
                    }
                  >
                    <div className="memory-card-inner absolute inset-0">
                      <div
                        className="memory-card-face memory-card-back absolute inset-0 rounded-lg"
                        aria-hidden="true"
                      />
                      <div
                        className="memory-card-face memory-card-front absolute inset-0 flex items-center justify-center rounded-lg"
                        aria-hidden="true"
                      >
                        {/* Drawn only while the card is face up (or still turning back), never on a face-down card. */}
                        {(faceUp || closing.includes(i)) && <MemoryIcon icon={deck[i]} className="h-[72%] w-[72%]" />}
                        {matched && (
                          <CheckCircle2
                            size={16}
                            aria-hidden="true"
                            className="absolute end-1 top-1"
                            style={{ color: MEMORY_CARD_COLORS.matchedMark }}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {/* Over the board (not inside the grid, whose children are rows only). */}
        {status === "solved" && (
          <div className="memory-solved absolute inset-3 flex flex-col items-center justify-center gap-2 rounded-2xl bg-white/90 p-4 text-center shadow-[0_12px_30px_rgb(15_23_42/0.35)]">
            <CheckCircle2 size={40} aria-hidden="true" style={{ color: MEMORY_CARD_COLORS.matchedMark }} />
            <p className="text-xl font-bold" style={{ color: MEMORY_CARD_COLORS.ink }}>
              {t.solvedTitle}
            </p>
            <p className="max-w-[18rem] text-sm" style={{ color: MEMORY_CARD_COLORS.ink }}>
              {solvedAgain ? t.solvedAgainBody : t.solvedBody}
            </p>
            <button
              ref={nextButton}
              type="button"
              onClick={nextDeal}
              disabled={loading}
              className="mt-1 inline-flex min-h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold"
              style={{
                background: MEMORY_CARD_COLORS.backTop,
                color: "#ffffff",
              }}
            >
              <SkipForward size={16} aria-hidden="true" />
              {t.nextGame}
            </button>
          </div>
        )}
      </div>

      {status !== "solved" && (
        <div className="space-y-2">
          {isMemoryDone(game) && status === "playing" && !unverifiable && (
            // Every pair is found but the check didn't go through (offline, a refusal): try it again.
            <button
              type="button"
              onClick={() => {
                unlockCelebrationSound();
                void submit(flips, deal);
              }}
              disabled={loading}
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-50"
            >
              <RotateCw size={16} aria-hidden="true" />
              {t.retry}
            </button>
          )}
          {confirmSkip ? (
            <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
              <p className="text-sm">{t.skipConfirm}</p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={nextDeal}
                  disabled={loading}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-50"
                >
                  <SkipForward size={16} aria-hidden="true" />
                  {t.nextGame}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmSkip(false)}
                  className="inline-flex min-h-11 items-center rounded-full border border-line px-4 text-sm font-medium"
                >
                  {t.keepPlaying}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={nextDeal}
              disabled={loading || status === "submitting"}
              className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-medium hover:border-accent hover:text-accent disabled:opacity-50"
            >
              <SkipForward size={16} aria-hidden="true" />
              {t.nextGame}
            </button>
          )}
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
