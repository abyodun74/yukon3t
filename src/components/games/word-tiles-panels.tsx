"use client";

import { useGamesText } from "@/components/games/games-text";
import { format, plural } from "@/lib/i18n/locales";
import type { WordTilesPublicTurn } from "@/lib/games/word-tiles/match";
import type { TurnRecord } from "@/lib/games/word-tiles/rules";

// Pieces both Word Tiles screens use (Games hub Phase 6): this game's two totals and the bag, the list of turns, the
// live-region sentence for a turn, and the premium legend (text first, colour second). Points here belong to the one
// game on screen only; nothing is added up across games.

export type TurnView = WordTilesPublicTurn;

/** A solo game's turn log as the shared shape (player 0 = you, 1 = the computer). */
export function soloTurns(log: readonly TurnRecord[]): TurnView[] {
  return log.map((t) => {
    const by = t.player === 0 ? ("you" as const) : ("them" as const);
    if (t.kind === "place") return { by, kind: "place", tiles: t.tiles, words: t.words.map((w) => w.word), points: t.score, fullRack: t.fullRack };
    if (t.kind === "exchange") return { by, kind: "exchange", count: t.count };
    return { by, kind: "pass" };
  });
}

type Words = ReturnType<typeof useGamesText>["t"]["wordTiles"];

/** The live-region sentence for one turn ("them" = the computer, or `name` in a match). */
export function describeTurn(turn: TurnView, t: Words, locale: Parameters<typeof plural>[0], name: string | null): string {
  if (turn.kind === "place") {
    const key = turn.by === "you" ? "you" : name ? "them" : "computer";
    return format(plural(locale, t.announce[key], turn.points), { words: turn.words.join(", "), name: name ?? "" });
  }
  if (turn.kind === "exchange") {
    const key = turn.by === "you" ? "youSwap" : name ? "themSwap" : "computerSwap";
    return format(plural(locale, t.announce[key], turn.count), { name: name ?? "" });
  }
  return turn.by === "you" ? t.announce.youPass : name ? format(t.announce.themPass, { name }) : t.announce.computerPass;
}

export function WordTilesTotals({
  you,
  them,
  otherName,
  bagCount,
  theirTiles,
}: {
  you: number;
  them: number;
  otherName: string;
  bagCount: number;
  theirTiles: number;
}) {
  const { t: words, locale } = useGamesText();
  const t = words.wordTiles;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-sm">
      <span aria-label={t.totalsLabel}>
        <span dir="auto">{format(t.totals, { you, other: otherName, them })}</span>
      </span>
      <span className="text-foreground-soft">
        {format(plural(locale, t.bagCount, bagCount), {})} · <span dir="auto">{format(plural(locale, t.theirTiles, theirTiles), { name: otherName })}</span>
      </span>
    </div>
  );
}

export function WordTilesTurnList({ turns, otherName }: { turns: readonly TurnView[]; otherName: string }) {
  const { t: words, locale } = useGamesText();
  const t = words.wordTiles;
  const recent = turns.map((turn, i) => ({ turn, i })).reverse().slice(0, 12);
  return (
    <section className="space-y-1.5">
      <h2 className="text-sm font-semibold">{t.turnsTitle}</h2>
      {recent.length === 0 ? (
        <p className="text-sm text-foreground-soft">{t.turnsNone}</p>
      ) : (
        <ol className="space-y-1 text-sm">
          {recent.map(({ turn, i }) => {
            const who = turn.by === "you" ? t.you : otherName;
            const text =
              turn.kind === "place"
                ? format(plural(locale, t.turn.place, turn.points), { who, words: turn.words.join(", ") })
                : turn.kind === "exchange"
                  ? format(plural(locale, t.turn.exchange, turn.count), { who })
                  : format(t.turn.pass, { who });
            return (
              <li key={i} dir="auto" className="rounded-lg bg-surface px-2 py-1">
                {text}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** The squares of the last placement among `turns` (marked on the board). */
export function lastPlacementSquares(turns: readonly TurnView[], size: number): Set<number> {
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i];
    if (turn.kind === "place") return new Set(turn.tiles.map((p) => p.row * size + p.col));
  }
  return new Set();
}

export function WordTilesLegend() {
  const { t: words } = useGamesText();
  const t = words.wordTiles;
  const items: [string, string][] = [
    [t.squareShort.doubleLetter, t.squares.doubleLetter],
    [t.squareShort.tripleLetter, t.squares.tripleLetter],
    [t.squareShort.doubleWord, t.squares.doubleWord],
    [t.squareShort.tripleWord, t.squares.tripleWord],
    ["★", t.squares.start],
  ];
  return (
    <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-foreground-soft">
      {items.map(([short, long]) => (
        <span key={short}>
          <b>{short}</b> {long}
        </span>
      ))}
    </p>
  );
}
