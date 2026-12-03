"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowDown, ArrowRight, Repeat2, RotateCcw, Shuffle, SkipForward, ZoomIn, ZoomOut } from "lucide-react";
import { useGamesText } from "@/components/games/games-text";
import { format, plural } from "@/lib/i18n/locales";
import type { Dawg } from "@/lib/games/word-tiles/dawg";
import { BLANK, RACK_SIZE, tileValue } from "@/lib/games/word-tiles/language";
import { PREMIUM } from "@/lib/games/word-tiles/layout";
import { WT_COLORS, WT_PREMIUM_COLORS } from "@/lib/games/word-tiles/palette";
import { WORD_TILES_EN, checkPlacementOn, formedWords, type Board, type Placement } from "@/lib/games/word-tiles/rules";

// The Word Tiles board (Games hub Phase 6), shared by solo play and shared matches: the 15 x 15 board, the player's
// rack and the turn's controls. It only builds the player's move (tiles laid this turn are "pending", on this device
// only) and hands it to the parent (onPlay / onExchange / onPass), which checks it and answers whether it went through.
// A real DOM board in a perspective stage, tilted a little like the other Games hub boards (globals.css `.wt-*`; flat
// under reduced motion and while zoomed).
// Three ways to lay a tile, all equivalent: tap a rack tile then an empty square; drag a rack tile onto a square (and
// a pending tile to another square, or back onto the rack); or with a keyboard, move with the arrow keys on the board
// (`role="grid"` of 15 rows of labelled gridcells, ONE roving tab stop) and type a letter: the rack's tile of that letter
// (or a blank, as that letter) goes on the highlighted square and the highlight moves on across or down ("/" or the
// Typing goes button switches); Backspace takes the last tile back, Space puts the chosen rack tile down or picks a
// pending one back up, Enter plays. A blank opens a letter chooser (`role="dialog"`, Escape cancels). Tapping a pending
// tile takes it back. Validity hints are LIVE (a decision, documented in CLAUDE.md): while tiles are down the panel
// lists the words they make, whether each is in the word list, and the points; the server checks again on Play.
// Every square's label says its row, column, premium (in words), tile and state; premiums show text (2L, 3L, 2W, 3W, a
// star) and colour only as a second cue (palette.ts, contrast-tested). On a 320-360px screen a square is ~20-23px:
// "Zoom in" doubles it (~46px) inside a scrollable box you pan by scrolling, with the highlighted square kept in view.
// The board is `dir="ltr"` in every language, carries `data-no-tab-swipe`, and uses touch-action manipulation (the page
// still scrolls); rack tiles and pending tiles use touch-action none so a drag doesn't scroll. A placed tile drops in a
// short tween (WT_PLACE_MS); under reduced motion it simply appears.

export type WordTilesBoardProps = {
  board: Board;
  rack: string;
  canPlay: boolean;
  busy: boolean;
  dictionary: Dawg | null;
  /** The squares of the last move (marked, and said in their labels). */
  lastSquares: ReadonlySet<number>;
  bagCount: number;
  onPlay: (tiles: Placement[]) => Promise<boolean>;
  onExchange: (tiles: string) => Promise<boolean>;
  onPass: () => Promise<boolean>;
  announce: (text: string) => void;
};

type Pending = { slot: number; letter: string; blank: boolean };
type Drag = { slot: number; fromCell: number | null; startX: number; startY: number; x: number; y: number; active: boolean };

const N = WORD_TILES_EN.layout.size;
const ALPHABET = WORD_TILES_EN.tiles.alphabet;

function premiumKey(p: number) {
  return p === PREMIUM.doubleLetter
    ? "doubleLetter"
    : p === PREMIUM.tripleLetter
      ? "tripleLetter"
      : p === PREMIUM.doubleWord
        ? "doubleWord"
        : p === PREMIUM.tripleWord
          ? "tripleWord"
          : p === PREMIUM.start
            ? "start"
            : "plain";
}

export function WordTilesBoard({
  board,
  rack,
  canPlay,
  busy,
  dictionary,
  lastSquares,
  bagCount,
  onPlay,
  onExchange,
  onPass,
  announce,
}: WordTilesBoardProps) {
  const { t: words, locale } = useGamesText();
  const t = words.wordTiles;
  // The rack's display order (slot = index into `rack`) and the tiles laid this turn; both reset when the rack changes.
  const [shownRack, setShownRack] = useState(rack);
  const [order, setOrder] = useState<number[]>(() => [...rack].map((_, i) => i));
  const [pending, setPending] = useState<Map<number, Pending>>(() => new Map());
  const [selected, setSelected] = useState<number | null>(null);
  if (shownRack !== rack) {
    setShownRack(rack);
    setOrder([...rack].map((_, i) => i));
    setPending(new Map());
    setSelected(null);
  }
  // A committed board that now covers a pending square (the other player's move landed) drops those tiles.
  const [shownBoard, setShownBoard] = useState(board);
  if (shownBoard !== board) {
    setShownBoard(board);
    if ([...pending.keys()].some((i) => board[i])) setPending(new Map([...pending].filter(([i]) => !board[i])));
  }
  const [focus, setFocus] = useState(WORD_TILES_EN.layout.start);
  const [direction, setDirection] = useState<"across" | "down">("across");
  const [zoom, setZoom] = useState(false);
  const [blankFor, setBlankFor] = useState<{ cell: number; slot: number } | null>(null);
  const [swapMode, setSwapMode] = useState(false);
  const [swapPicked, setSwapPicked] = useState<Set<number>>(() => new Set());
  const [passConfirm, setPassConfirm] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  const cells = useRef(new Map<number, HTMLDivElement | null>());
  const blankFirst = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (blankFor) blankFirst.current?.focus();
  }, [blankFor]);

  const usedSlots = useMemo(() => new Set([...pending.values()].map((p) => p.slot)), [pending]);
  const placements: Placement[] = useMemo(
    () => [...pending].map(([i, p]) => ({ row: Math.floor(i / N), col: i % N, letter: p.letter, blank: p.blank })),
    [pending],
  );
  const interactive = canPlay && !busy;

  const tileName = (letter: string, blank: boolean) =>
    blank ? format(t.blankTile, { letter }) : format(t.tile, { letter, n: tileValue(WORD_TILES_EN.tiles, letter) });
  const rackTileName = (tile: string) => (tile === BLANK ? t.blankInRack : tileName(tile, false));

  const cellLabel = (i: number) => {
    const row = Math.floor(i / N) + 1;
    const col = (i % N) + 1;
    const square = t.squares[premiumKey(WORD_TILES_EN.layout.premium[i]) as keyof typeof t.squares];
    const committed = board[i];
    const mine = pending.get(i);
    let label = committed
      ? format(t.cellTile, { row, col, square, tile: tileName(committed.letter, committed.blank) })
      : mine
        ? format(t.cellTile, { row, col, square, tile: tileName(mine.letter, mine.blank) })
        : format(t.cellEmpty, { row, col, square });
    if (mine) label = format(t.cellNew, { label });
    if (lastSquares.has(i)) label = format(t.cellLast, { label });
    if (i === focus && interactive) label = format(t.cellCursor, { label, direction: t.directions[direction] });
    return label;
  };

  // ---------- Preview ----------
  const preview = useMemo(() => {
    if (placements.length === 0) return null;
    const geometry = checkPlacementOn(WORD_TILES_EN, board, rack, placements, null);
    if (!geometry.ok) return { kind: "error" as const, error: geometry.error };
    const formed = formedWords(WORD_TILES_EN, board, placements).map((w) => ({
      word: w.word,
      points: w.score,
      known: dictionary ? dictionary.has(w.word) : null,
    }));
    return { kind: "ok" as const, words: formed, points: geometry.score, fullRack: geometry.fullRack };
  }, [placements, board, rack, dictionary]);

  // ---------- Laying and lifting tiles ----------
  const focusCell = (i: number) => {
    setFocus(i);
    const el = cells.current.get(i);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  };

  const place = (cell: number, slot: number, letter?: string) => {
    if (!interactive || board[cell] || usedSlots.has(slot)) return false;
    const tile = rack[slot];
    if (tile === BLANK && !letter) {
      setBlankFor({ cell, slot });
      return false;
    }
    const next = new Map(pending);
    // A tile already pending on this square goes back to the rack.
    next.set(cell, { slot, letter: tile === BLANK ? letter! : tile, blank: tile === BLANK });
    setPending(next);
    setSelected(null);
    const shown = tile === BLANK ? letter! : tile;
    announce(format(t.announce.placed, { tile: tileName(shown, tile === BLANK), row: Math.floor(cell / N) + 1, col: (cell % N) + 1 }));
    return true;
  };

  const lift = (cell: number) => {
    if (!pending.has(cell)) return;
    const next = new Map(pending);
    next.delete(cell);
    setPending(next);
    announce(t.announce.removed);
  };

  const move = (from: number, to: number) => {
    const tile = pending.get(from);
    if (!tile || board[to] || pending.has(to)) return;
    const next = new Map(pending);
    next.delete(from);
    next.set(to, tile);
    setPending(next);
    announce(format(t.announce.placed, { tile: tileName(tile.letter, tile.blank), row: Math.floor(to / N) + 1, col: (to % N) + 1 }));
  };

  const recall = () => {
    if (pending.size === 0) return;
    setPending(new Map());
    announce(t.announce.recalled);
  };

  const shuffle = () => {
    const next = [...order];
    for (let i = next.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [next[i], next[j]] = [next[j], next[i]];
    }
    setOrder(next);
    announce(t.announce.shuffled);
  };

  const advance = (from: number) => {
    let r = Math.floor(from / N);
    let c = from % N;
    do {
      if (direction === "across") c++;
      else r++;
    } while (r < N && c < N && board[r * N + c]);
    if (r < N && c < N) focusCell(r * N + c);
  };

  const activateCell = (cell: number) => {
    if (!interactive) return;
    if (pending.has(cell)) {
      lift(cell);
      return;
    }
    if (board[cell]) return;
    if (selected !== null) place(cell, selected);
  };

  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey || blankFor) return;
    const r = Math.floor(focus / N);
    const c = focus % N;
    const at = (row: number, col: number) => Math.max(0, Math.min(N - 1, row)) * N + Math.max(0, Math.min(N - 1, col));
    if (e.key === "ArrowUp") focusCell(at(r - 1, c));
    else if (e.key === "ArrowDown") focusCell(at(r + 1, c));
    else if (e.key === "ArrowLeft") focusCell(at(r, c - 1));
    else if (e.key === "ArrowRight") focusCell(at(r, c + 1));
    else if (e.key === "Home") focusCell(at(r, 0));
    else if (e.key === "End") focusCell(at(r, N - 1));
    else if (e.key === " ") activateCell(focus);
    else if (e.key === "Enter") void play();
    else if (e.key === "/") setDirection((d) => (d === "across" ? "down" : "across"));
    else if (e.key === "Backspace" || e.key === "Delete") {
      const target = pending.has(focus) ? focus : [...pending.keys()].at(-1);
      if (target === undefined) return;
      lift(target);
      focusCell(target);
    } else if (/^[a-z]$/i.test(e.key) && interactive && !board[focus]) {
      const letter = e.key.toUpperCase();
      if (!ALPHABET.includes(letter)) return;
      const free = order.filter((s) => !usedSlots.has(s) || pending.get(focus)?.slot === s);
      const slot = free.find((s) => rack[s] === letter) ?? free.find((s) => rack[s] === BLANK);
      if (slot === undefined) {
        announce(format(t.placeErrors.not_in_rack, {}));
        e.preventDefault();
        return;
      }
      const next = new Map(pending);
      next.set(focus, { slot, letter, blank: rack[slot] === BLANK });
      setPending(next);
      announce(format(t.announce.placed, { tile: tileName(letter, rack[slot] === BLANK), row: r + 1, col: c + 1 }));
      advance(focus);
    } else return;
    e.preventDefault();
  };

  // ---------- Drag and drop (pointer events; a tap stays a tap) ----------
  const startDrag = (e: ReactPointerEvent<HTMLElement>, slot: number, fromCell: number | null) => {
    if (!interactive || swapMode || e.button !== 0) return;
    const d: Drag = { slot, fromCell, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, active: false };
    dragRef.current = d;
    suppressClick.current = false;
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const moveDrag = (e: ReactPointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const active = d.active || Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 6;
    const next = { ...d, x: e.clientX, y: e.clientY, active };
    dragRef.current = next;
    if (active) setDrag(next);
  };
  const endDrag = (e: ReactPointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (!d || !d.active) return;
    suppressClick.current = true;
    const target = document.elementFromPoint(e.clientX, e.clientY);
    const cellEl = target?.closest<HTMLElement>("[data-wt-cell]");
    if (cellEl) {
      const cell = Number(cellEl.dataset.wtCell);
      if (d.fromCell !== null) move(d.fromCell, cell);
      else place(cell, d.slot);
      return;
    }
    if (d.fromCell !== null && target?.closest("[data-wt-rack]")) lift(d.fromCell);
  };

  // ---------- Turn actions ----------
  const play = async () => {
    if (!interactive || placements.length === 0) return;
    if (await onPlay(placements)) setPending(new Map());
  };

  const swapTiles = async () => {
    if (!interactive || swapPicked.size === 0) return;
    const tiles = [...swapPicked].map((s) => rack[s]).join("");
    if (await onExchange(tiles)) {
      setSwapMode(false);
      setSwapPicked(new Set());
    }
  };

  const pass = async () => {
    if (!interactive) return;
    setPassConfirm(false);
    recall();
    await onPass();
  };

  const chooseBlank = (letter: string | null) => {
    const pick = blankFor;
    setBlankFor(null);
    if (pick && letter) place(pick.cell, pick.slot, letter);
    if (pick) focusCell(pick.cell);
  };

  const words2 = (list: { word: string }[]) => list.map((w) => w.word).join(", ");
  const previewText = !preview
    ? t.preview.empty
    : preview.kind === "error"
      ? t.placeErrors[preview.error]
      : preview.words.some((w) => w.known === false)
        ? format(t.preview.notWords, { words: words2(preview.words.filter((w) => w.known === false)) })
        : `${format(plural(locale, t.preview.ok, preview.points), { words: words2(preview.words) })}${preview.fullRack ? ` ${t.preview.fullRack}` : ""}`;

  return (
    <div className="space-y-3">
      <div className={`wt-scroll ${zoom ? "wt-zoomed" : ""}`} data-no-tab-swipe="">
        <div className="wt-stage">
          <div
            role="grid"
            aria-label={t.board}
            dir="ltr"
            data-no-tab-swipe=""
            className="wt-board"
            onKeyDown={onGridKey}
            style={
              {
                "--wt-frame": WT_COLORS.frame,
                "--wt-grid": WT_COLORS.grid,
                "--wt-tile": WT_COLORS.tile,
                "--wt-tile-edge": WT_COLORS.tileEdge,
                "--wt-tile-text": WT_COLORS.tileText,
                "--wt-blank-text": WT_COLORS.blankText,
                "--wt-ink": WT_COLORS.ink,
                "--wt-halo": WT_COLORS.halo,
                "--wt-last": WT_COLORS.lastMark,
              } as CSSProperties
            }
          >
            {Array.from({ length: N }, (_, r) => (
              <div role="row" key={r} className="wt-row">
                {Array.from({ length: N }, (_, c) => {
                  const i = r * N + c;
                  const p = WORD_TILES_EN.layout.premium[i];
                  const colors = WT_PREMIUM_COLORS[p];
                  const committed = board[i];
                  const mine = pending.get(i);
                  const tile = committed ?? mine;
                  const short = p === PREMIUM.start ? "★" : p === PREMIUM.none ? "" : t.squareShort[premiumKey(p) as keyof typeof t.squareShort];
                  return (
                    <div
                      key={c}
                      role="gridcell"
                      ref={(el) => {
                        cells.current.set(i, el);
                      }}
                      data-wt-cell={i}
                      tabIndex={i === focus ? 0 : -1}
                      aria-label={cellLabel(i)}
                      className="wt-cell"
                      data-cursor={i === focus && interactive ? "" : undefined}
                      style={{ background: colors.bg, color: colors.fg }}
                      onClick={() => {
                        if (suppressClick.current) {
                          suppressClick.current = false;
                          return;
                        }
                        setFocus(i);
                        activateCell(i);
                      }}
                    >
                      {!tile && short && (
                        <span className="wt-premium" aria-hidden="true">
                          {short}
                        </span>
                      )}
                      {tile && (
                        <span
                          aria-hidden="true"
                          className={`wt-tile ${mine ? "wt-tile-new" : ""} ${lastSquares.has(i) ? "wt-tile-last" : ""}`}
                          onPointerDown={mine ? (e) => startDrag(e, mine.slot, i) : undefined}
                          onPointerMove={mine ? moveDrag : undefined}
                          onPointerUp={mine ? endDrag : undefined}
                          onPointerCancel={mine ? endDrag : undefined}
                          data-new={mine ? "" : undefined}
                        >
                          <span className={tile.blank ? "wt-letter wt-letter-blank" : "wt-letter"}>{tile.letter}</span>
                          <span className="wt-value">{tile.blank ? 0 : tileValue(WORD_TILES_EN.tiles, tile.letter)}</span>
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setZoom((z) => !z)} className="wt-tool" aria-pressed={zoom}>
          {zoom ? <ZoomOut size={16} aria-hidden="true" /> : <ZoomIn size={16} aria-hidden="true" />}
          {zoom ? t.zoomOut : t.zoomIn}
        </button>
        <button
          type="button"
          onClick={() => setDirection((d) => (d === "across" ? "down" : "across"))}
          className="wt-tool"
          aria-label={`${t.directionLabel}: ${t.directions[direction]}`}
        >
          {direction === "across" ? <ArrowRight size={16} aria-hidden="true" className="rtl:-scale-x-100" /> : <ArrowDown size={16} aria-hidden="true" />}
          {t.directionLabel}: {t.directions[direction]}
        </button>
      </div>

      <div data-wt-rack="" className="space-y-2">
        <p className="text-sm font-medium" id="wt-rack-label">
          {t.rack}
        </p>
        <div
          role="group"
          aria-labelledby="wt-rack-label"
          dir="ltr"
          className="wt-rack"
          data-no-tab-swipe=""
          style={{ "--wt-tile": WT_COLORS.tile, "--wt-tile-edge": WT_COLORS.tileEdge, "--wt-tile-text": WT_COLORS.tileText } as CSSProperties}
        >
          {rack.length === 0 && <span className="text-sm text-foreground-soft">{t.rackEmpty}</span>}
          {order.map((slot) => {
            const tile = rack[slot];
            if (tile === undefined) return null;
            const used = usedSlots.has(slot);
            const picked = swapMode ? swapPicked.has(slot) : selected === slot;
            return (
              <button
                key={slot}
                type="button"
                className="wt-rack-tile"
                data-used={used ? "" : undefined}
                aria-pressed={picked}
                aria-label={picked && !swapMode ? format(t.rackSelected, { tile: rackTileName(tile) }) : format(t.rackTile, { tile: rackTileName(tile) })}
                disabled={used || !interactive}
                onPointerDown={(e) => startDrag(e, slot, null)}
                onPointerMove={moveDrag}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onClick={() => {
                  if (suppressClick.current) {
                    suppressClick.current = false;
                    return;
                  }
                  if (swapMode) {
                    const next = new Set(swapPicked);
                    if (next.has(slot)) next.delete(slot);
                    else next.add(slot);
                    setSwapPicked(next);
                    return;
                  }
                  setSelected(selected === slot ? null : slot);
                  if (selected !== slot) announce(format(t.announce.chosen, { tile: rackTileName(tile) }));
                }}
              >
                <span className="wt-letter">{tile === BLANK ? "" : tile}</span>
                <span className="wt-value">{tile === BLANK ? 0 : tileValue(WORD_TILES_EN.tiles, tile)}</span>
              </button>
            );
          })}
        </div>
      </div>

      <p className="text-sm" aria-live="off" data-wt-preview="">
        {pending.size > 0 && !dictionary ? t.preview.loadingWords : previewText}
      </p>

      {swapMode ? (
        <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
          <p className="text-sm">{bagCount < RACK_SIZE ? format(plural(locale, t.swapNeedsBag, bagCount), {}) : t.swapHint}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="wt-primary"
              disabled={!interactive || swapPicked.size === 0 || bagCount < RACK_SIZE}
              onClick={() => void swapTiles()}
            >
              <Repeat2 size={16} aria-hidden="true" />
              {format(plural(locale, t.swapThese, swapPicked.size), {})}
            </button>
            <button
              type="button"
              className="wt-tool"
              onClick={() => {
                setSwapMode(false);
                setSwapPicked(new Set());
              }}
            >
              {t.swapCancel}
            </button>
          </div>
        </div>
      ) : passConfirm ? (
        <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
          <p className="text-sm">{t.passConfirm}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="wt-primary" disabled={!interactive} onClick={() => void pass()}>
              {t.passYes}
            </button>
            <button type="button" className="wt-tool" onClick={() => setPassConfirm(false)}>
              {words.wordTiles.keepPlaying}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="wt-primary" disabled={!interactive || placements.length === 0} onClick={() => void play()}>
            {t.play}
          </button>
          <button type="button" className="wt-tool" disabled={pending.size === 0} onClick={recall}>
            <RotateCcw size={16} aria-hidden="true" />
            {t.recall}
          </button>
          <button type="button" className="wt-tool" disabled={rack.length < 2} onClick={shuffle}>
            <Shuffle size={16} aria-hidden="true" />
            {t.shuffle}
          </button>
          <button
            type="button"
            className="wt-tool"
            disabled={!interactive}
            onClick={() => {
              recall();
              setSwapMode(true);
            }}
          >
            <Repeat2 size={16} aria-hidden="true" />
            {t.swap}
          </button>
          <button type="button" className="wt-tool" disabled={!interactive} onClick={() => setPassConfirm(true)}>
            <SkipForward size={16} aria-hidden="true" className="rtl:-scale-x-100" />
            {t.pass}
          </button>
        </div>
      )}

      {blankFor && (
        <div
          role="dialog"
          aria-modal="false"
          aria-label={t.blankTitle}
          className="wt-blank-chooser space-y-2 rounded-2xl border border-line bg-surface p-3"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              chooseBlank(null);
            }
          }}
        >
          <p className="text-sm font-medium">{t.blankTitle}</p>
          <div className="grid grid-cols-7 gap-1" dir="ltr">
            {[...ALPHABET].map((letter, k) => (
              <button
                key={letter}
                ref={k === 0 ? blankFirst : undefined}
                type="button"
                className="wt-blank-key"
                onClick={() => chooseBlank(letter)}
              >
                {letter}
              </button>
            ))}
          </div>
          <button type="button" className="wt-tool" onClick={() => chooseBlank(null)}>
            {t.blankCancel}
          </button>
        </div>
      )}

      {drag?.active && (
        <span aria-hidden="true" className="wt-drag-ghost" style={{ left: drag.x, top: drag.y, background: WT_COLORS.tile, color: WT_COLORS.tileText }}>
          {(() => {
            const fromPending = drag.fromCell !== null ? pending.get(drag.fromCell) : null;
            const letter = fromPending ? fromPending.letter : rack[drag.slot];
            return letter === BLANK ? "" : letter;
          })()}
        </span>
      )}
    </div>
  );
}
