"use client";

import { useGamesText } from "@/components/games/games-text";
import { format } from "@/lib/i18n/locales";
import { FRAMES, scoreSheet } from "@/lib/games/bowling/rules";

// The Bowling scoresheet (Games hub Phase 10; owner decision): one row per player in THIS game, ten frames with the
// standard marks (X a strike, / a spare, - nothing down) and the running total under each frame once it is known, then
// the game's total. Nothing is added up across games. A real table (caption, row and column headers); each mark is
// spelled out for screen readers ("strike", "spare", "none down"), and the player whose turn it is is named in words,
// never by colour alone. Read left to right in every language (dir="ltr"), like a paper sheet.

type Props = {
  names: string[];
  counts: number[][];
  /** Whose turn it is (null at the end). */
  turn: number | null;
};

export function BowlingScoresheet({ names, counts, turn }: Props) {
  const { t: words } = useGamesText();
  const t = words.bowling.sheet;
  const markText = (m: string) => (m === "X" ? t.strike : m === "/" ? t.spare : m === "-" ? t.none : m);

  return (
    <div className="overflow-x-auto rounded-xl border border-line" data-no-tab-swipe="">
      <table dir="ltr" className="bowling-sheet w-full min-w-[40rem] border-collapse text-center text-xs">
        <caption className="sr-only">{t.caption}</caption>
        <thead>
          <tr>
            <th scope="col" className="px-2 py-1 text-start">
              {t.player}
            </th>
            {Array.from({ length: FRAMES }, (_, f) => (
              <th scope="col" key={f} className="border-s border-line px-1 py-1 font-medium">
                <span aria-hidden="true">{f + 1}</span>
                <span className="sr-only">{format(t.frame, { n: f + 1 })}</span>
              </th>
            ))}
            <th scope="col" className="border-s border-line px-2 py-1">
              {t.total}
            </th>
          </tr>
        </thead>
        <tbody>
          {names.map((name, p) => {
            const sheet = scoreSheet(counts[p] ?? []);
            const up = turn === p;
            return (
              <tr key={p} className={`border-t border-line ${up ? "bg-accent/10" : ""}`}>
                <th scope="row" className="px-2 py-1 text-start font-semibold">
                  {name}
                  {up && <span className="ms-1 font-normal">({t.up})</span>}
                </th>
                {Array.from({ length: FRAMES }, (_, f) => {
                  const frame = sheet.frames[f];
                  return (
                    <td key={f} className="border-s border-line px-1 py-1 align-top">
                      <div className="flex min-h-5 justify-end gap-1 font-mono" aria-hidden="true">
                        {frame?.marks.map((m, i) => (
                          <span key={i} className="bowling-mark">
                            {m}
                          </span>
                        ))}
                      </div>
                      <div className="min-h-5 font-semibold" aria-hidden="true">
                        {frame?.total ?? ""}
                      </div>
                      <span className="sr-only">
                        {frame
                          ? `${frame.marks.map(markText).join(", ")}. ${frame.total === null ? t.pending : format(t.runningTotal, { n: frame.total })}`
                          : t.notYet}
                      </span>
                    </td>
                  );
                })}
                <td className="border-s border-line px-2 py-1 text-sm font-bold">{sheet.total}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
