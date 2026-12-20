"use client";

import { useGamesText } from "@/components/games/games-text";
import { BowlingLane, type BowlingPlayback } from "@/components/games/bowling-lane";
import { BowlingScoresheet } from "@/components/games/bowling-scoresheet";
import { ballColorOf, countsShown, frameNow, pinsTotal, quickCells, sheetNames, throwNow } from "@/components/games/bowling-match-view";
import { format } from "@/lib/i18n/locales";
import { BOWLING_QUICK_THROWS } from "@/lib/games/bowling/format";
import type { Roll } from "@/lib/games/bowling/roll";
import type { MatchView } from "@/lib/games/matches";

// The game board of one Bowling match with someone (bowling-matches.tsx renders it exactly once, in every state and
// format: invited, waiting, your turn, the other player's throws playing back, finished; Quick, the full ten frames and
// every game of a best of three). It is laid out like the solo and one-device screens: the compact scoreboard with each
// player as a bowler (the full game's ten-frame BowlingScoresheet, or a Quick game's three-throw QuickSheet), the turn
// line, then THE shared BowlingLane (bowling-lane.tsx, the same component solo and one-device play render): one lane
// with its pin-deck inset, one Sound button, one aiming hint, one Stand / Aim / Power / Curve slider each and one Roll
// button, with the same limits, labels and behaviour. Nothing here draws a lane or a control of its own.

type QuickSheetProps = { names: [string, string]; counts: [number[], number[]]; turn: number | null };

/**
 * A Quick game's sheet: one row per player (player 1 = the first mover first), the pins of each of their three throws
 * and their total so far. A real table like the scoresheet, in the same compact look (caption, row and column headers,
 * "not bowled yet" spelled out), the player whose turn it is named in words. Read left to right in every language.
 */
function QuickSheet({ names, counts, turn }: QuickSheetProps) {
  const { t: words } = useGamesText();
  const t = words.bowling;
  return (
    <div className="overflow-x-auto rounded-xl border border-line" data-no-tab-swipe="">
      <table dir="ltr" className="w-full border-collapse text-center text-xs">
        <caption className="sr-only">{t.together.quickCaption}</caption>
        <thead>
          <tr>
            <th scope="col" className="px-2 py-1 text-start">
              {t.sheet.player}
            </th>
            {quickCells([]).map((_, i) => (
              <th scope="col" key={i} className="border-s border-line px-1 py-1 font-medium">
                {format(t.together.throwHeader, { n: i + 1 })}
              </th>
            ))}
            <th scope="col" className="border-s border-line px-2 py-1">
              {t.sheet.total}
            </th>
          </tr>
        </thead>
        <tbody>
          {names.map((name, p) => (
            <tr key={p} className={`border-t border-line ${turn === p ? "bg-accent/10" : ""}`}>
              <th scope="row" className="px-2 py-1 text-start font-semibold">
                <span dir="auto">{name}</span>
                {turn === p && <span className="ms-1 font-normal">({t.sheet.up})</span>}
              </th>
              {quickCells(counts[p]).map((pins, i) => (
                <td key={i} className="border-s border-line px-1 py-1 font-mono">
                  {pins === null ? <span className="sr-only">{t.sheet.notYet}</span> : pins}
                </td>
              ))}
              <td className="border-s border-line px-2 py-1 text-sm font-bold">{pinsTotal(counts[p])}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export type BowlingMatchBoardProps = {
  /** The live copy of the game (its throws, whose turn, its format). */
  view: MatchView;
  /** The other player's display name. */
  name: string;
  /** The game is being played (in the live copy and in the copy whose playback has finished). */
  active: boolean;
  /** Whether the controls show: your turn, nothing sending, nothing playing back. */
  canRoll: boolean;
  /** Throws handed to the lane and not played back yet (the scoreboard waits for each). */
  queued: number;
  /** A throw is on its way to the server. */
  sending: boolean;
  playback: BowlingPlayback | null;
  onPlaybackDone: (key: number) => void;
  onRoll: (roll: Roll) => void;
};

export function BowlingMatchBoard({ view, name, active, canRoll, queued, sending, playback, onPlaybackDone, onRoll }: BowlingMatchBoardProps) {
  const { t: words } = useGamesText();
  const t = words.bowling;
  const bt = t.together;
  const tt = words.four.together;
  const bw = view.bowling;
  if (!bw) return null;
  const quick = view.bowlingFormat === "quick";
  const names = sheetNames(view.you, t.you, name);
  const counts = countsShown(bw.throws, bw.throws.length - queued);
  const sheetTurn = active && queued === 0 && bw.turn !== null ? bw.turn - 1 : null;
  const frame = queued === 0 && !quick ? frameNow(bw) : null;
  const throwNumber = queued === 0 && quick ? throwNow(bw) : null;
  const position =
    frame !== null
      ? `${format(bt.frame, { n: frame })} · `
      : throwNumber !== null
        ? `${format(bt.throwOf, { n: throwNumber, total: BOWLING_QUICK_THROWS })} · `
        : "";

  return (
    <>
      {quick ? <QuickSheet names={names} counts={counts} turn={sheetTurn} /> : <BowlingScoresheet names={names} counts={counts} turn={sheetTurn} />}
      {active && (
        <p className="text-sm font-medium" aria-hidden="true">
          {sending || queued > 0 ? bt.rolling : `${position}${view.turn === "you" ? t.turn.you : format(tt.theirTurn, { name })}`}
        </p>
      )}
      <BowlingLane
        key={view.id}
        standing={bw.standing}
        ballColor={ballColorOf(bw.turn ?? view.you)}
        who={view.turn === "you" ? t.turn.you : format(tt.theirTurn, { name })}
        canRoll={canRoll}
        turnKey={view.id}
        playback={playback}
        onPlaybackDone={onPlaybackDone}
        onRoll={onRoll}
      />
    </>
  );
}
