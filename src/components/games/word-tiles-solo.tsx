"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, SkipForward } from "lucide-react";
import { loadWordTilesDeal, submitWordTilesGame, type GamesError } from "@/app/actions/games";
import { useGamesText } from "@/components/games/games-text";
import { GameLevelPicker } from "@/components/games/game-level-picker";
import { celebrateGameUnlock } from "@/components/games/celebrate-unlock";
import { WordTilesBoard } from "@/components/games/word-tiles-board";
import {
  WordTilesLegend,
  WordTilesTotals,
  WordTilesTurnList,
  describeTurn,
  lastPlacementSquares,
  soloTurns,
} from "@/components/games/word-tiles-panels";
import type { DealInitial } from "@/components/games/memory-game";
import { unlockCelebrationSound } from "@/lib/celebration-sound";
import { capturePostHogEvent } from "@/lib/posthog-client";
import { format } from "@/lib/i18n/locales";
import type { GameDifficulty } from "@/lib/games/progress";
import { dealView, waitBeforeCheckMs, type PlayDeal } from "@/lib/games/deals";
import { savedGameKey } from "@/lib/games/device-save";
import type { Dawg } from "@/lib/games/word-tiles/dawg";
import { loadWordTilesDictionary } from "@/lib/games/word-tiles/dictionary-client";
import { WT_BOT_VERSION } from "@/lib/games/word-tiles/bot";
import { WT_COLORS } from "@/lib/games/word-tiles/palette";
import { formatMoveList, parseMoveList, type Placement, type WordTilesMove, type WordTilesState } from "@/lib/games/word-tiles/rules";
import {
  WORD_TILES_EN,
  newSoloGame,
  restoreSoloWordTiles,
  soloComputerTurn,
  soloOutcome,
  soloPlayerMoves,
  soloPlayerTurn,
} from "@/lib/games/word-tiles/solo";
import { createWordTilesSaveStore, restoreWordTilesGame, withWordTilesGame } from "@/lib/games/word-tiles/saved";

// Solo Word Tiles against the built-in computer (Games hub Phase 6). The player goes first; after each of their turns
// the computer takes its turn (bot.ts at the level's strength, deterministic for the deal's seed, on the main thread:
// each search is capped by a fixed effort budget, a few tens of milliseconds on a desktop). The dictionary is loaded on
// this screen only (dictionary-client.ts, a dynamic import). A clear is a finished game with more points than the
// computer: the player's turns are sent with the deal's ticket once the plausibility floor has passed and the server
// replays the whole game (submitWordTilesGame). An unfinished game is saved on this device (word-tiles/saved.ts) and
// replayed on return. No clocks; the points shown are this game's only.

type Status = "playing" | "submitting";

const saveStore = createWordTilesSaveStore(() => (typeof window === "undefined" ? null : window.localStorage));

function reducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function bootState(initial: DealInitial, storageKey: string) {
  const saved = saveStore.read(storageKey);
  const level = saved?.difficulty;
  const kept = level && initial.progress.unlocked.includes(level) ? restoreWordTilesGame(saved.levels[level], level) : null;
  const view = kept && level ? dealView("wordTiles", level, kept.saved.dealId) : null;
  if (!kept || !view) {
    return {
      deal: { ...initial.deal, receivedAt: Date.now() } as PlayDeal,
      cleared: initial.cleared,
      moves: "",
      restored: false,
      finished: null as WordTilesMove[] | null,
    };
  }
  return {
    deal: { ...view, ticket: kept.saved.ticket, receivedAt: kept.saved.receivedAt } as PlayDeal,
    cleared: kept.saved.dealId === initial.deal.id ? initial.cleared : false,
    moves: kept.saved.moves,
    restored: true,
    // A game the player took whose check never got through: checked again on mount.
    finished: soloOutcome(kept.state) === "cleared" ? parseAll(kept.saved.moves) : null,
  };
}

function parseAll(text: string): WordTilesMove[] {
  return parseMoveList(text) ?? [];
}

export function WordTilesSolo({ viewerId, initial }: { viewerId: string; initial: DealInitial }) {
  const { t: words, locale, dir } = useGamesText();
  const t = words.wordTiles;
  const storageKey = savedGameKey("wordTiles", viewerId);
  const [boot] = useState(() => bootState(initial, storageKey));
  const [progress, setProgress] = useState(initial.progress);
  const [difficulty, setDifficulty] = useState<GameDifficulty>(boot.deal.difficulty);
  const [deal, setDeal] = useState<PlayDeal>(boot.deal);
  const [dealCleared, setDealCleared] = useState(boot.cleared);
  const [moves, setMoves] = useState<WordTilesMove[]>(() => parseAll(boot.moves));
  const [status, setStatus] = useState<Status>("playing");
  const [verified, setVerified] = useState(false);
  const [unverifiable, setUnverifiable] = useState(false);
  const [solvedAgain, setSolvedAgain] = useState(false);
  const [restored, setRestored] = useState(boot.restored);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [dictionary, setDictionary] = useState<Dawg | null>(null);
  const [dictionaryFailed, setDictionaryFailed] = useState(false);
  const requestId = useRef(0);
  const flip = useRef(false);
  const started = useRef(new Set<string>(boot.restored ? [boot.deal.id] : []));
  const newGameButton = useRef<HTMLButtonElement | null>(null);

  const state: WordTilesState = useMemo(() => restoreSoloWordTiles(deal.seed, moves) ?? newSoloGame(deal.seed), [deal.seed, moves]);
  const outcome = soloOutcome(state);
  const over = outcome !== "playing";
  const computerTurn = !over && state.toMove === 1 && !loading;
  const turns = useMemo(() => soloTurns(state.log), [state.log]);
  const lastSquares = useMemo(() => lastPlacementSquares(turns, WORD_TILES_EN.layout.size), [turns]);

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

  // The dictionary loads on this screen only; a failed load is retried with the button (a new attempt number).
  const [dictionaryAttempt, setDictionaryAttempt] = useState(0);
  const loadDictionary = useCallback(() => {
    setDictionaryFailed(false);
    setDictionaryAttempt((n) => n + 1);
  }, []);
  useEffect(() => {
    let live = true;
    loadWordTilesDictionary("en").then(
      (d) => live && setDictionary(d),
      () => live && setDictionaryFailed(true),
    );
    return () => {
      live = false;
    };
  }, [dictionaryAttempt]);

  useEffect(() => {
    const saved = saveStore.read(storageKey);
    const keep =
      verified || unverifiable || moves.length === 0 || (over && outcome !== "cleared")
        ? null
        : { dealId: deal.id, ticket: deal.ticket, receivedAt: deal.receivedAt, bot: WT_BOT_VERSION, moves: formatMoveList(moves) };
    saveStore.write(storageKey, withWordTilesGame(saved, deal.difficulty, keep));
  }, [storageKey, deal, moves, verified, unverifiable, over, outcome]);

  useEffect(() => {
    if (over) newGameButton.current?.focus();
  }, [over]);

  const submit = useCallback(
    async (all: WordTilesMove[], forDeal: PlayDeal) => {
      setStatus("submitting");
      setError(null);
      announce(t.announce.checking);
      const id = requestId.current;
      const playerMoves = soloPlayerMoves(all);
      try {
        const wait = waitBeforeCheckMs("wordTiles", playerMoves.length, forDeal.receivedAt, Date.now());
        if (wait > 0) await new Promise((resolve) => window.setTimeout(resolve, wait));
        if (id !== requestId.current) return;
        const res = await submitWordTilesGame({ dealId: forDeal.id, moves: formatMoveList(playerMoves), ticket: forDeal.ticket });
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
        capturePostHogEvent("game_completed", { game: "wordTiles", difficulty: forDeal.difficulty });
        if (res.unlocked) celebrateGameUnlock({ viewerId, game: "wordTiles", level: res.unlocked, words, locale, dir });
      } catch {
        if (id !== requestId.current) return;
        setStatus("playing");
        setError(errorText("other"));
      }
    },
    [announce, dir, errorText, locale, t, viewerId, words],
  );

  // A restored game the player had already taken (its check never got through): check it now.
  const autoSubmitted = useRef(false);
  useEffect(() => {
    if (autoSubmitted.current || !boot.finished) return;
    autoSubmitted.current = true;
    void submit(boot.finished, boot.deal);
  }, [boot, submit]);

  const endText = (s: WordTilesState) => (s.end === "out" ? t.endOut : t.endStalled);

  // The computer's turn: a short pause, then one budgeted search on the main thread.
  useEffect(() => {
    if (!computerTurn || !dictionary) return;
    const id = requestId.current;
    const forDeal = deal;
    const before = state;
    const history = moves;
    const timer = window.setTimeout(
      () => {
        if (id !== requestId.current) return;
        const out = soloComputerTurn(before, dictionary, forDeal.difficulty, forDeal.seed);
        if (!out) return;
        setMoves([...history, out.move]);
        const last = soloTurns(out.state.log).at(-1);
        const text = last ? describeTurn(last, t, locale, null) : "";
        const result = soloOutcome(out.state);
        if (result === "computer") announce(`${text} ${t.computerTitle}. ${endText(out.state)}`);
        else if (result === "draw") announce(`${text} ${t.drawTitle}.`);
        else if (result === "cleared") {
          announce(`${text} ${t.clearedTitle}`);
          void submit([...history, out.move], forDeal);
        } else announce(`${text} ${t.yourTurn}.`);
      },
      reducedMotion() ? 0 : 450,
    );
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per computer turn (moves changes each turn)
  }, [computerTurn, dictionary, moves, deal]);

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
    setMoveError(null);
  }, []);

  const loadDeal = useCallback(
    async (level: GameDifficulty, afterId: string | null) => {
      const id = ++requestId.current;
      setLoading(true);
      setError(null);
      try {
        const res = await loadWordTilesDeal({ difficulty: level, afterId });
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
    const kept = restoreWordTilesGame(saveStore.read(storageKey)?.levels[level], level);
    const view = kept ? dealView("wordTiles", level, kept.saved.dealId) : null;
    if (kept && view) {
      setLoading(false);
      setError(null);
      const forDeal = { ...view, ticket: kept.saved.ticket, receivedAt: kept.saved.receivedAt };
      showDeal(forDeal, false);
      const all = parseAll(kept.saved.moves);
      setMoves(all);
      setRestored(true);
      if (soloOutcome(kept.state) === "cleared") void submit(all, forDeal);
      return;
    }
    void loadDeal(level, null);
  };

  /** One of the player's turns, checked with the rules and the dictionary right here; false (with a reason) if refused. */
  const playTurn = async (move: WordTilesMove): Promise<boolean> => {
    if (status !== "playing" || loading || over || computerTurn || !dictionary) return false;
    const out = soloPlayerTurn(state, move, dictionary, deal.seed);
    if (!out.ok) {
      const text = format(t.placeErrors[out.error], { words: (out.badWords ?? []).join(", ") });
      setMoveError(text);
      announce(text);
      return false;
    }
    if (!started.current.has(deal.id)) {
      started.current.add(deal.id);
      capturePostHogEvent("game_started", { game: "wordTiles", difficulty: deal.difficulty });
    }
    setMoveError(null);
    setError(null);
    setConfirm(false);
    setRestored(false);
    const all = [...moves, move];
    setMoves(all);
    const last = soloTurns(out.state.log).at(-1);
    const text = last ? describeTurn(last, t, locale, null) : "";
    const result = soloOutcome(out.state);
    if (result === "cleared") {
      announce(`${text} ${t.clearedTitle}`);
      unlockCelebrationSound();
      void submit(all, deal);
    } else if (result === "computer") announce(`${text} ${t.computerTitle}.`);
    else if (result === "draw") announce(`${text} ${t.drawTitle}.`);
    else announce(text);
    return true;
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
        game="wordTiles"
        difficulty={difficulty}
        progress={progress}
        disabled={status === "submitting"}
        onChoose={chooseDifficulty}
        lockReasonText={t.lockReason}
        clearedCountText={t.clearedCount}
      />

      <div className="space-y-1">
        <p className="text-sm">{t.howTo}</p>
        <p className="text-sm font-medium">{t.englishOnly}</p>
        <p className="text-sm">{t.soloIntro}</p>
        <p className="text-xs text-foreground-soft">{t.keyboardHint}</p>
        <WordTilesLegend />
      </div>

      <WordTilesTotals
        you={state.scores[0]}
        them={state.scores[1]}
        otherName={t.computer}
        bagCount={state.bag.length}
        theirTiles={state.racks[1].length}
      />
      <p className="text-sm font-medium" aria-hidden="true">
        {over ? null : computerTurn ? t.computerThinking : t.yourTurn}
      </p>

      {restored && moves.length > 0 && <p className="text-xs text-foreground-soft">{t.restored}</p>}
      {dealCleared && !verified && moves.length === 0 && <p className="text-xs text-foreground-soft">{t.alreadyCleared}</p>}
      {dictionaryFailed && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-danger">
            {t.wordsFailed}
          </p>
          <button type="button" onClick={loadDictionary} className="wt-tool">
            {t.wordsRetry}
          </button>
        </div>
      )}

      <div className="relative">
        <WordTilesBoard
          key={deal.id}
          board={state.board}
          rack={state.racks[0]}
          canPlay={status === "playing" && !loading && !over && !computerTurn && !!dictionary}
          busy={status === "submitting"}
          dictionary={dictionary}
          lastSquares={lastSquares}
          bagCount={state.bag.length}
          onPlay={(tiles: Placement[]) => playTurn({ kind: "place", tiles })}
          onExchange={(tiles) => playTurn({ kind: "exchange", tiles })}
          onPass={() => playTurn({ kind: "pass" })}
          announce={announce}
        />
        {over && (
          <div className="wt-overlay absolute inset-x-3 top-24 flex flex-col items-center gap-2 rounded-2xl bg-white/95 p-4 text-center shadow-[0_12px_30px_rgb(15_23_42/0.35)]">
            {outcome === "cleared" && <CheckCircle2 size={36} aria-hidden="true" style={{ color: "#15803d" }} />}
            <p className="text-lg font-bold" style={{ color: WT_COLORS.text }}>
              {outcome === "cleared" ? t.clearedTitle : outcome === "computer" ? t.computerTitle : t.drawTitle}
            </p>
            <p className="max-w-[20rem] text-sm" style={{ color: WT_COLORS.text }}>
              {outcome === "cleared" ? (solvedAgain ? t.clearedAgainBody : t.clearedBody) : outcome === "computer" ? t.computerBody : t.drawBody}
            </p>
            <p className="max-w-[20rem] text-xs" style={{ color: WT_COLORS.text }}>
              {endText(state)}{" "}
              {format(t.finalRacks, { you: state.racks[0] || "-", other: t.computer, them: state.racks[1] || "-" })}
            </p>
            {status === "submitting" && (
              <p className="text-xs" style={{ color: WT_COLORS.text }}>
                {t.announce.checking}
              </p>
            )}
            <button
              ref={newGameButton}
              type="button"
              onClick={askNewGame}
              disabled={loading || status === "submitting"}
              className="inline-flex min-h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold disabled:opacity-50"
              style={{ background: WT_COLORS.frame, color: "#ffffff" }}
            >
              <SkipForward size={16} aria-hidden="true" className="rtl:-scale-x-100" />
              {t.newGame}
            </button>
          </div>
        )}
      </div>

      {moveError && (
        <p role="alert" className="text-sm text-danger">
          {moveError}
        </p>
      )}

      {!over && (
        <button
          type="button"
          disabled={loading || status === "submitting"}
          onClick={askNewGame}
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-medium hover:border-accent hover:text-accent disabled:opacity-50"
        >
          <SkipForward size={16} aria-hidden="true" className="rtl:-scale-x-100" />
          {t.newGame}
        </button>
      )}

      {outcome === "cleared" && !verified && !unverifiable && status === "playing" && error && (
        <button
          type="button"
          onClick={() => {
            unlockCelebrationSound();
            void submit(moves, deal);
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

      <WordTilesTurnList turns={turns} otherName={t.computer} />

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
