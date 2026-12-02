"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { CheckCircle2, Eraser, Lock, Pencil, RotateCcw, SearchCheck, SkipForward, Undo2 } from "lucide-react";
import { loadSudokuPuzzle, submitSudokuSolution, type GamesError } from "@/app/actions/games";
import { useGamesText } from "@/components/games/games-text";
import { unlockCelebrationSound } from "@/lib/celebration-sound";
import { celebrationSeenKey } from "@/lib/level-celebration";
import { celebrateLevel } from "@/lib/level-celebration-store";
import { capturePostHogEvent } from "@/lib/posthog-client";
import { format, plural } from "@/lib/i18n/locales";
import {
  GAME_DIFFICULTIES,
  difficultyLevelNumber,
  lockReason,
  type GameDifficulty,
  type GameProgressView,
  type PuzzleView,
} from "@/lib/games/progress";
import { PEERS, boxOf, colOf, conflictingCells, formatGrid, rowOf } from "@/lib/games/sudoku/grid";
import {
  boardValues,
  clearBoard,
  digitsLeft,
  enterDigit,
  eraseCell,
  hasPlayerInput,
  isBoardFull,
  keyToDigit,
  moveSelection,
  newBoard,
  noteDigits,
  undoMove,
  type BoardChange,
  type BoardState,
} from "@/lib/games/sudoku/board-state";
import { createSavedGamesStore, savedBoardKey, withBoard } from "@/lib/games/sudoku/saved-board";
import { PAD_COLORS, SUDOKU_COLORS, cellBackground, cellTextColor } from "@/lib/games/sudoku/palette";

// Solo Sudoku in the Games hub (/games). Everything about the board is local and pure (board-state.ts); the server
// hands out puzzles (id + givens only) and decides whether a finished board is solved (actions/games.ts), which is
// also where a level unlock comes from. The board is `dir="ltr"` in every language (arrow keys never mirror), a
// `role="grid"` with one roving tab stop, `data-no-tab-swipe` + `touch-action: manipulation` so a touch on it never
// switches tabs or zooms; colours from palette.ts (contrast-tested), 3D look from `.sudoku-*` in globals.css.

export type SudokuInitial = { progress: GameProgressView; puzzle: PuzzleView; cleared: boolean };

type Status = "playing" | "submitting" | "solved";

const savedStore = createSavedGamesStore(() => (typeof window === "undefined" ? null : window.localStorage));

function firstEmpty(givens: readonly number[]): number {
  const i = givens.findIndex((g) => g === 0);
  return i === -1 ? 0 : i;
}

/**
 * Where the board starts: a board saved on this device (a reload, or coming back later) takes over from the server's
 * suggestion when its level is open. Runs once, in the browser only (GamesHub mounts this component after hydration),
 * so the saved board is read before anything is written back and nothing flashes.
 */
function bootState(initial: SudokuInitial, storageKey: string) {
  const saved = savedStore.read(storageKey);
  const level = saved?.difficulty;
  const kept = level && initial.progress.unlocked.includes(level) ? saved.boards[level] : undefined;
  if (!level || !kept) {
    return { puzzle: initial.puzzle, cleared: initial.cleared, board: newBoard(initial.puzzle.givens), restored: false };
  }
  const board = newBoard(kept.givens, kept.entries, kept.notes);
  return {
    puzzle: { id: kept.puzzleId, difficulty: level, givens: kept.givens } satisfies PuzzleView,
    cleared: kept.puzzleId === initial.puzzle.id ? initial.cleared : false,
    board,
    restored: hasPlayerInput(board),
  };
}

export function SudokuGame({ viewerId, initial }: { viewerId: string; initial: SudokuInitial }) {
  const { t: words, locale, dir } = useGamesText();
  const t = words.sudoku;
  const storageKey = savedBoardKey("sudoku", viewerId);
  const [boot] = useState(() => bootState(initial, storageKey));

  const [progress, setProgress] = useState(initial.progress);
  const [difficulty, setDifficulty] = useState<GameDifficulty>(boot.puzzle.difficulty);
  const [puzzle, setPuzzle] = useState<PuzzleView>(boot.puzzle);
  const [puzzleCleared, setPuzzleCleared] = useState(boot.cleared);
  const [board, setBoard] = useState<BoardState>(boot.board);
  const [selected, setSelected] = useState(() => firstEmpty(boot.puzzle.givens));
  const [notesMode, setNotesMode] = useState(false);
  const [conflicts, setConflicts] = useState<Set<number> | null>(null);
  const [status, setStatus] = useState<Status>("playing");
  const [solvedAgain, setSolvedAgain] = useState(false);
  const [restored, setRestored] = useState(boot.restored);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmSkip, setConfirmSkip] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  const cellRefs = useRef<(HTMLDivElement | null)[]>([]);
  const focusCell = useRef(false);
  const requestId = useRef(0);
  // Puzzles whose game_started was sent (a restored game with moves on it already started).
  const started = useRef(new Set<string>(boot.restored ? [boot.puzzle.id] : []));
  const nextButton = useRef<HTMLButtonElement | null>(null);
  const flip = useRef(false);

  const announce = useCallback((text: string) => {
    // A trailing no-break space on every other message, so the same sentence twice is still read out.
    flip.current = !flip.current;
    setAnnouncement(flip.current ? text : `${text} `);
  }, []);

  const errorText = useCallback(
    (code: GamesError | "other") => (code in words.errors ? words.errors[code] : words.errors.other),
    [words.errors],
  );

  // Keep the board on this device as it changes; a solved board is forgotten (the next puzzle starts fresh).
  useEffect(() => {
    const saved = savedStore.read(storageKey);
    const level = puzzle.difficulty;
    const keep =
      status === "solved"
        ? null
        : { puzzleId: puzzle.id, givens: puzzle.givens, entries: board.entries, notes: board.notes };
    savedStore.write(storageKey, withBoard(saved, level, keep));
  }, [storageKey, puzzle, board, status]);

  // Keyboard moves and taps move focus with the selection (one roving tab stop).
  useEffect(() => {
    if (!focusCell.current) return;
    focusCell.current = false;
    cellRefs.current[selected]?.focus();
  }, [selected]);

  const values = useMemo(() => boardValues(board), [board]);
  const left = useMemo(() => digitsLeft(board), [board]);
  const selectedValue = values[selected];
  const playing = status === "playing" && !loading;

  const levelName = useCallback((d: GameDifficulty) => words.difficulties[d], [words.difficulties]);

  const showPuzzle = useCallback(
    (next: PuzzleView, cleared: boolean) => {
      setPuzzle(next);
      setPuzzleCleared(cleared);
      setBoard(newBoard(next.givens));
      setSelected(firstEmpty(next.givens));
      setConflicts(null);
      setStatus("playing");
      setSolvedAgain(false);
      setRestored(false);
      setConfirmSkip(false);
      setNotesMode(false);
    },
    [],
  );

  const loadPuzzle = useCallback(
    async (level: GameDifficulty, afterId: string | null) => {
      const id = ++requestId.current;
      setLoading(true);
      setError(null);
      try {
        const res = await loadSudokuPuzzle({ difficulty: level, afterId });
        if (id !== requestId.current) return;
        if (res.error) {
          setError(errorText(res.error));
          setDifficulty(puzzle.difficulty);
          return;
        }
        setProgress(res.progress);
        setDifficulty(level);
        showPuzzle(res.puzzle, res.cleared);
      } catch {
        if (id !== requestId.current) return;
        setError(errorText("other"));
        setDifficulty(puzzle.difficulty);
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [errorText, puzzle.difficulty, showPuzzle],
  );

  const chooseDifficulty = (level: GameDifficulty) => {
    if (level === difficulty || !progress.unlocked.includes(level) || status === "submitting") return;
    setDifficulty(level);
    setConfirmSkip(false);
    const saved = savedStore.read(storageKey)?.boards[level];
    if (saved) {
      requestId.current++; // a puzzle still loading for another level is no longer wanted
      setLoading(false);
      setError(null);
      showPuzzle({ id: saved.puzzleId, difficulty: level, givens: saved.givens }, false);
      const restoredBoard = newBoard(saved.givens, saved.entries, saved.notes);
      setBoard(restoredBoard);
      setRestored(hasPlayerInput(restoredBoard));
      return;
    }
    void loadPuzzle(level, null);
  };

  const submit = async (grid: number[]) => {
    setStatus("submitting");
    setError(null);
    announce(t.announce.checking);
    const id = requestId.current;
    try {
      const res = await submitSudokuSolution({ puzzleId: puzzle.id, grid: formatGrid(grid) });
      if (id !== requestId.current) return;
      if (res.error) {
        setStatus("playing");
        setError(errorText(res.error));
        announce(errorText(res.error));
        return;
      }
      setProgress(res.progress);
      setStatus("solved");
      setSolvedAgain(!res.newlyCleared);
      setPuzzleCleared(true);
      announce(`${t.solvedTitle} ${res.newlyCleared ? t.solvedBody : t.solvedAgainBody}`);
      capturePostHogEvent("game_completed", { game: "sudoku", difficulty: puzzle.difficulty });
      if (res.unlocked) {
        celebrateLevel({
          key: celebrationSeenKey("games", viewerId, "sudoku", {
            kind: "unlocked",
            level: difficultyLevelNumber(res.unlocked),
          }),
          locale,
          dir,
          title: words.celebration.title,
          message: format(words.celebration.unlocked, { level: levelName(res.unlocked) }),
          closeLabel: words.celebration.close,
          muteLabel: words.celebration.mute,
          unmuteLabel: words.celebration.unmute,
        });
      }
    } catch {
      if (id !== requestId.current) return;
      setStatus("playing");
      setError(errorText("other"));
    }
  };

  // After a solve, the next puzzle button takes focus (the board's controls are disabled).
  useEffect(() => {
    if (status === "solved") nextButton.current?.focus();
  }, [status]);

  const announceChange = (change: BoardChange, cell: number, digit: number) => {
    const at = { row: rowOf(cell) + 1, col: colOf(cell) + 1 };
    if (change === "entered") announce(format(t.announce.entered, { ...at, digit }));
    else if (change === "erased") announce(format(t.announce.erased, at));
    else if (change === "noteOn") announce(format(t.announce.noteOn, { ...at, digit }));
    else if (change === "noteOff") announce(format(t.announce.noteOff, { ...at, digit }));
    else if (change === "given") announce(t.announce.given);
  };

  const afterEdit = (next: BoardState, change: BoardChange) => {
    if (change === "none" || change === "given") return;
    setBoard(next);
    setConflicts(null);
    setError(null);
    setRestored(false);
    if (!started.current.has(puzzle.id) && (change === "entered" || change === "noteOn")) {
      started.current.add(puzzle.id);
      capturePostHogEvent("game_started", { game: "sudoku", difficulty: puzzle.difficulty });
    }
    if (change === "entered" && isBoardFull(next)) {
      // This tap may open a level: let its applause play (celebration-sound.ts needs a tap).
      unlockCelebrationSound();
      const grid = boardValues(next);
      if (conflictingCells(grid).size > 0) announce(t.announce.fullWithConflicts);
      else void submit(grid);
    }
  };

  const typeDigit = (digit: number) => {
    if (!playing) return;
    const { state, change } = enterDigit(board, selected, digit, notesMode);
    announceChange(change, selected, digit);
    afterEdit(state, change);
  };

  const erase = () => {
    if (!playing) return;
    const { state, change } = eraseCell(board, selected);
    announceChange(change, selected, 0);
    afterEdit(state, change);
  };

  const undo = () => {
    if (!playing) return;
    const prev = undoMove(board);
    if (!prev) {
      announce(t.announce.nothingToUndo);
      return;
    }
    setBoard(prev);
    setConflicts(null);
    announce(t.announce.undone);
  };

  const toggleNotes = () => {
    if (!playing) return;
    announce(notesMode ? t.announce.notesOff : t.announce.notesOn);
    setNotesMode(!notesMode);
  };

  const check = () => {
    if (!playing) return;
    const found = conflictingCells(values);
    setConflicts(found);
    if (found.size === 0 && isBoardFull(board)) {
      unlockCelebrationSound();
      void submit(values);
      return;
    }
    announce(found.size === 0 ? t.announce.noConflicts : plural(locale, t.announce.conflicts, found.size));
  };

  const startOver = () => {
    if (!playing) return;
    const next = clearBoard(board);
    if (next === board) return;
    setBoard(next);
    setConflicts(null);
    setRestored(false);
  };

  const nextPuzzle = () => {
    if (loading) return;
    if (status !== "solved" && hasPlayerInput(board) && !confirmSkip) {
      setConfirmSkip(true);
      return;
    }
    setConfirmSkip(false);
    void loadPuzzle(puzzle.difficulty, puzzle.id);
  };

  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const move = moveSelection(selected, e.key);
    if (move !== null) {
      e.preventDefault();
      focusCell.current = true;
      setSelected(move);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "z") {
      e.preventDefault();
      undo();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const digit = keyToDigit(e.key);
    if (digit) {
      e.preventDefault();
      typeDigit(digit);
    } else if (e.key === "Backspace" || e.key === "Delete" || e.key === "0") {
      e.preventDefault();
      erase();
    } else if (e.key === "n" || e.key === "N") {
      e.preventDefault();
      toggleNotes();
    }
  };

  const shownConflicts = conflicts ?? new Set<number>();
  const peers = new Set(PEERS[selected]);

  const cellLabel = (i: number) => {
    const position = format(t.position, { row: rowOf(i) + 1, col: colOf(i) + 1 });
    let label: string;
    if (puzzle.givens[i]) label = format(t.cellGiven, { position, digit: puzzle.givens[i] });
    else if (board.entries[i]) label = format(t.cellEntry, { position, digit: board.entries[i] });
    else if (board.notes[i]) label = format(t.cellNotes, { position, notes: noteDigits(board.notes[i]).join(" ") });
    else label = format(t.cellEmpty, { position });
    return shownConflicts.has(i) ? format(t.cellConflict, { label }) : label;
  };

  const counts = progress.cleared;
  const firstLocked = GAME_DIFFICULTIES.find((d) => !progress.unlocked.includes(d));
  const reason = firstLocked ? lockReason(firstLocked, counts) : null;
  const hintId = "sudoku-keyboard-hint";

  const boardStyle = {
    "--sudoku-ring": SUDOKU_COLORS.ring,
    "--sudoku-conflict-mark": SUDOKU_COLORS.conflictMark,
  } as CSSProperties;

  return (
    <div className="space-y-5">
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{words.levelLabel}</legend>
        <div className="grid grid-cols-3 gap-1 rounded-2xl border border-line bg-surface p-1">
          {GAME_DIFFICULTIES.map((level) => {
            const open = progress.unlocked.includes(level);
            return (
              <label
                key={level}
                className={`relative flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-center text-sm font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${
                  difficulty === level
                    ? "cursor-pointer bg-accent text-accent-ink shadow-[var(--shadow-sm)]"
                    : open
                      ? "cursor-pointer text-foreground hover:bg-accent-soft"
                      : "cursor-not-allowed text-foreground-soft"
                }`}
              >
                <input
                  type="radio"
                  name="sudoku-level"
                  value={level}
                  className="sr-only"
                  checked={difficulty === level}
                  // Not while a finished board is being checked: its answer (and any level it opens) must land.
                  disabled={!open || status === "submitting"}
                  aria-label={open ? undefined : format(words.lockedLevel, { level: levelName(level) })}
                  onChange={() => chooseDifficulty(level)}
                />
                {!open && <Lock size={14} aria-hidden="true" />}
                <span>{levelName(level)}</span>
              </label>
            );
          })}
        </div>
        {reason && firstLocked && (
          <p className="flex items-start gap-1.5 text-xs text-foreground-soft">
            <Lock size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              {format(plural(locale, words.lockReason, reason.remaining), {
                level: levelName(reason.clearIn),
                next: levelName(firstLocked),
              })}
            </span>
          </p>
        )}
        <p className="text-xs text-foreground-soft">
          {format(plural(locale, words.clearedCount, counts[difficulty]), { level: levelName(difficulty) })}
        </p>
      </fieldset>

      <div className="space-y-1">
        <p className="text-sm">{t.howTo}</p>
        <p id={hintId} className="hidden text-xs text-foreground-soft sm:block">
          {t.keyboardHint}
        </p>
      </div>

      {(restored || puzzleCleared) && status !== "solved" && (
        <p className="text-xs text-foreground-soft">{restored ? t.restored : t.alreadyCleared}</p>
      )}

      <div className="sudoku-stage relative mx-auto w-full max-w-[30rem] pb-3" data-no-tab-swipe="">
        <div
          role="grid"
          aria-label={t.board}
          aria-describedby={hintId}
          aria-busy={loading || undefined}
          dir="ltr"
          data-no-tab-swipe=""
          onKeyDown={onGridKey}
          style={boardStyle}
          className={`sudoku-board relative flex flex-col gap-[3px] rounded-[1.1rem] p-1.5 sm:p-2 ${
            loading ? "opacity-60" : ""
          }`}
        >
          {Array.from({ length: 9 }, (_, r) => (
            <div key={r} role="row" className={`flex gap-[3px] ${r === 2 || r === 5 ? "mb-[4px]" : ""}`}>
              {Array.from({ length: 9 }, (_, c) => {
                const i = r * 9 + c;
                const value = values[i];
                const given = puzzle.givens[i] > 0;
                const conflict = shownConflicts.has(i);
                const look = {
                  selected: i === selected,
                  peer: peers.has(i),
                  sameDigit: value > 0 && value === selectedValue && i !== selected,
                  conflict,
                };
                const style = {
                  "--cell-bg": cellBackground(boxOf(i), look),
                  "--cell-fg": cellTextColor(given, conflict),
                } as CSSProperties;
                return (
                  <div
                    key={i}
                    ref={(el) => {
                      cellRefs.current[i] = el;
                    }}
                    role="gridcell"
                    tabIndex={i === selected ? 0 : -1}
                    aria-selected={i === selected}
                    aria-readonly={given || undefined}
                    aria-label={cellLabel(i)}
                    data-conflict={conflict || undefined}
                    onClick={() => {
                      focusCell.current = true;
                      setSelected(i);
                    }}
                    onFocus={() => setSelected(i)}
                    style={style}
                    className={`sudoku-cell relative flex aspect-square min-w-0 flex-1 items-center justify-center rounded-md outline-none sm:rounded-lg ${
                      c === 2 || c === 5 ? "me-[4px]" : ""
                    }`}
                  >
                    {value > 0 ? (
                      <span
                        key={`${puzzle.id}-${value}`}
                        aria-hidden="true"
                        className={`text-[clamp(1rem,5.2vw,1.6rem)] leading-none ${given ? "font-bold" : "sudoku-digit-in font-semibold"}`}
                      >
                        {value}
                      </span>
                    ) : board.notes[i] ? (
                      <span
                        aria-hidden="true"
                        className="grid h-full w-full grid-cols-3 grid-rows-3 p-[2px] text-[clamp(0.5rem,2.1vw,0.7rem)] font-medium leading-none"
                        style={{ color: SUDOKU_COLORS.noteText }}
                      >
                        {Array.from({ length: 9 }, (_, k) => (
                          <span key={k} className="flex items-center justify-center">
                            {board.notes[i] & (1 << k) ? k + 1 : ""}
                          </span>
                        ))}
                      </span>
                    ) : null}
                    {conflict && (
                      <span
                        aria-hidden="true"
                        className="absolute end-[3px] top-[1px] text-[0.6rem] font-black leading-none"
                        style={{ color: SUDOKU_COLORS.conflictMark }}
                      >
                        !
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {/* Over the board (not inside the grid, whose children are rows only). */}
        {status === "solved" && (
          <div className="sudoku-solved absolute inset-3 flex flex-col items-center justify-center gap-2 rounded-2xl bg-white/90 p-4 text-center shadow-[0_12px_30px_rgb(15_23_42/0.35)]">
            <CheckCircle2 size={40} aria-hidden="true" style={{ color: "#15803d" }} />
            <p className="text-xl font-bold" style={{ color: SUDOKU_COLORS.givenText }}>
              {t.solvedTitle}
            </p>
            <p className="max-w-[18rem] text-sm" style={{ color: SUDOKU_COLORS.givenText }}>
              {solvedAgain ? t.solvedAgainBody : t.solvedBody}
            </p>
            <button
              ref={nextButton}
              type="button"
              onClick={nextPuzzle}
              disabled={loading}
              className="mt-1 inline-flex min-h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold"
              style={{ background: PAD_COLORS.keyTop, color: PAD_COLORS.keyText }}
            >
              <SkipForward size={16} aria-hidden="true" />
              {t.nextPuzzle}
            </button>
          </div>
        )}
      </div>

      {shownConflicts.size > 0 && <p className="text-xs text-foreground-soft">{t.conflictLegend}</p>}

      <div role="group" aria-label={t.pad} data-no-tab-swipe="" className="space-y-2" style={{ touchAction: "manipulation" }}>
        <div className="grid grid-cols-5 gap-2">
          {Array.from({ length: 9 }, (_, k) => {
            const digit = k + 1;
            return (
              <button
                key={digit}
                type="button"
                disabled={!playing}
                onClick={() => typeDigit(digit)}
                aria-label={format(notesMode ? t.noteDigit : t.enterDigit, { digit })}
                className="sudoku-pad-key relative flex min-h-12 flex-col items-center justify-center rounded-xl font-bold disabled:opacity-50"
                style={
                  {
                    "--pad-top": PAD_COLORS.keyTop,
                    "--pad-bottom": PAD_COLORS.keyBottom,
                    color: PAD_COLORS.keyText,
                  } as CSSProperties
                }
              >
                <span className="text-xl leading-none">{digit}</span>
                <span aria-hidden="true" className="mt-0.5 text-[0.65rem] font-medium leading-none" style={{ color: PAD_COLORS.keyCount }}>
                  {left[digit]}
                </span>
              </button>
            );
          })}
          <button
            type="button"
            disabled={!playing}
            onClick={erase}
            className="flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl text-xs font-semibold disabled:opacity-50"
            style={{ background: PAD_COLORS.tool, color: PAD_COLORS.toolText }}
          >
            <Eraser size={18} aria-hidden="true" />
            {t.erase}
          </button>
        </div>
        <div className="grid grid-cols-4 gap-2">
          <button
            type="button"
            disabled={!playing}
            onClick={toggleNotes}
            aria-pressed={notesMode}
            className="flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl text-xs font-semibold disabled:opacity-50"
            style={
              notesMode
                ? { background: PAD_COLORS.notesOn, color: PAD_COLORS.notesOnText }
                : { background: PAD_COLORS.tool, color: PAD_COLORS.toolText }
            }
          >
            <Pencil size={16} aria-hidden="true" />
            {t.notes}
          </button>
          <button
            type="button"
            disabled={!playing}
            onClick={undo}
            className="flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl text-xs font-semibold disabled:opacity-50"
            style={{ background: PAD_COLORS.tool, color: PAD_COLORS.toolText }}
          >
            <Undo2 size={16} aria-hidden="true" />
            {t.undo}
          </button>
          <button
            type="button"
            disabled={!playing}
            onClick={check}
            className="flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl text-xs font-semibold disabled:opacity-50"
            style={{ background: PAD_COLORS.tool, color: PAD_COLORS.toolText }}
          >
            <SearchCheck size={16} aria-hidden="true" />
            {t.check}
          </button>
          <button
            type="button"
            disabled={!playing}
            onClick={startOver}
            className="flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl text-xs font-semibold disabled:opacity-50"
            style={{ background: PAD_COLORS.tool, color: PAD_COLORS.toolText }}
          >
            <RotateCcw size={16} aria-hidden="true" />
            {t.startOver}
          </button>
        </div>
      </div>

      {status !== "solved" && (
        <div className="space-y-2">
          {confirmSkip ? (
            <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
              <p className="text-sm">{t.skipConfirm}</p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={nextPuzzle}
                  disabled={loading}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-50"
                >
                  <SkipForward size={16} aria-hidden="true" />
                  {t.nextPuzzle}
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
              onClick={nextPuzzle}
              disabled={loading || status === "submitting"}
              className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-medium hover:border-accent hover:text-accent disabled:opacity-50"
            >
              <SkipForward size={16} aria-hidden="true" />
              {t.nextPuzzle}
            </button>
          )}
        </div>
      )}

      {loading && <p className="text-sm text-foreground-soft">{words.loading}</p>}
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
