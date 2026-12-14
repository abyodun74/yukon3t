"use client";

import { useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { useGamesText } from "@/components/games/games-text";
import { format } from "@/lib/i18n/locales";
import { TTT_COLORS, TTT_MARKS } from "@/lib/games/tictactoe/palette";
import { replayCells, type TttPlayer, type TttVariant } from "@/lib/games/tictactoe/rules";

// The Tic-Tac-Toe board (Games hub Phase 9), shared by the solo game against the computer and the shared matches.
// Presentation only: it draws a move list on a board of `variant` and reports which square the player chose; the parent
// decides whether a move is allowed and what happens next. Accessibility: a `role="grid"` of rows whose cells each hold
// one button (at least 44px), with ONE roving tab stop: the arrow keys move between squares, Home / End go to the start
// and end of a row, Enter / Space or a tap marks the square. Each square's label says its row, column, whose mark it
// holds (and the mark's shape) and whether it is part of the line that ended the game. A taken square stays focusable but
// says so (aria-disabled). `dir="ltr"` in every language (columns are counted left to right on screen) and
// `data-no-tab-swipe`, so the page's tab swipe never takes a tap on it. Marks: X a cross, O a ring (TTT_MARKS), never
// colour alone, contrast-tested in tictactoe/palette.test.ts. A new mark draws in (a short scale tween, no bounce); under
// reduced motion it is simply there (globals.css). Live announcements are the parent's: it knows who moved.

export type TicTacToeBoardProps = {
  variant: TttVariant;
  /** Every square played, in order; X's are the even indexes. */
  moves: readonly number[];
  /** The squares of the line that ended the game, if any. */
  line: readonly number[];
  /** Who owns each mark, as a noun phrase for labels ("your mark", "Amara's mark"). */
  owners: Record<TttPlayer, string>;
  /** Whether the player may mark a square now. */
  canPlay: boolean;
  onPlay: (cell: number) => void;
};

/** One mark's drawing (a cross for X, a ring for O). */
export function TicTacToeMark({ player, className }: { player: TttPlayer; className?: string }) {
  const mark = TTT_MARKS[player];
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" className={className}>
      {mark.shape === "ring" ? (
        <circle cx="50" cy="50" r="28" fill="none" stroke={mark.color} strokeWidth="12" />
      ) : (
        <path d="M24 24 L76 76 M76 24 L24 76" stroke={mark.color} strokeWidth="13" strokeLinecap="round" />
      )}
    </svg>
  );
}

export function TicTacToeBoard({ variant, moves, line, owners, canPlay, onPlay }: TicTacToeBoardProps) {
  const { t: words } = useGamesText();
  const t = words.ticTacToe;
  const { size } = variant;
  const state = useMemo(() => replayCells(variant, moves), [variant, moves]);
  const board = state?.board ?? [];
  const [focusCell, setFocusCell] = useState(Math.floor((size * size) / 2));
  // Marks present when the board was drawn don't draw in again; a shorter list (a new game) resets it.
  const [animateFrom, setAnimateFrom] = useState(moves.length);
  if (moves.length < animateFrom) setAnimateFrom(moves.length);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const inLine = useMemo(() => new Set(line), [line]);
  const moveAt = useMemo(() => {
    const at = new Map<number, number>();
    moves.forEach((cell, i) => at.set(cell, i));
    return at;
  }, [moves]);

  const focusTo = (cell: number) => {
    const next = Math.max(0, Math.min(size * size - 1, cell));
    setFocusCell(next);
    buttons.current[next]?.focus();
  };

  const tryPlay = (cell: number) => {
    if (!canPlay || board[cell] !== 0) return;
    onPlay(cell);
  };

  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const row = Math.floor(focusCell / size);
    const col = focusCell % size;
    if (e.key === "ArrowLeft") focusTo(row * size + Math.max(0, col - 1));
    else if (e.key === "ArrowRight") focusTo(row * size + Math.min(size - 1, col + 1));
    else if (e.key === "ArrowUp") focusTo(Math.max(0, row - 1) * size + col);
    else if (e.key === "ArrowDown") focusTo(Math.min(size - 1, row + 1) * size + col);
    else if (e.key === "Home") focusTo(row * size);
    else if (e.key === "End") focusTo(row * size + size - 1);
    else return;
    e.preventDefault();
  };

  const markName = (player: TttPlayer) => (TTT_MARKS[player].shape === "ring" ? t.markO : t.markX);

  const cellLabel = (cell: number) => {
    const at = { row: Math.floor(cell / size) + 1, col: (cell % size) + 1 };
    const index = moveAt.get(cell);
    if (index === undefined) return format(t.cellEmpty, at);
    const player: TttPlayer = index % 2 === 0 ? 1 : 2;
    const label = format(t.cell, { ...at, owner: owners[player], mark: markName(player) });
    return inLine.has(cell) ? format(t.cellInLine, { label }) : label;
  };

  const style = {
    "--ttt-board": TTT_COLORS.board,
    "--ttt-cell": TTT_COLORS.cell,
    "--ttt-focus": TTT_COLORS.focus,
    "--ttt-line": TTT_COLORS.line,
    gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))`,
  } as CSSProperties;

  return (
    <div className="mx-auto w-full max-w-[26rem]" dir="ltr" data-no-tab-swipe="">
      <div role="grid" aria-label={format(t.board, { size, connect: variant.connect })} onKeyDown={onGridKey} className="ttt-board" style={style}>
        {Array.from({ length: size }, (_, row) => (
          <div role="row" key={row} className="contents">
            {Array.from({ length: size }, (_, col) => {
              const cell = row * size + col;
              const index = moveAt.get(cell);
              const player: TttPlayer | null = index === undefined ? null : index % 2 === 0 ? 1 : 2;
              const fresh = index !== undefined && index >= animateFrom;
              return (
                <div role="gridcell" key={col} className="ttt-cell-wrap">
                  <button
                    ref={(el) => {
                      buttons.current[cell] = el;
                    }}
                    type="button"
                    tabIndex={cell === focusCell ? 0 : -1}
                    aria-disabled={!canPlay || player !== null || undefined}
                    aria-label={cellLabel(cell)}
                    onFocus={() => setFocusCell(cell)}
                    onClick={() => {
                      setFocusCell(cell);
                      tryPlay(cell);
                    }}
                    className={`ttt-cell min-h-11 min-w-11${inLine.has(cell) ? " ttt-cell-line" : ""}`}
                  >
                    {player && <TicTacToeMark player={player} className={`ttt-mark${fresh ? " ttt-mark-in" : ""}`} />}
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
