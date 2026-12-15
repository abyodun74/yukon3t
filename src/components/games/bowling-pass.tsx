"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { FastForward, RotateCcw } from "lucide-react";
import { useGamesText } from "@/components/games/games-text";
import { BowlingLane } from "@/components/games/bowling-lane";
import { BowlingScoresheet } from "@/components/games/bowling-scoresheet";
import { useBowlingPlayback } from "@/components/games/bowling-playback";
import { countsAfter, describeThrow } from "@/components/games/bowling-text";
import { format } from "@/lib/i18n/locales";
import { FULL_RACK } from "@/lib/games/bowling/physics";
import { MAX_PLAYERS, isOver, leaders, newBowlingGame, playThrow, totals, type BowlingGame } from "@/lib/games/bowling/game";
import { BALL_COLORS } from "@/lib/games/bowling/palette";
import type { Roll } from "@/lib/games/bowling/roll";

// Two to four players on ONE device, taking turns (Games hub Phase 10): client-only. Nothing is sent to a server,
// nothing is saved, no ticket, and it never opens a level. Players are "Player 1" to "Player 4" (no names are typed or
// kept). Frame by frame, each player bowls their whole frame; between players a hand-over screen asks the next one to
// take the phone. The scoresheet shows every player's frames and running totals for THIS game; at the end it says who
// took this game (owner decision: the result of the one game only, nothing added up across games, nothing kept).

function freshSeed(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0];
}

function reducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export function BowlingPass() {
  const { t: words } = useGamesText();
  const t = words.bowling;
  const p = t.pass;
  const [count, setCount] = useState(2);
  const [game, setGame] = useState<BowlingGame | null>(null);
  /** The player who took the phone (the hand-over screen shows until the player whose turn it is has). */
  const [ready, setReady] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const flip = useRef(false);

  const announce = useCallback((text: string) => {
    flip.current = !flip.current;
    setAnnouncement(flip.current ? text : `${text} `);
  }, []);
  const { playback, pending, enqueue, onPlaybackDone, skip, clear } = useBowlingPlayback(announce);

  const names = useMemo(() => Array.from({ length: game?.players ?? count }, (_, i) => format(p.player, { n: i + 1 })), [game?.players, count, p.player]);

  const start = () => {
    clear();
    const g = newBowlingGame(count, freshSeed());
    setGame(g);
    setReady(0);
    announce(format(t.toBowl, { name: names[0] ?? format(p.player, { n: 1 }) }));
  };

  const roll = (aimed: Roll) => {
    if (!game || game.turn === null || ready !== game.turn || pending > 0) return;
    const step = playThrow(game, aimed);
    if (!step) return;
    setGame(step.game);
    let text = describeThrow(t, names[step.thrown.player], step.thrown, step.thrown.before === FULL_RACK);
    if (isOver(step.game)) {
      const top = leaders(step.game);
      text = `${text} ${top.length === 1 ? format(p.takes, { name: names[top[0]], n: totals(step.game)[top[0]] }) : format(p.shared, { names: top.map((i) => names[i]).join(", "), n: totals(step.game)[top[0]] })}`;
    } else if (step.game.turn !== step.thrown.player && step.game.turn !== null) {
      text = `${text} ${format(p.handTo, { name: names[step.game.turn] })}`;
    }
    enqueue([{ thrown: step.thrown, ballColor: BALL_COLORS[step.thrown.player], text }], reducedMotion());
  };

  if (!game) {
    return (
      <div className="space-y-4">
        <p className="text-sm">{p.intro}</p>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{p.howMany}</legend>
          <div className="flex flex-wrap gap-2">
            {Array.from({ length: MAX_PLAYERS - 1 }, (_, i) => i + 2).map((n) => (
              <label key={n} className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-4 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${count === n ? "border-accent bg-accent text-accent-ink" : "border-line"}`}>
                <input type="radio" name="bowling-players" value={n} checked={count === n} onChange={() => setCount(n)} className="sr-only" />
                {format(p.playersCount, { n })}
              </label>
            ))}
          </div>
        </fieldset>
        <button type="button" onClick={start} className="inline-flex min-h-11 items-center justify-center rounded-full bg-accent px-6 text-sm font-semibold text-accent-ink">
          {p.start}
        </button>
        <p role="status" aria-live="polite" className="sr-only">
          {announcement}
        </p>
      </div>
    );
  }

  const over = isOver(game);
  const handOver = !over && pending === 0 && game.turn !== null && ready !== game.turn;
  const top = over ? leaders(game) : [];
  const all = totals(game);

  return (
    <div className="space-y-5">
      <p className="text-sm">{p.intro}</p>
      <BowlingScoresheet names={names} counts={countsAfter(game, game.throws.length - pending)} turn={over || pending > 0 ? null : game.turn} />

      {handOver ? (
        <div className="space-y-3 rounded-2xl border border-line bg-surface p-4 text-center">
          <p className="text-lg font-bold">{format(p.handTo, { name: names[game.turn!] })}</p>
          <p className="text-sm">{p.handToHint}</p>
          <button
            type="button"
            autoFocus
            onClick={() => {
              setReady(game.turn);
              announce(format(t.toBowl, { name: names[game.turn!] }));
            }}
            className="inline-flex min-h-11 items-center justify-center rounded-full bg-accent px-6 text-sm font-semibold text-accent-ink"
          >
            {format(p.ready, { name: names[game.turn!] })}
          </button>
        </div>
      ) : (
        <>
          {!over && pending === 0 && game.turn !== null && <p className="text-sm font-medium">{format(t.toBowl, { name: names[game.turn] })}</p>}
          <BowlingLane
            standing={game.standing}
            ballColor={BALL_COLORS[game.turn ?? 0]}
            who={format(t.toBowl, { name: names[game.turn ?? 0] })}
            canRoll={!over && pending === 0 && game.turn !== null && ready === game.turn}
            turnKey={`${game.seed}:${game.turn}`}
            playback={playback}
            onPlaybackDone={onPlaybackDone}
            onRoll={roll}
          />
        </>
      )}

      {pending > 0 && (
        <button type="button" onClick={skip} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-medium hover:border-accent hover:text-accent">
          <FastForward size={16} aria-hidden="true" />
          {t.skip}
        </button>
      )}

      {over && pending === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-line bg-surface p-4 text-center">
          <p className="text-lg font-bold">{p.overTitle}</p>
          <p className="max-w-[24rem] text-sm">
            {top.length === 1 ? format(p.takes, { name: names[top[0]], n: all[top[0]] }) : format(p.shared, { names: top.map((i) => names[i]).join(", "), n: all[top[0]] })}
          </p>
          <p className="max-w-[24rem] text-xs text-foreground-soft">{p.nothingKept}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <button type="button" onClick={start} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink">
              <RotateCcw size={16} aria-hidden="true" />
              {p.again}
            </button>
            <button
              type="button"
              onClick={() => {
                clear();
                setGame(null);
              }}
              className="inline-flex min-h-11 items-center rounded-full border border-line px-4 text-sm font-medium"
            >
              {p.change}
            </button>
          </div>
        </div>
      )}

      {!over && (
        <button
          type="button"
          onClick={() => {
            clear();
            setGame(null);
          }}
          className="inline-flex min-h-11 items-center rounded-full border border-line px-4 text-sm font-medium hover:border-accent hover:text-accent"
        >
          {p.quit}
        </button>
      )}

      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
