"use client";

import { useGamesText } from "@/components/games/games-text";
import { ChessPieceIcon, pieceKindOf } from "@/components/games/chess-pieces";
import { movePairs } from "@/components/games/chess-board";
import { format } from "@/lib/i18n/locales";
import { squareName, type Color } from "@/lib/games/chess/engine";
import { CHESS_SQUARES } from "@/lib/games/chess/palette";
import type { ChessGame, PlayedMove } from "@/lib/games/chess/rules";
import type { gamesEn } from "@/lib/i18n/en/games";

// What sits beside the chess board in both modes: the pieces each side has taken (icons, with their names for screen
// readers) and the list of moves so far in standard algebraic notation (1. e4 e5 2. Nf3 ...), plus the plain-language
// sentence the live region reads for a move ("You moved your knight from g1 to f3. Check.").

const SIDES: Record<Color, "white" | "black"> = { 0: "white", 1: "black" };

export function ChessCaptured({ game }: { game: ChessGame }) {
  const { t: words } = useGamesText();
  const t = words.chess;
  const rows: { color: Color; taken: number[] }[] = [
    { color: 0, taken: game.captured.white },
    { color: 1, taken: game.captured.black },
  ];
  return (
    <section className="space-y-1.5" aria-label={t.capturedTitle}>
      <h3 className="text-sm font-semibold">{t.capturedTitle}</h3>
      {rows.map(({ color, taken }) => {
        // What a side took are the OTHER side's pieces.
        const victim = SIDES[color === 0 ? 1 : 0];
        const names = taken.map((type) => t.pieceNames[pieceKindOf(type)]).join(", ") || t.capturedNone;
        return (
          <p key={color} className="flex flex-wrap items-center gap-1 text-sm">
            <span className="sr-only">{format(t.capturedBy, { side: t.sides[SIDES[color]], pieces: names })}</span>
            <span aria-hidden="true" className="me-1">
              {format(t.capturedBy, { side: t.sides[SIDES[color]], pieces: "" }).trim()}
            </span>
            <span
              aria-hidden="true"
              className="inline-flex flex-wrap items-center gap-0.5 rounded-lg px-1 py-0.5"
              style={{ background: CHESS_SQUARES.dark }}
            >
              {taken.length === 0 ? (
                <span className="px-1 text-xs text-white">{t.capturedNone}</span>
              ) : (
                taken.map((type, i) => <ChessPieceIcon key={i} kind={pieceKindOf(type)} side={victim} className="h-5 w-5" />)
              )}
            </span>
          </p>
        );
      })}
    </section>
  );
}

export function ChessMoveList({ game }: { game: ChessGame }) {
  const { t: words } = useGamesText();
  const t = words.chess;
  const pairs = movePairs(game.moves);
  return (
    <section className="space-y-1.5" aria-label={t.movesTitle}>
      <h3 className="text-sm font-semibold">{t.movesTitle}</h3>
      {pairs.length === 0 ? (
        <p className="text-sm text-foreground-soft">{t.movesNone}</p>
      ) : (
        <ol dir="ltr" className="max-h-40 overflow-y-auto rounded-xl border border-line bg-surface p-2 font-mono text-sm">
          {pairs.map((pair) => (
            <li key={pair.n} className="grid grid-cols-[2.5rem_1fr_1fr] gap-1" aria-label={format(t.moveNumber, { n: pair.n })}>
              <span className="text-foreground-soft">{pair.n}.</span>
              <span>{pair.white}</span>
              <span>{pair.black ?? ""}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

type ChessWords = typeof gamesEn.chess;

/** The live-region sentence for one move: who moved what where, what it took, a promotion, check. */
export function describeMove(played: PlayedMove, actor: "you" | "computer" | "them", t: ChessWords, name = ""): string {
  const words = t.announce[actor];
  const parts: string[] = [];
  if (played.castle === "king") parts.push(format(words.castleKing, { name }));
  else if (played.castle === "queen") parts.push(format(words.castleQueen, { name }));
  else {
    parts.push(
      format(words.move, {
        name,
        piece: t.pieceNames[pieceKindOf(played.piece)],
        from: squareName(played.from),
        to: squareName(played.to),
      }),
    );
  }
  if (played.captured) parts.push(format(t.announce.takes, { piece: t.pieceNames[pieceKindOf(played.captured)] }));
  if (played.promotion) parts.push(format(t.announce.promoted, { piece: t.pieceNames[pieceKindOf(played.promotion)] }));
  if (played.san.endsWith("+") || played.san.endsWith("#")) parts.push(t.announce.check);
  return parts.join(" ");
}
