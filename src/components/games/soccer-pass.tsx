"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ChevronRight, RotateCcw } from "lucide-react";
import { useGamesText } from "@/components/games/games-text";
import { SoccerPitch, type SoccerCelebration, type SoccerPlayback } from "@/components/games/soccer-pitch";
import { SoccerTally } from "@/components/games/soccer-tally";
import { describeKick } from "@/components/games/soccer-text";
import { kitOf, sidesFor } from "@/components/games/soccer-solo";
import { unlockCelebrationSound } from "@/lib/celebration-sound";
import { format } from "@/lib/i18n/locales";
import { newShootout, nextKicker, playKick, type ShootoutState } from "@/lib/games/soccer/shootout";
import { CLUBS, clubById, type Club } from "@/lib/games/soccer/teams";
import type { Dive, Kick } from "@/lib/games/soccer/resolver";

// Two players on ONE device (pass-and-play, Games hub Phase 7): client-only. Nothing is sent to a server, nothing is
// saved, no ticket, and it never opens a level. Player 1 kicks first and the roles swap every kick. Simultaneous hidden
// choices on one screen are done in sequence: the kicker chooses first (their aim is never shown again), the screen
// asks to hand the device over, and only then does the keeper choose; then the kick is resolved by the same pure
// resolver as the solo game, seeded per shootout from the browser's crypto random source (no server agreement is
// needed here). The kicker after a kick is the keeper who just chose, so each kick needs one hand-over.

type Phase = "setup" | "kick" | "handover" | "dive" | "result" | "over";

function reducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function newSeed(): number {
  try {
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    return a[0];
  } catch {
    return (Date.now() ^ 0x9e3779b9) >>> 0;
  }
}

export function SoccerPass() {
  const { t: words } = useGamesText();
  const t = words.soccer;
  const p = t.pass;
  const [clubIds, setClubIds] = useState<[string, string]>([CLUBS[0].id, CLUBS[1].id]);
  const [phase, setPhase] = useState<Phase>("setup");
  const [state, setState] = useState<ShootoutState>(newShootout);
  const [seed, setSeed] = useState(0);
  const [pendingKick, setPendingKick] = useState<Kick | null>(null);
  const [playback, setPlayback] = useState<SoccerPlayback | null>(null);
  const [celebration, setCelebration] = useState<SoccerCelebration | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const flip = useRef(false);
  const playKey = useRef(0);
  const focusTarget = useRef<HTMLButtonElement | null>(null);
  const ids = [useId(), useId()];

  const clubs: [Club, Club] = [clubById(clubIds[0]) ?? CLUBS[0], clubById(clubIds[1]) ?? CLUBS[1]];
  const playerName = (side: 0 | 1) => format(p.player, { n: String(side + 1) });
  const announce = useCallback((text: string) => {
    flip.current = !flip.current;
    setAnnouncement(flip.current ? text : `${text} `);
  }, []);

  useEffect(() => {
    if (phase === "handover" || phase === "result" || phase === "over") focusTarget.current?.focus();
  }, [phase, playback]);

  const kickNo = state.kicks.length;
  const showingLast = phase === "result" || phase === "over";
  const view = showingLast && kickNo > 0 ? sidesFor(state, kickNo - 1, clubs) : sidesFor(state, kickNo, clubs);
  const kickerSide = nextKicker(state);
  const keeperSide = (1 - kickerSide) as 0 | 1;

  const start = () => {
    if (clubIds[0] === clubIds[1]) return;
    unlockCelebrationSound();
    setSeed(newSeed());
    setState(newShootout());
    setPendingKick(null);
    setCelebration(null);
    setPhase("kick");
    announce(format(p.kickerTurn, { player: playerName(0) }));
  };

  const settle = (next: ShootoutState) => {
    const k = next.kicks.length - 1;
    const record = next.kicks[k];
    const { kickClub, taker } = sidesFor(next, k, clubs);
    let text = describeKick(t, k + 1, kickClub.short, taker, record.result);
    if (next.over) {
      text = `${text} ${next.winner === null ? p.drawBody : format(p.resultTitle, { club: clubs[next.winner].short })}`;
    }
    announce(text);
    const kind = record.result.outcome === "goal" ? "goal" : record.result.outcome === "saved" ? "saved" : "miss";
    setCelebration({ key: next.kicks.length, kind, flash: kickClub.kit.shirt, club: kickClub.short, seed: seed ^ next.kicks.length });
    setPhase(next.over ? "over" : "result");
  };

  const onKick = (kick: Kick) => {
    setPendingKick(kick);
    setPhase("handover");
    announce(format(p.handTo, { player: playerName(keeperSide) }));
  };

  const onDive = (dive: Dive) => {
    if (!pendingKick) return;
    const next = playKick(state, seed, pendingKick, dive);
    if (!next) return;
    setPendingKick(null);
    setState(next);
    const record = next.kicks.at(-1)!;
    if (reducedMotion()) {
      settle(next);
      return;
    }
    playKey.current += 1;
    setPlayback({ key: playKey.current, kick: record.kick, result: record.result });
    setPhase("result");
    announce(t.playing);
  };

  const onPlaybackDone = (key: number) => {
    if (key !== playKey.current) return;
    setPlayback(null);
    settle(state);
  };

  const nextKick = () => {
    unlockCelebrationSound();
    setPhase("kick");
    announce(format(p.kickerTurn, { player: playerName(kickerSide) }));
  };

  if (phase === "setup") {
    return (
      <div className="space-y-4">
        <p className="text-sm">{p.intro}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {([0, 1] as const).map((side) => (
            <label key={side} htmlFor={ids[side]} className="space-y-1 text-sm font-medium">
              <span className="block">{format(p.clubFor, { n: String(side + 1) })}</span>
              <select
                id={ids[side]}
                value={clubIds[side]}
                onChange={(e) => setClubIds((c) => (side === 0 ? [e.target.value, c[1]] : [c[0], e.target.value]))}
                className="min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-base"
              >
                {CLUBS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <p className="text-xs text-foreground-soft">{t.clubsNote}</p>
        {clubIds[0] === clubIds[1] && <p className="text-sm text-danger">{p.sameClub}</p>}
        <button
          type="button"
          onClick={start}
          disabled={clubIds[0] === clubIds[1]}
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink disabled:opacity-50"
        >
          {p.start}
        </button>
        <p role="status" aria-live="polite" className="sr-only">
          {announcement}
        </p>
      </div>
    );
  }

  const prompt =
    phase === "kick"
      ? format(p.kickerTurn, { player: playerName(kickerSide) })
      : phase === "dive"
        ? format(p.keeperTurn, { player: playerName(keeperSide) })
        : null;

  return (
    <div className="space-y-4">
      <SoccerTally
        state={state}
        home={clubs[0]}
        away={clubs[1]}
        homeName={`${playerName(0)} · ${clubs[0].name}`}
        awayName={`${playerName(1)} · ${clubs[1].name}`}
      />
      {prompt && <p className="text-sm font-medium">{prompt}</p>}
      {phase === "handover" ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-line bg-surface p-6 text-center">
          <p className="text-lg font-bold">{format(p.handTo, { player: playerName(keeperSide) })}</p>
          <p className="text-sm">{format(p.handToHint, { player: playerName(keeperSide) })}</p>
          <button
            ref={focusTarget}
            type="button"
            onClick={() => {
              setPhase("dive");
              announce(format(p.keeperTurn, { player: playerName(keeperSide) }));
            }}
            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink"
          >
            {format(p.ready, { player: playerName(keeperSide) })}
          </button>
        </div>
      ) : (
        <SoccerPitch
          kicker={kitOf(view.kickClub, false, view.taker.number)}
          keeper={kitOf(view.keepClub, true, view.keeper.number)}
          kickerLabel={`${view.kickClub.short} ${view.taker.number}`}
          keeperLabel={`${view.keepClub.short} ${view.keeper.number}`}
          role={phase === "kick" ? "kick" : phase === "dive" ? "dive" : null}
          turnKey={`${seed}:${kickNo}:${phase}`}
          playback={playback}
          rest={showingLast ? (state.kicks.at(-1)?.result ?? null) : null}
          onPlaybackDone={onPlaybackDone}
          onKick={onKick}
          onDive={onDive}
          celebration={celebration}
          reducedMotion={reducedMotion()}
        />
      )}
      {phase === "result" && !playback && (
        <button
          ref={focusTarget}
          type="button"
          onClick={nextKick}
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink"
        >
          {t.nextKick}
          <ChevronRight size={16} aria-hidden="true" className="rtl:rotate-180" />
        </button>
      )}
      {phase === "over" && !playback && (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-line bg-surface p-4 text-center">
          <p className="text-lg font-bold">{state.winner === null ? p.drawTitle : format(p.resultTitle, { club: clubs[state.winner].short })}</p>
          <p className="max-w-[24rem] text-sm">
            {state.winner === null
              ? p.drawBody
              : format(p.resultBody, { home: clubs[0].short, homeGoals: String(state.goals[0]), away: clubs[1].short, awayGoals: String(state.goals[1]) })}
          </p>
          <button
            ref={focusTarget}
            type="button"
            onClick={() => setPhase("setup")}
            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink"
          >
            <RotateCcw size={16} aria-hidden="true" />
            {p.again}
          </button>
        </div>
      )}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
