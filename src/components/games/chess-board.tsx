"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from "react";
import { useGamesText } from "@/components/games/games-text";
import { ChessPieceIcon, PIECE_KINDS, pieceKindOf, type PieceKind } from "@/components/games/chess-pieces";
import { format, plural } from "@/lib/i18n/locales";
import { CHESS_COLORS, CHESS_MOVE_MS, CHESS_SQUARES } from "@/lib/games/chess/palette";
import { squareName, squareOf, KING, type Color } from "@/lib/games/chess/engine";
import { legalMovesByFrom, matchTypedMove, pieceAt, type ChessGame, type PlayedMove } from "@/lib/games/chess/rules";

// The chess board (Games hub Phase 4), shared by solo play against the computer and the shared matches. It draws the
// position of a replayed game and reports the move the player chose (UCI); the parent decides whether a move is
// allowed and what happens next. A real DOM board, tilted a little in 3D like the other Games hub boards (globals.css
// `.chess-*`; flat under reduced motion).
// Playing: tap (or click) one of your pieces, then one of its marked squares (a dot = an empty square it can move to,
// a ring = a piece it can take); tap it again (or Escape) to put it back. A pawn reaching the far side opens a small
// dialog to choose queen, rook, bishop or knight (Escape cancels). On a keyboard: `role="grid"` of 8 rows of labelled
// gridcells with ONE roving tab stop; arrow keys move around the board as it is shown (up = towards the top of the
// screen, whichever side is at the bottom), Home/End jump along the row, Enter/Space pick up and put down. Below the
// board a small form takes a typed move (UCI such as e2e4 / e7e8q, or SAN such as Nf3 / O-O). Every square's label
// says its name and piece, and whether it is picked up, a possible move or capture, part of the last move or the king
// in check: marks are two-tone (palette.ts) and never colour alone. The board is `dir="ltr"` in every language (a-h
// always run left to right from White's side) and carries `data-no-tab-swipe`; it uses touch-action manipulation, so
// the page still scrolls. Squares are 1/8 of the board: at most 3.75rem (60px) wide, and about 34-36px on a 320px
// screen, where 8 columns can't reach 44px (an honest limit, documented in CLAUDE.md; the typed-move form is the
// alternative there). The moved piece slides in a short tween (CHESS_MOVE_MS); under reduced motion it simply appears.

export type ChessBoardProps = {
  game: ChessGame;
  /** The side shown at the bottom. */
  orientation: Color;
  /** The side the player moves. */
  playerColor: Color;
  /** Whether the player may move now. */
  canMove: boolean;
  onMove: (uci: string) => void;
  /** The parent's polite live region (picking a piece up, putting it back, a refused typed move). */
  announce: (text: string) => void;
};

type Promotion = { from: number; to: number; options: { uci: string; kind: PieceKind }[] };

const SIDE_NAME: Record<Color, "white" | "black"> = { 0: "white", 1: "black" };

export function ChessBoard({ game, orientation, playerColor, canMove, onMove, announce }: ChessBoardProps) {
  const { t: words, locale } = useGamesText();
  const t = words.chess;
  const pos = game.position;
  const plies = game.moves.length;
  const legal = useMemo(
    () => (canMove ? legalMovesByFrom(pos) : new Map<number, { to: number; uci: string; promotion: number }[]>()),
    [pos, canMove],
  );
  const [selected, setSelected] = useState<number | null>(null);
  const [focus, setFocus] = useState<number>(orientation === 0 ? squareOf(4, 1) : squareOf(4, 6));
  const [promotion, setPromotion] = useState<Promotion | null>(null);
  const [typed, setTyped] = useState("");
  const [typedError, setTypedError] = useState<string | null>(null);
  // Moves present when the board was drawn don't slide; only those made since do. A shorter game (a new one, a
  // takeback) resets it (state adjusted during render, React's pattern for a prop change).
  const [animateFrom, setAnimateFrom] = useState(plies);
  if (plies < animateFrom) setAnimateFrom(plies);
  // A new position clears a pick that no longer applies.
  const [shownPlies, setShownPlies] = useState(plies);
  if (shownPlies !== plies) {
    setShownPlies(plies);
    setSelected(null);
    setPromotion(null);
  }
  const cells = useRef(new Map<number, HTMLDivElement | null>());
  const promotionFirst = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (promotion) promotionFirst.current?.focus();
  }, [promotion]);

  const last: PlayedMove | undefined = game.moves[plies - 1];
  const checkSquare = game.status.check ? pos.kings[pos.turn] : -1;
  const targets = useMemo(() => {
    const out = new Map<number, string[]>();
    if (selected === null) return out;
    for (const m of legal.get(selected) ?? []) out.set(m.to, [...(out.get(m.to) ?? []), m.uci]);
    return out;
  }, [legal, selected]);

  // Rows top to bottom and files left to right, as shown from `orientation`'s side.
  const ranks = orientation === 0 ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
  const files = orientation === 0 ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];

  const pieceName = (sq: number) => {
    const p = pieceAt(pos, sq);
    return p ? t.pieces[SIDE_NAME[p.color]][pieceKindOf(p.type)] : null;
  };

  const squareLabel = (sq: number) => {
    const name = squareName(sq);
    const piece = pieceName(sq);
    let label = piece ? format(t.square, { square: name, piece }) : format(t.squareEmpty, { square: name });
    if (sq === selected) label = format(t.squareSelected, { label });
    else if (targets.has(sq)) label = format(piece ? t.squareCapture : t.squareTarget, { label });
    if (last && (sq === last.from || sq === last.to)) label = format(t.squareLastMove, { label });
    if (sq === checkSquare) label = format(t.squareCheck, { label });
    return label;
  };

  const focusSquare = (sq: number) => {
    setFocus(sq);
    cells.current.get(sq)?.focus();
  };

  const pick = (sq: number) => {
    const moves = legal.get(sq) ?? [];
    const piece = pieceName(sq) ?? "";
    if (moves.length === 0) {
      announce(format(t.announce.noMoves, { piece: t.pieceNames[pieceKindOf(pieceAt(pos, sq)?.type ?? 1)], square: squareName(sq) }));
      return;
    }
    setSelected(sq);
    const count = new Set(moves.map((m) => m.to)).size;
    announce(format(plural(locale, t.announce.picked, count), { piece, square: squareName(sq) }));
  };

  const finish = (from: number, to: number) => {
    const ucis = (legal.get(from) ?? []).filter((m) => m.to === to);
    if (ucis.length === 0) return false;
    if (ucis.length > 1) {
      // Promotion: four moves to the same square.
      const options = ucis
        .map((m) => ({ uci: m.uci, kind: pieceKindOf(m.promotion) }))
        .sort((a, b) => PIECE_KINDS.indexOf(b.kind) - PIECE_KINDS.indexOf(a.kind));
      setPromotion({ from, to, options });
      return true;
    }
    setSelected(null);
    onMove(ucis[0].uci);
    return true;
  };

  const activate = (sq: number) => {
    if (!canMove || promotion) return;
    const p = pieceAt(pos, sq);
    if (selected !== null) {
      if (sq === selected) {
        setSelected(null);
        announce(t.announce.letGo);
        return;
      }
      if (targets.has(sq)) {
        finish(selected, sq);
        return;
      }
    }
    if (p && p.color === playerColor) pick(sq);
    else if (selected !== null) announce(t.announce.illegal);
  };

  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey || promotion) return;
    const row = ranks.indexOf(focus >> 4);
    const col = files.indexOf(focus & 7);
    const at = (r: number, c: number) => squareOf(files[Math.max(0, Math.min(7, c))], ranks[Math.max(0, Math.min(7, r))]);
    if (e.key === "ArrowUp") focusSquare(at(row - 1, col));
    else if (e.key === "ArrowDown") focusSquare(at(row + 1, col));
    else if (e.key === "ArrowLeft") focusSquare(at(row, col - 1));
    else if (e.key === "ArrowRight") focusSquare(at(row, col + 1));
    else if (e.key === "Home") focusSquare(at(row, 0));
    else if (e.key === "End") focusSquare(at(row, 7));
    else if (e.key === "Enter" || e.key === " ") activate(focus);
    else if (e.key === "Escape" && selected !== null) {
      setSelected(null);
      announce(t.announce.letGo);
    } else return;
    e.preventDefault();
  };

  const choosePromotion = (uci: string | null) => {
    const from = promotion?.from;
    setPromotion(null);
    setSelected(null);
    if (uci) onMove(uci);
    else if (from !== undefined) {
      announce(t.announce.letGo);
      focusSquare(from);
    }
  };

  const submitTyped = (e: FormEvent) => {
    e.preventDefault();
    const text = typed.trim();
    if (!text || !canMove) return;
    const uci = matchTypedMove(pos, text);
    if (!uci) {
      setTypedError(t.typeMoveInvalid);
      announce(t.typeMoveInvalid);
      return;
    }
    setTypedError(null);
    setTyped("");
    onMove(uci);
  };

  const style = {
    "--chess-light": CHESS_SQUARES.light,
    "--chess-dark": CHESS_SQUARES.dark,
    "--chess-last-light": CHESS_SQUARES.lastLight,
    "--chess-last-dark": CHESS_SQUARES.lastDark,
    "--chess-frame": CHESS_COLORS.frame,
    "--chess-label-light": CHESS_COLORS.labelOnLight,
    "--chess-label-dark": CHESS_COLORS.labelOnDark,
    "--chess-ink": CHESS_COLORS.ink,
    "--chess-glow": CHESS_COLORS.glow,
    "--chess-halo": CHESS_COLORS.halo,
    "--chess-check": CHESS_COLORS.check,
    "--chess-move-ms": `${CHESS_MOVE_MS}ms`,
  } as CSSProperties;

  return (
    <div className="space-y-3">
      <div className="chess-stage relative mx-auto w-full max-w-[30rem]" dir="ltr" data-no-tab-swipe="" style={style}>
        <div role="grid" aria-label={t.board} aria-readonly={!canMove} onKeyDown={onGridKey} className="chess-board rounded-[1rem] p-1.5">
          {ranks.map((rank, r) => (
            <div role="row" key={rank} className="grid grid-cols-8">
              {files.map((file, c) => {
                const sq = squareOf(file, rank);
                const dark = (file + rank) % 2 === 0;
                const p = pieceAt(pos, sq);
                const inLast = !!last && (sq === last.from || sq === last.to);
                const moved = !!last && sq === last.to && plies > animateFrom;
                const target = targets.has(sq);
                const fromSq = last?.from ?? sq;
                const dx = moved ? files.indexOf(fromSq & 7) - c : 0;
                const dy = moved ? ranks.indexOf(fromSq >> 4) - r : 0;
                return (
                  <div
                    role="gridcell"
                    key={file}
                    ref={(el) => {
                      cells.current.set(sq, el);
                    }}
                    tabIndex={sq === focus ? 0 : -1}
                    aria-label={squareLabel(sq)}
                    aria-selected={sq === selected}
                    onFocus={() => setFocus(sq)}
                    onClick={() => {
                      setFocus(sq);
                      activate(sq);
                    }}
                    className="chess-square"
                    data-dark={dark ? "" : undefined}
                    data-last={inLast ? "" : undefined}
                    data-selected={sq === selected ? "" : undefined}
                    data-check={sq === checkSquare ? "" : undefined}
                  >
                    {c === 0 && (
                      <span aria-hidden="true" className="chess-coord chess-coord-rank">
                        {rank + 1}
                      </span>
                    )}
                    {r === 7 && (
                      <span aria-hidden="true" className="chess-coord chess-coord-file">
                        {"abcdefgh"[file]}
                      </span>
                    )}
                    {inLast && <span aria-hidden="true" className="chess-last-mark" />}
                    {p && (
                      <span
                        aria-hidden="true"
                        key={moved ? `moved-${plies}` : "still"}
                        className={`chess-piece${moved ? " chess-piece-moved" : ""}`}
                        style={moved ? ({ "--chess-dx": dx, "--chess-dy": dy } as CSSProperties) : undefined}
                      >
                        <ChessPieceIcon kind={pieceKindOf(p.type)} side={SIDE_NAME[p.color]} className="h-full w-full" />
                      </span>
                    )}
                    {target && <span aria-hidden="true" className={p ? "chess-capture-ring" : "chess-move-dot"} />}
                    {sq === checkSquare && p?.type === KING && (
                      <span aria-hidden="true" className="chess-check-mark">
                        !
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {promotion && (
          <div
            role="dialog"
            aria-label={t.promotionTitle}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                choosePromotion(null);
              }
            }}
            className="chess-promotion absolute inset-x-3 top-1/2 -translate-y-1/2 space-y-3 rounded-2xl bg-white p-4 shadow-[0_12px_30px_rgb(15_23_42/0.35)]"
          >
            <p className="text-sm font-semibold" style={{ color: CHESS_COLORS.text }}>
              {t.promotionTitle}
            </p>
            <div className="grid grid-cols-4 gap-2">
              {promotion.options.map((option, i) => (
                <button
                  key={option.uci}
                  ref={i === 0 ? promotionFirst : undefined}
                  type="button"
                  onClick={() => choosePromotion(option.uci)}
                  className="flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl border-2 p-1 text-xs font-medium"
                  style={{ borderColor: CHESS_COLORS.frame, color: CHESS_COLORS.text, background: CHESS_SQUARES.light }}
                >
                  <ChessPieceIcon kind={option.kind} side={SIDE_NAME[playerColor]} className="h-8 w-8" />
                  {t.pieceNames[option.kind]}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => choosePromotion(null)}
              className="inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium"
              style={{ borderColor: CHESS_COLORS.frame, color: CHESS_COLORS.text }}
            >
              {t.promotionCancel}
            </button>
          </div>
        )}
      </div>
      {canMove && (
        <form onSubmit={submitTyped} className="mx-auto flex w-full max-w-[30rem] flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 space-y-1">
            <span className="block text-xs font-medium">{t.typeMoveLabel}</span>
            <input
              value={typed}
              onChange={(e) => {
                setTyped(e.target.value);
                setTypedError(null);
              }}
              placeholder={t.typeMovePlaceholder}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={12}
              dir="ltr"
              aria-invalid={typedError ? true : undefined}
              className="min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-base outline-none focus:border-accent"
            />
          </label>
          <button
            type="submit"
            className="inline-flex min-h-11 items-center rounded-full border border-line px-4 text-sm font-medium hover:border-accent hover:text-accent"
          >
            {t.typeMoveButton}
          </button>
          {typedError && <p className="w-full text-sm text-danger">{typedError}</p>}
        </form>
      )}
    </div>
  );
}

/** "e4", "Nf3": the SAN list of a game as numbered pairs for the move list. */
export function movePairs(moves: readonly PlayedMove[]): { n: number; white: string; black: string | null }[] {
  const out: { n: number; white: string; black: string | null }[] = [];
  for (let i = 0; i < moves.length; i += 2) out.push({ n: i / 2 + 1, white: moves[i].san, black: moves[i + 1]?.san ?? null });
  return out;
}
