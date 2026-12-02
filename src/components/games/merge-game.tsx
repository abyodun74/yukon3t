"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CheckCircle2, RotateCcw, SkipForward, Undo2, X } from "lucide-react";
import { loadMergeDeal, submitMergeGame, type GamesError } from "@/app/actions/games";
import { useGamesText } from "@/components/games/games-text";
import { GameLevelPicker } from "@/components/games/game-level-picker";
import { celebrateGameUnlock } from "@/components/games/celebrate-unlock";
import type { DealInitial } from "@/components/games/memory-game";
import { unlockCelebrationSound } from "@/lib/celebration-sound";
import { capturePostHogEvent } from "@/lib/posthog-client";
import { format, plural } from "@/lib/i18n/locales";
import type { GameDifficulty } from "@/lib/games/progress";
import { dealView, waitBeforeCheckMs, type PlayDeal } from "@/lib/games/deals";
import { savedGameKey } from "@/lib/games/device-save";
import {
  BLOCKER,
  MERGE_DIRECTIONS,
  MERGE_LEVELS,
  applyMove,
  canMove,
  formatMoves,
  hasTarget,
  highestTile,
  newMergeBoard,
  parseMoves,
  type MergeBoard,
  type MergeDirection,
  type MergeMove,
} from "@/lib/games/merge/rules";
import { createMergeSaveStore, restoreMergeGame, withMergeGame } from "@/lib/games/merge/saved";
import { keyDirection, swipeDirection } from "@/lib/games/merge/swipe";
import { MERGE_COLORS, MERGE_SLIDE_MS, tileColors } from "@/lib/games/merge/palette";

// Merge in the Games hub (/games): slide the tiles, combine equal numbers, reach the level's target tile. Everything
// about play is local, pure and seeded (merge/rules.ts); the server hands out numbered deals (id + seed) and decides,
// by replaying the moves, whether the target was reached (actions/games.ts), which is also where a level unlock comes
// from. Input: arrow keys or W A S D on the focused board, a swipe on the board (touch-action: none on the board
// only, `data-no-tab-swipe` so the page's tab swipe never sees it; outside the board the page scrolls as usual), and
// four direction buttons. The board is `dir="ltr"` in every language (directions are screen directions). Tiles are
// raised CSS 3D cubes (`.merge-*` in globals.css) with their number always shown, colours from merge/palette.ts
// (contrast-tested); slides and combines are tweens with no overshoot, and there is no motion under reduced motion.
// Undo takes back the last move only, here on this device: the board and the seeded generator go back together, so
// the move list sent for checking is always exactly the moves that made the board. A deal comes with its ticket
// (opaque, kept in the saved game with when this device received it); a clear is sent only once the plausibility floor
// has passed (waitBeforeCheckMs), so the server never refuses an honest game as too quick. A game the server can't
// check ("check_failed": its ticket ran out or was tampered with) isn't kept.

type Status = "playing" | "submitting";

type Tile = { id: number; value: number; index: number; kind: "still" | "new" | "combined" | "ghost" };

const saveStore = createMergeSaveStore(() => (typeof window === "undefined" ? null : window.localStorage));

let nextTileId = 1;

function tilesFromBoard(board: MergeBoard): Tile[] {
  return board.cells.flatMap((value, index) => (value > 0 ? [{ id: nextTileId++, value, index, kind: "still" as const }] : []));
}

/** The tiles after a move: each tile follows its slide; the second tile into a combine becomes a ghost (removed after). */
function tilesAfterMove(tiles: readonly Tile[], move: MergeMove): Tile[] {
  const byIndex = new Map(tiles.filter((t) => t.kind !== "ghost").map((t) => [t.index, t]));
  const out: Tile[] = [];
  const moved = new Set<number>();
  const combinedInto = new Map(move.combines.map((c) => [c.to, c.value]));
  const keeper = new Set<number>();
  for (const slide of move.slides) {
    const tile = byIndex.get(slide.from);
    if (!tile) continue;
    moved.add(slide.from);
    const combined = combinedInto.get(slide.to);
    if (combined !== undefined) {
      if (!keeper.has(slide.to)) {
        keeper.add(slide.to);
        out.push({ ...tile, index: slide.to, value: combined, kind: "combined" });
      } else {
        out.push({ ...tile, index: slide.to, kind: "ghost" });
      }
    } else {
      out.push({ ...tile, index: slide.to, kind: "still" });
    }
  }
  for (const tile of byIndex.values()) if (!moved.has(tile.index)) out.push({ ...tile, kind: "still" });
  if (move.spawned) out.push({ id: nextTileId++, value: move.spawned.value, index: move.spawned.index, kind: "new" });
  return out;
}

/** Where play starts: a game saved on this device takes over from the server's deal when its level is open. */
function bootState(initial: DealInitial, storageKey: string) {
  const saved = saveStore.read(storageKey);
  const base = { saved };
  const level = saved?.difficulty;
  const kept = level && initial.progress.unlocked.includes(level) ? saved.levels[level] : undefined;
  const restored = kept && level ? restoreMergeGame(kept, level) : null;
  const view = restored && level ? dealView("merge", level, restored.game.dealId) : null;
  const deal: PlayDeal | null =
    restored && view ? { ...view, ticket: restored.game.ticket, receivedAt: restored.game.receivedAt } : null;
  if (!restored || !deal) {
    return {
      ...base,
      deal: { ...initial.deal, receivedAt: Date.now() },
      cleared: initial.cleared,
      board: newMergeBoard(initial.deal.difficulty, initial.deal.seed),
      moves: [] as MergeDirection[],
      reachedTarget: false,
      restored: false,
    };
  }
  const moves = parseMoves(restored.game.moves) ?? [];
  return {
    ...base,
    deal,
    cleared: restored.game.dealId === initial.deal.id ? initial.cleared : false,
    board: restored.board,
    moves,
    reachedTarget: restored.reachedTargetAt !== null,
    restored: moves.length > 0,
  };
}

export function MergeGame({ viewerId, initial }: { viewerId: string; initial: DealInitial }) {
  const { t: words, locale, dir } = useGamesText();
  const t = words.merge;
  const storageKey = savedGameKey("merge", viewerId);
  const [boot] = useState(() => bootState(initial, storageKey));

  const [progress, setProgress] = useState(initial.progress);
  const [difficulty, setDifficulty] = useState<GameDifficulty>(boot.deal.difficulty);
  const [deal, setDeal] = useState<PlayDeal>(boot.deal);
  const [dealCleared, setDealCleared] = useState(boot.cleared);
  const [board, setBoard] = useState<MergeBoard>(boot.board);
  const [moves, setMoves] = useState<MergeDirection[]>(boot.moves);
  const [tiles, setTiles] = useState<Tile[]>(() => tilesFromBoard(boot.board));
  const [undo, setUndo] = useState<{ board: MergeBoard } | null>(null);
  // The target appeared in this game (it may be checking, checked, or waiting for a retry).
  const [reachedTarget, setReachedTarget] = useState(boot.reachedTarget);
  // The server accepted this game's clear: play may go on, but it counts once and is no longer saved.
  const [verified, setVerified] = useState(false);
  // The server can't check this game (its ticket ran out or doesn't fit): it isn't kept and can't be sent again.
  const [unverifiable, setUnverifiable] = useState(false);
  const [showCleared, setShowCleared] = useState(false);
  const [solvedAgain, setSolvedAgain] = useState(false);
  const [status, setStatus] = useState<Status>("playing");
  const [restored, setRestored] = useState(boot.restored);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"next" | "restart" | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const level = MERGE_LEVELS[deal.difficulty];
  const size = level.size;
  const requestId = useRef(0);
  const started = useRef(new Set<string>(boot.restored ? [boot.deal.id] : []));
  const flip = useRef(false);
  const swipeStart = useRef<{ id: number; x: number; y: number } | null>(null);
  const ghostTimer = useRef<number | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const keepPlayingButton = useRef<HTMLButtonElement | null>(null);
  const autoSubmitted = useRef(false);
  // What this device has saved, read (and replayed) once at boot and then kept up to date here, so a move never has
  // to re-read and replay every saved level.
  const savedRef = useRef(boot.saved);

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

  // Keep the game on this device as it changes; a verified clear is forgotten (playing on isn't kept).
  useEffect(() => {
    const keep =
      verified || unverifiable
        ? null
        : { dealId: deal.id, ticket: deal.ticket, receivedAt: deal.receivedAt, moves: formatMoves(moves) };
    savedRef.current = withMergeGame(savedRef.current, deal.difficulty, keep);
    saveStore.write(storageKey, savedRef.current);
  }, [storageKey, deal, moves, verified, unverifiable]);

  useEffect(
    () => () => {
      if (ghostTimer.current !== null) window.clearTimeout(ghostTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (showCleared) keepPlayingButton.current?.focus();
  }, [showCleared]);

  const playing = status === "playing" && !loading;
  const over = !canMove(board);
  const highest = useMemo(() => highestTile(board), [board]);

  const submit = useCallback(
    async (played: readonly MergeDirection[], forDeal: PlayDeal) => {
      setStatus("submitting");
      setError(null);
      announce(t.announce.checking);
      const id = requestId.current;
      try {
        // Never sooner than the server's plausibility floor (deals.ts), counted from when this device got the deal.
        const wait = waitBeforeCheckMs("merge", played.length, forDeal.receivedAt, Date.now());
        if (wait > 0) await new Promise((resolve) => window.setTimeout(resolve, wait));
        if (id !== requestId.current) return;
        const res = await submitMergeGame({ dealId: forDeal.id, moves: formatMoves(played), ticket: forDeal.ticket });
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
        setShowCleared(true);
        setSolvedAgain(!res.newlyCleared);
        setDealCleared(true);
        announce(`${t.clearedTitle} ${res.newlyCleared ? t.clearedBody : t.clearedAgainBody}`);
        capturePostHogEvent("game_completed", { game: "merge", difficulty: forDeal.difficulty });
        if (res.unlocked) celebrateGameUnlock({ viewerId, game: "merge", level: res.unlocked, words, locale, dir });
      } catch {
        if (id !== requestId.current) return;
        setStatus("playing");
        setError(errorText("other"));
      }
    },
    [announce, dir, errorText, locale, t, viewerId, words],
  );

  // A game restored from this device that had already made the target (its check never got through): check it now.
  useEffect(() => {
    if (autoSubmitted.current || !boot.reachedTarget) return;
    autoSubmitted.current = true;
    void submit(boot.moves, boot.deal);
  }, [boot, submit]);

  const showDeal = useCallback((next: PlayDeal, cleared: boolean) => {
    setUnverifiable(false);
    const fresh = newMergeBoard(next.difficulty, next.seed);
    setDeal(next);
    setDealCleared(cleared);
    setBoard(fresh);
    setTiles(tilesFromBoard(fresh));
    setMoves([]);
    setUndo(null);
    setReachedTarget(false);
    setVerified(false);
    setShowCleared(false);
    setSolvedAgain(false);
    setStatus("playing");
    setRestored(false);
    setConfirm(null);
  }, []);

  const loadDeal = useCallback(
    async (lvl: GameDifficulty, afterId: string | null) => {
      const id = ++requestId.current;
      setLoading(true);
      setError(null);
      try {
        const res = await loadMergeDeal({ difficulty: lvl, afterId });
        if (id !== requestId.current) return;
        if (res.error) {
          setError(errorText(res.error));
          setDifficulty(deal.difficulty);
          return;
        }
        setProgress(res.progress);
        setDifficulty(lvl);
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

  const chooseDifficulty = (lvl: GameDifficulty) => {
    if (lvl === difficulty || !progress.unlocked.includes(lvl) || status === "submitting") return;
    setDifficulty(lvl);
    setConfirm(null);
    const saved = savedRef.current?.levels[lvl];
    const restoredGame = saved ? restoreMergeGame(saved, lvl) : null;
    const found = restoredGame ? dealView("merge", lvl, restoredGame.game.dealId) : null;
    const view: PlayDeal | null =
      restoredGame && found ? { ...found, ticket: restoredGame.game.ticket, receivedAt: restoredGame.game.receivedAt } : null;
    if (restoredGame && view) {
      requestId.current++; // a deal still loading for another level is no longer wanted
      setLoading(false);
      setError(null);
      showDeal(view, false);
      const list = parseMoves(restoredGame.game.moves) ?? [];
      setBoard(restoredGame.board);
      setTiles(tilesFromBoard(restoredGame.board));
      setMoves(list);
      setRestored(list.length > 0);
      if (restoredGame.reachedTargetAt !== null) {
        setReachedTarget(true);
        void submit(list, view);
      }
      return;
    }
    void loadDeal(lvl, null);
  };

  const directionName = (d: MergeDirection) => t.directions[d];

  const move = (direction: MergeDirection) => {
    if (!playing || showCleared) return;
    const result = applyMove(board, direction);
    if (!result) {
      announce(format(t.announce.cantMove, { direction: directionName(direction) }));
      return;
    }
    const played = [...moves, direction];
    setUndo({ board });
    setBoard(result.board);
    setMoves(played);
    setTiles((current) => tilesAfterMove(current, result));
    setError(null);
    setRestored(false);
    if (ghostTimer.current !== null) window.clearTimeout(ghostTimer.current);
    ghostTimer.current = window.setTimeout(() => {
      ghostTimer.current = null;
      setTiles((current) => current.filter((tile) => tile.kind !== "ghost"));
    }, MERGE_SLIDE_MS);
    if (!started.current.has(deal.id)) {
      started.current.add(deal.id);
      capturePostHogEvent("game_started", { game: "merge", difficulty: deal.difficulty });
    }

    const parts = [format(t.announce.moved, { direction: directionName(direction) })];
    if (result.combines.length > 0) {
      parts.push(format(t.announce.combined, { values: result.combines.map((c) => c.value).join(", ") }));
    }
    if (result.spawned) {
      const at = { row: Math.floor(result.spawned.index / size) + 1, col: (result.spawned.index % size) + 1 };
      parts.push(format(t.announce.newTile, { value: result.spawned.value, ...at }));
    }
    const firstTarget = !reachedTarget && hasTarget(result.board, level.target);
    if (firstTarget) {
      parts.push(format(t.announce.reachedTarget, { target: level.target }));
      setReachedTarget(true);
      // This move may open a level: let its applause play (celebration-sound.ts needs a tap or key press).
      unlockCelebrationSound();
      void submit(played, deal);
    } else if (!canMove(result.board)) {
      parts.push(t.announce.noMoves);
    }
    announce(parts.join(" "));
  };

  const takeBack = () => {
    if (!playing || !undo || showCleared) return;
    setBoard(undo.board);
    setTiles(tilesFromBoard(undo.board));
    setMoves((current) => current.slice(0, -1));
    setUndo(null);
    // A target made by the move taken back is gone again, unless the server already counted it.
    if (!verified) setReachedTarget(hasTarget(undo.board, level.target));
    announce(t.announce.undone);
  };

  const askOrRun = (kind: "next" | "restart") => {
    if (loading || status === "submitting") return;
    if (moves.length > 0 && !verified && !unverifiable && confirm !== kind) {
      setConfirm(kind);
      return;
    }
    setConfirm(null);
    // A game the server couldn't check can't be checked by starting over on the same ticket either: a new deal.
    if (kind === "next" || unverifiable) void loadDeal(deal.difficulty, deal.id);
    else showDeal(deal, dealCleared);
  };

  const onBoardKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        takeBack();
      }
      return;
    }
    const direction = keyDirection(e.key);
    if (!direction) return;
    e.preventDefault();
    move(direction);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    swipeStart.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
  };

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (!start || start.id !== e.pointerId) return;
    const direction = swipeDirection(e.clientX - start.x, e.clientY - start.y);
    if (direction) move(direction);
  };

  const cellText = (value: number) => {
    if (value === BLOCKER) return t.blocker;
    if (value === 0) return t.empty;
    return String(value);
  };

  const hintId = "merge-keyboard-hint";
  const gap = size >= 5 ? 6 : 8;
  const boardStyle = {
    "--merge-size": size,
    "--merge-gap": `${gap}px`,
    "--merge-tray": MERGE_COLORS.tray,
    "--merge-empty": MERGE_COLORS.empty,
    "--merge-blocker": MERGE_COLORS.blocker,
    "--merge-blocker-mark": MERGE_COLORS.blockerMark,
  } as CSSProperties;
  const directionIcon = { left: ArrowLeft, right: ArrowRight, up: ArrowUp, down: ArrowDown } as const;

  return (
    <div className="space-y-5">
      <GameLevelPicker
        game="merge"
        difficulty={difficulty}
        progress={progress}
        disabled={status === "submitting"}
        onChoose={chooseDifficulty}
        lockReasonText={t.lockReason}
        clearedCountText={t.clearedCount}
      />

      <div className="space-y-1">
        <p className="text-sm">{format(level.blockers > 0 ? t.howToBlockers : t.howTo, { target: level.target })}</p>
        <p id={hintId} className="text-xs text-foreground-soft">
          {t.keyboardHint}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-medium">{format(t.goal, { target: level.target })}</span>
        {/* Only this player ever sees these: their own move count and biggest tile, no time, nothing compared. */}
        <span className="text-foreground-soft">
          {plural(locale, t.moves, moves.length)} · {format(t.highest, { value: highest })}
        </span>
      </div>

      {(restored || dealCleared) && !showCleared && (
        <p className="text-xs text-foreground-soft">{restored ? t.restored : t.alreadyCleared}</p>
      )}

      <div className="merge-stage relative mx-auto w-full max-w-[26rem]">
        <div
          ref={boardRef}
          role="application"
          aria-roledescription={t.boardRole}
          aria-label={t.board}
          aria-describedby={hintId}
          aria-busy={loading || undefined}
          tabIndex={0}
          dir="ltr"
          data-no-tab-swipe=""
          onKeyDown={onBoardKey}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerCancel={() => (swipeStart.current = null)}
          style={boardStyle}
          className={`merge-board relative rounded-[1.1rem] p-2 outline-none ${loading ? "opacity-60" : ""}`}
        >
          <div className="merge-grid relative" aria-hidden="true">
            {board.cells.map((value, i) => (
              <div key={i} className={value === BLOCKER ? "merge-cell merge-blocker" : "merge-cell"}>
                {value === BLOCKER && <X className="merge-blocker-mark" strokeWidth={3} />}
              </div>
            ))}
            {tiles.map((tile) => {
              const { bg, fg } = tileColors(tile.value);
              const digits = String(tile.value).length;
              return (
                <div
                  key={tile.id}
                  className={`merge-tile merge-tile-${tile.kind}`}
                  style={
                    {
                      "--x": tile.index % size,
                      "--y": Math.floor(tile.index / size),
                      "--tile-bg": bg,
                      "--tile-fg": fg,
                      "--merge-fs": ((100 / size) * (digits <= 2 ? 0.42 : digits === 3 ? 0.34 : 0.26)).toFixed(2),
                    } as CSSProperties
                  }
                >
                  <span className="merge-tile-face">{tile.value}</span>
                </div>
              );
            })}
          </div>
        </div>
        {showCleared && (
          <div className="merge-overlay absolute inset-3 flex flex-col items-center justify-center gap-2 rounded-2xl bg-white/90 p-4 text-center shadow-[0_12px_30px_rgb(15_23_42/0.35)]">
            <CheckCircle2 size={40} aria-hidden="true" style={{ color: "#15803d" }} />
            <p className="text-xl font-bold" style={{ color: "#1e1b4b" }}>
              {t.clearedTitle}
            </p>
            <p className="max-w-[18rem] text-sm" style={{ color: "#1e1b4b" }}>
              {solvedAgain ? t.clearedAgainBody : t.clearedBody}
            </p>
            <div className="mt-1 flex flex-wrap justify-center gap-2">
              <button
                ref={keepPlayingButton}
                type="button"
                onClick={() => {
                  setShowCleared(false);
                  boardRef.current?.focus();
                }}
                className="inline-flex min-h-11 items-center rounded-full px-5 text-sm font-semibold"
                style={{ background: MERGE_COLORS.button, color: MERGE_COLORS.buttonText }}
              >
                {t.keepGoing}
              </button>
              <button
                type="button"
                onClick={() => askOrRun("next")}
                disabled={loading}
                className="inline-flex min-h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold"
                style={{ background: MERGE_COLORS.tray, color: "#ffffff" }}
              >
                <SkipForward size={16} aria-hidden="true" />
                {t.nextGame}
              </button>
            </div>
          </div>
        )}
        {over && !showCleared && (
          <div className="merge-overlay absolute inset-x-3 bottom-3 flex flex-col items-center gap-2 rounded-2xl bg-white/90 p-3 text-center shadow-[0_12px_30px_rgb(15_23_42/0.35)]">
            <p className="text-base font-bold" style={{ color: "#1e1b4b" }}>
              {t.noMovesTitle}
            </p>
            <p className="text-sm" style={{ color: "#1e1b4b" }}>
              {reachedTarget ? t.noMovesAfterTarget : t.noMovesBody}
            </p>
          </div>
        )}
      </div>

      <div role="group" aria-label={t.controls} data-no-tab-swipe="" className="mx-auto grid max-w-[16rem] grid-cols-3 gap-2" style={{ touchAction: "manipulation" }}>
        {MERGE_DIRECTIONS.map((direction) => {
          const Icon = directionIcon[direction];
          const place = { up: "col-start-2 row-start-1", left: "col-start-1 row-start-2", down: "col-start-2 row-start-2", right: "col-start-3 row-start-2" }[direction];
          return (
            <button
              key={direction}
              type="button"
              disabled={!playing || showCleared || over}
              onClick={() => move(direction)}
              aria-label={format(t.moveButton, { direction: directionName(direction) })}
              className={`merge-pad-key flex min-h-12 items-center justify-center rounded-xl disabled:opacity-50 ${place}`}
              style={{ background: MERGE_COLORS.button, color: MERGE_COLORS.buttonText }}
            >
              <Icon size={22} aria-hidden="true" />
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!playing || !undo || showCleared}
          onClick={takeBack}
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-medium hover:border-accent hover:text-accent disabled:opacity-50"
        >
          <Undo2 size={16} aria-hidden="true" />
          {t.undo}
        </button>
        <button
          type="button"
          disabled={loading || status === "submitting"}
          onClick={() => askOrRun("restart")}
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-medium hover:border-accent hover:text-accent disabled:opacity-50"
        >
          <RotateCcw size={16} aria-hidden="true" />
          {t.startOver}
        </button>
        <button
          type="button"
          disabled={loading || status === "submitting"}
          onClick={() => askOrRun("next")}
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-medium hover:border-accent hover:text-accent disabled:opacity-50"
        >
          <SkipForward size={16} aria-hidden="true" />
          {t.nextGame}
        </button>
      </div>

      {reachedTarget && !verified && !unverifiable && status === "playing" && error && (
        // The target was made but the check didn't go through (offline, a refusal): try it again.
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
          <p className="text-sm">{confirm === "next" ? t.skipConfirm : t.restartConfirm}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => askOrRun(confirm)}
              disabled={loading}
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-50"
            >
              {confirm === "next" ? t.nextGame : t.startOver}
            </button>
            <button
              type="button"
              onClick={() => setConfirm(null)}
              className="inline-flex min-h-11 items-center rounded-full border border-line px-4 text-sm font-medium"
            >
              {t.keepPlaying}
            </button>
          </div>
        </div>
      )}

      {/* The board as a table for screen readers (the tiles above are drawn for the eye only). */}
      <table className="sr-only">
        <caption>{t.boardTable}</caption>
        <tbody>
          {Array.from({ length: size }, (_, r) => (
            <tr key={r}>
              {Array.from({ length: size }, (_, c) => (
                <td key={c}>{cellText(board.cells[r * size + c])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>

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
