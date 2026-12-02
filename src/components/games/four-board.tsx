"use client";

import { useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { ArrowDown } from "lucide-react";
import { useGamesText } from "@/components/games/games-text";
import { format } from "@/lib/i18n/locales";
import { FOUR_COLORS, FOUR_DISCS, fourDropMs } from "@/lib/games/four/palette";
import {
  FOUR_COLUMNS,
  FOUR_ROWS,
  canDrop,
  cellIndex,
  landingRows,
  replayColumns,
  type Player,
} from "@/lib/games/four/rules";

// The Four in a Row board (Games hub Phase 3), shared by the solo game against the computer and the shared matches.
// Presentation only: it draws a move list and reports which column the player chose; the parent decides whether a
// move is allowed and what happens next. Accessibility: the board is a `role="grid"` of rows and labelled cells (row,
// column, whose disc and its mark, and whether it is part of the line that ended the game); above it a toolbar of seven
// column buttons with ONE roving tab stop (Left/Right/Home/End move between them, Enter/Space or a tap drops, keys 1-7
// drop straight into a column), each at least 44px tall. A full column's button stays focusable but says it is full
// (aria-disabled). The board is `dir="ltr"` in every language (columns are counted left to right on screen) and
// carries `data-no-tab-swipe` so the page's tab swipe never takes a tap on it. Discs: the first player's carries a ring
// mark and the second player's a cross (FOUR_DISCS), never colour alone, contrast-tested in four/palette.test.ts. A new
// disc falls from above its column (a transform tween, FOUR_DROP_* ms per row, no bounce); under reduced motion it is
// simply there (globals.css). Live announcements are the parent's: it knows who moved.

export type FourBoardProps = {
  /** Every column played, in order; the first player's discs are the even indexes. */
  moves: readonly number[];
  /** The cells of the line that ended the game, if any. */
  line: readonly number[];
  /** Who owns each disc, as a noun phrase for labels ("your disc", "Amara's disc"). */
  owners: Record<Player, string>;
  /** Whether the player may drop a disc now. */
  canPlay: boolean;
  onDrop: (column: number) => void;
};

export function FourBoard({ moves, line, owners, canPlay, onDrop }: FourBoardProps) {
  const { t: words } = useGamesText();
  const t = words.four;
  const state = useMemo(() => replayColumns(moves), [moves]);
  const rows = useMemo(() => landingRows(moves) ?? [], [moves]);
  const board = state?.board ?? [];
  const [focusColumn, setFocusColumn] = useState(3);
  // Discs present when the board was drawn don't fall again; only those added since do. A shorter list (a new game)
  // resets it (state adjusted during render, React's pattern for a prop change).
  const [animateFrom, setAnimateFrom] = useState(moves.length);
  if (moves.length < animateFrom) setAnimateFrom(moves.length);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const inLine = useMemo(() => new Set(line), [line]);
  const moveAt = useMemo(() => {
    const at = new Map<number, number>();
    moves.forEach((column, i) => at.set(cellIndex(rows[i] ?? 0, column), i));
    return at;
  }, [moves, rows]);

  const focusTo = (column: number) => {
    const next = (column + FOUR_COLUMNS) % FOUR_COLUMNS;
    setFocusColumn(next);
    buttons.current[next]?.focus();
  };

  const tryDrop = (column: number) => {
    if (!canPlay || !canDrop(board, column)) return;
    onDrop(column);
  };

  const onToolbarKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "ArrowLeft") focusTo(focusColumn - 1);
    else if (e.key === "ArrowRight") focusTo(focusColumn + 1);
    else if (e.key === "Home") focusTo(0);
    else if (e.key === "End") focusTo(FOUR_COLUMNS - 1);
    else if (/^[1-7]$/.test(e.key)) {
      const column = Number(e.key) - 1;
      focusTo(column);
      tryDrop(column);
    } else return;
    e.preventDefault();
  };

  const discOf = (index: number): Player => (index % 2 === 0 ? 1 : 2);
  const markName = (player: Player) => (FOUR_DISCS[player].shape === "ring" ? t.markRing : t.markCross);

  const cellLabel = (row: number, column: number) => {
    const cell = cellIndex(row, column);
    const index = moveAt.get(cell);
    const at = { row: row + 1, col: column + 1 };
    if (index === undefined || board[cell] === 0) return format(t.cellEmpty, at);
    const player = discOf(index);
    const label = format(t.cell, { ...at, disc: owners[player], mark: markName(player) });
    return inLine.has(cell) ? format(t.cellInLine, { label }) : label;
  };

  const style = {
    "--four-frame": FOUR_COLORS.frame,
    "--four-hole": FOUR_COLORS.hole,
    "--four-line": FOUR_COLORS.line,
  } as CSSProperties;

  return (
    <div className="four-stage mx-auto w-full max-w-[28rem]" dir="ltr" data-no-tab-swipe="" style={style}>
      <div
        role="toolbar"
        aria-label={t.columns}
        aria-orientation="horizontal"
        onKeyDown={onToolbarKey}
        className="four-columns mb-2 grid grid-cols-7 gap-1.5 px-2"
      >
        {Array.from({ length: FOUR_COLUMNS }, (_, column) => {
          const full = !canDrop(board, column);
          return (
            <button
              key={column}
              ref={(el) => {
                buttons.current[column] = el;
              }}
              type="button"
              tabIndex={column === focusColumn ? 0 : -1}
              aria-disabled={!canPlay || full || undefined}
              aria-label={format(full ? t.columnFull : t.dropIn, { n: column + 1 })}
              onFocus={() => setFocusColumn(column)}
              onClick={() => {
                setFocusColumn(column);
                tryDrop(column);
              }}
              className="four-column-key flex min-h-11 items-center justify-center rounded-lg text-sm font-semibold aria-disabled:opacity-45"
              style={{ background: FOUR_COLORS.button, color: FOUR_COLORS.buttonText }}
            >
              <span aria-hidden="true" className="flex flex-col items-center leading-none">
                <span>{column + 1}</span>
                <ArrowDown size={14} />
              </span>
            </button>
          );
        })}
      </div>
      <div role="grid" aria-label={t.board} aria-readonly="true" className="four-board rounded-[1.1rem] p-2">
        {Array.from({ length: FOUR_ROWS }, (_, row) => (
          <div role="row" key={row} className="four-row grid grid-cols-7">
            {Array.from({ length: FOUR_COLUMNS }, (_, column) => {
              const cell = cellIndex(row, column);
              const index = moveAt.get(cell);
              const player = index === undefined || board[cell] === 0 ? null : discOf(index);
              const disc = player ? FOUR_DISCS[player] : null;
              const falling = index !== undefined && index >= animateFrom;
              return (
                <div
                  role="gridcell"
                  key={column}
                  aria-label={cellLabel(row, column)}
                  onClick={() => tryDrop(column)}
                  className="four-cell"
                >
                  {disc && (
                    <span
                      aria-hidden="true"
                      className={`four-disc${falling ? " four-disc-drop" : ""}${inLine.has(cell) ? " four-disc-line" : ""}`}
                      style={
                        {
                          "--four-fill": disc.fill,
                          "--four-fall": row + 1,
                          "--four-drop-ms": `${fourDropMs(row + 1)}ms`,
                        } as CSSProperties
                      }
                    >
                      <svg viewBox="0 0 100 100" className="four-mark">
                        {disc.shape === "ring" ? (
                          <circle cx="50" cy="50" r="22" fill="none" stroke={disc.mark} strokeWidth="11" />
                        ) : (
                          <path d="M32 32 L68 68 M68 32 L32 68" stroke={disc.mark} strokeWidth="12" strokeLinecap="round" />
                        )}
                      </svg>
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

/** A small disc swatch with its mark, for legends ("Your discs: ring"). */
export function FourDiscSwatch({ player }: { player: Player }) {
  const disc = FOUR_DISCS[player];
  return (
    <span aria-hidden="true" className="four-swatch inline-block" style={{ "--four-fill": disc.fill } as CSSProperties}>
      <svg viewBox="0 0 100 100" className="four-mark">
        {disc.shape === "ring" ? (
          <circle cx="50" cy="50" r="22" fill="none" stroke={disc.mark} strokeWidth="11" />
        ) : (
          <path d="M32 32 L68 68 M68 32 L32 68" stroke={disc.mark} strokeWidth="12" strokeLinecap="round" />
        )}
      </svg>
    </span>
  );
}
