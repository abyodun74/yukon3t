"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Flag, UserPlus } from "lucide-react";
import {
  cancelMatchInvite,
  getGameMatch,
  getGameMatches,
  playMatchMove,
  resignMatch,
  respondToMatchInvite,
} from "@/app/actions/game-matches";
import { useGamesText } from "@/components/games/games-text";
import { CueTable, type CuePlayback } from "@/components/games/cue-table";
import { cueBallName, cueBallsOnTable, cueStatusLine, describeCueShot, type CueActor } from "@/components/games/cue-text";
import { InvitePanel, MatchSection, PlayAgainPanel, SeriesBar, primaryButton, secondaryButton, venueHeader, venueName } from "@/components/games/match-parts";
import { useUiText } from "@/components/ui-text";
import { useRealtimeEvent } from "@/lib/realtime-client";
import { REALTIME_CHANNELS } from "@/lib/realtime-channels";
import { format } from "@/lib/i18n/locales";
import { playCueShot, newCueGame, type CueState } from "@/lib/games/cue/rules";
import { formatShot, parseShotList, type Shot } from "@/lib/games/cue/shot";
import { CUE_MATCH_RACK_SEED, replayCueMatch, type MatchError, type MatchPerson, type MatchView } from "@/lib/games/matches";

// Pool or Snooker with someone (Games hub Phase 5), on the shared-match infrastructure of Four in a Row and Chess
// (actions/game-matches.ts, src/lib/games/matches.ts MATCH_RULES): the list of this person's invites and games of this
// game, the invite flow (match-parts.tsx) and one game's table. The invited person breaks (owner decision). The server
// is the referee: every shot is played through the same physics and rules there, and whose turn it is comes from that
// replay (a legal pot keeps the turn). A shot is played back at once from this device's own run of the same physics
// (identical, deterministic) and then replaced by the server's answer; "stale" (a double tap, another device, the other
// player's shot landing first) reloads the game. The other player's shots arrive through the realtime
// `game-matches:<me>` signal and are played back here; there is no polling, no clock and no takeback. Only how THIS game
// ended is shown: no totals, records or comparisons.

type Mode = { kind: "list" } | { kind: "invite" } | { kind: "match"; id: string };
type Game = "pool" | "snooker";

function stateOf(game: Game, view: MatchView | null): CueState {
  return (view && replayCueMatch(game, view.moves)) || newCueGame(game, CUE_MATCH_RACK_SEED);
}

export function CueMatches({ game, viewerId, openMatchId }: { game: Game; viewerId: string; openMatchId: string | null }) {
  const { t: words, locale, dir } = useGamesText();
  const t = words.cue;
  const g = words[game];
  const tt = words.four.together;
  const { t: ui } = useUiText();
  const [mode, setMode] = useState<Mode>(openMatchId ? { kind: "match", id: openMatchId } : { kind: "list" });
  const [matches, setMatches] = useState<MatchView[] | null>(null);
  const [match, setMatch] = useState<MatchView | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmResign, setConfirmResign] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [playback, setPlayback] = useState<CuePlayback | null>(null);
  const flip = useRef(false);
  const shown = useRef<MatchView | null>(null);
  const playKey = useRef(0);
  const pendingText = useRef<string | null>(null);

  const announce = useCallback((text: string) => {
    flip.current = !flip.current;
    setAnnouncement(flip.current ? text : `${text} `);
  }, []);

  const nameOf = useCallback((person: MatchPerson) => person.name ?? person.username ?? ui.unknownName, [ui.unknownName]);
  const errorText = useCallback(
    (code: MatchError | "other") =>
      code === "other" ? words.errors.other : code === "illegal_move" ? t.together.illegalShot : tt.errors[code],
    [t.together.illegalShot, tt.errors, words.errors],
  );

  const resultText = useCallback(
    (view: MatchView) => {
      const name = nameOf(view.opponent);
      if (view.status === "DECLINED") return view.youInvited ? format(tt.status.declined, { name }) : tt.status.youDeclined;
      if (view.status === "CANCELLED") return tt.status.cancelled;
      if (view.status === "EXPIRED") return tt.status.expired;
      if (!view.result) return null;
      const { endReason, winner } = view.result;
      const r = g.together.result;
      if (endReason === "EIGHT_BALL" || endReason === "FINAL_BLACK") return winner === "you" ? r.you : format(r.them, { name });
      if (endReason === "EIGHT_BALL_FOUL" || endReason === "FINAL_BLACK_FOUL") return winner === "you" ? format(r.youFoul, { name }) : r.themFoul;
      if (endReason === "DRAW") return t.together.draw;
      if (endReason === "RESIGNED") return winner === "you" ? format(tt.result.resignedThem, { name }) : format(tt.result.resignedYou, { name });
      if (endReason === "ABANDONED") return tt.result.abandoned;
      return tt.result.ended;
    },
    [g.together.result, nameOf, t.together.draw, tt],
  );

  /** Plays shot `index` of `view` back (from the state before it) and says what it did. */
  const playShotOf = useCallback(
    (view: MatchView, index: number) => {
      const shots = parseShotList(view.moves);
      if (!shots || index >= shots.length) return;
      const before = replayCueMatch(game, shots.slice(0, index).map(formatShot).join(" "));
      if (!before) return;
      const out = playCueShot(before, shots[index], true);
      if (!out) return;
      const mySide = view.you === 1 ? 0 : 1;
      const them: CueActor = { kind: "them", name: nameOf(view.opponent) };
      const shooter: CueActor = before.toMove === mySide ? { kind: "you" } : them;
      const next: CueActor = out.state.toMove === mySide ? { kind: "you" } : them;
      const text = describeCueShot(words, game, out.summary, shooter, next, out.state, mySide as 0 | 1, them);
      if (!out.sim.frames) {
        announce(text);
        return;
      }
      pendingText.current = text;
      playKey.current += 1;
      setPlayback({ key: playKey.current, frames: out.sim.frames, ids: out.sim.balls.map((b) => b.id) });
    },
    [announce, game, nameOf, words],
  );

  /** Shows a fresh copy of the open game, playing back the other player's new shots and announcing a new result. */
  const showMatch = useCallback(
    (next: MatchView) => {
      const before = shown.current;
      shown.current = next;
      setMatch(next);
      if (!before || before.id !== next.id) return;
      if (next.moveCount > before.moveCount) {
        // Only the newest shot is played back (earlier ones, if several landed at once, are already drawn at rest).
        const last = next.moveCount - 1;
        const prev = replayCueMatch(game, (parseShotList(next.moves) ?? []).slice(0, last).map(formatShot).join(" "));
        const mySide = next.you === 1 ? 0 : 1;
        if (prev && prev.toMove !== mySide) playShotOf(next, last);
      }
      const result = resultText(next);
      if (result && result !== resultText(before)) announce(result);
    },
    [announce, game, playShotOf, resultText],
  );

  const refreshList = useCallback(async () => {
    const res = await getGameMatches({ game });
    if (!res.error) setMatches(res.matches);
  }, [game]);

  const refreshMatch = useCallback(
    async (id: string) => {
      const res = await getGameMatch({ matchId: id });
      if (res.error) {
        setError(errorText(res.error));
        return;
      }
      showMatch(res.match);
    },
    [errorText, showMatch],
  );

  const refresh = useCallback(async () => {
    await refreshList();
    if (mode.kind === "match") await refreshMatch(mode.id);
  }, [mode, refreshList, refreshMatch]);

  useEffect(() => {
    let live = true;
    void getGameMatches({ game }).then((res) => {
      if (live && !res.error) setMatches(res.matches);
    });
    return () => {
      live = false;
    };
  }, [game]);

  useEffect(() => {
    if (mode.kind !== "match") return;
    let live = true;
    void getGameMatch({ matchId: mode.id }).then((res) => {
      if (!live) return;
      if (res.error) setError(errorText(res.error));
      else showMatch(res.match);
    });
    return () => {
      live = false;
    };
  }, [mode, errorText, showMatch]);

  // The other player's shots, answers and resigns: a thin signal on this person's channel, then the actions re-read.
  useRealtimeEvent(REALTIME_CHANNELS.gameMatches(viewerId), "changed", refresh);

  const onPlaybackDone = useCallback(
    (key: number) => {
      if (key !== playKey.current) return;
      setPlayback(null);
      if (pendingText.current) announce(pendingText.current);
      pendingText.current = null;
    },
    [announce],
  );

  const open = (id: string) => {
    shown.current = null;
    setMatch(null);
    setPlayback(null);
    setConfirmResign(false);
    setError(null);
    setNotice(null);
    setMode({ kind: "match", id });
  };

  const backToList = () => {
    setError(null);
    setPlayback(null);
    setMode({ kind: "list" });
    void refreshList();
  };

  const respond = async (id: string, accept: boolean) => {
    setPending(true);
    setError(null);
    try {
      const res = await respondToMatchInvite({ matchId: id, accept });
      if (res.error) setError(errorText(res.error));
      else if (accept) open(id);
      await refreshList();
    } catch {
      setError(errorText("other"));
    } finally {
      setPending(false);
    }
  };

  const takeBackInvite = async (id: string) => {
    setPending(true);
    setError(null);
    try {
      const res = await cancelMatchInvite({ matchId: id });
      if (res.error) setError(errorText(res.error));
      await refreshList();
      if (mode.kind === "match") backToList();
    } catch {
      setError(errorText("other"));
    } finally {
      setPending(false);
    }
  };

  const shoot = async (shot: Shot) => {
    if (!match || pending || match.status !== "ACTIVE" || match.turn !== "you") return;
    const before = match;
    const token = formatShot(shot);
    const moves = before.moves === "" ? token : `${before.moves} ${token}`;
    const after = replayCueMatch(game, moves);
    if (!after) {
      announce(t.announce.illegal);
      return;
    }
    // Drawn at once from this device's own run of the same physics; the server's answer replaces it.
    const mySide = before.you === 1 ? 0 : 1;
    const optimistic: MatchView = { ...before, moves, moveCount: before.moveCount + 1, turn: after.over ? null : after.toMove === mySide ? "you" : "them" };
    shown.current = optimistic;
    setMatch(optimistic);
    playShotOf(optimistic, before.moveCount);
    setPending(true);
    setError(null);
    try {
      const res = await playMatchMove({ matchId: before.id, move: token, expectedMoveCount: before.moveCount });
      if (res.error) {
        shown.current = before;
        setMatch(before);
        setError(errorText(res.error));
        if (res.error !== "rate_limited" && res.error !== "invalid") await refreshMatch(before.id);
        return;
      }
      showMatch(res.match);
      void refreshList();
    } catch {
      shown.current = before;
      setMatch(before);
      setError(errorText("other"));
    } finally {
      setPending(false);
    }
  };

  const resign = async () => {
    if (!match) return;
    setPending(true);
    setError(null);
    try {
      const res = await resignMatch({ matchId: match.id });
      if (res.error) setError(errorText(res.error));
      else showMatch(res.match);
      setConfirmResign(false);
      void refreshList();
    } catch {
      setError(errorText("other"));
    } finally {
      setPending(false);
    }
  };

  const state = useMemo(() => stateOf(game, match), [game, match]);
  const ballName = useCallback((id: number) => cueBallName(words, game, id), [words, game]);

  const status = (
    <>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </>
  );

  if (mode.kind === "invite") {
    return (
      <div className="space-y-4">
        <InvitePanel
          game={game}
          onClose={() => setMode({ kind: "list" })}
          onInvited={(name) => {
            setNotice(format(tt.inviteSent, { name }));
            setMode({ kind: "list" });
            void refreshList();
          }}
          onOpenExisting={open}
          nameOf={nameOf}
          errorText={errorText}
        />
      </div>
    );
  }

  if (mode.kind === "match") {
    const view = match;
    const name = view ? nameOf(view.opponent) : "";
    const result = view ? resultText(view) : null;
    const mySide = view?.you === 2 ? 1 : 0;
    return (
      <div lang={locale} dir={dir} className="space-y-4">
        <button type="button" onClick={backToList} className={secondaryButton}>
          <ArrowLeft size={16} aria-hidden="true" className="rtl:rotate-180" />
          {tt.back}
        </button>
        {!view ? (
          <p className="text-sm text-foreground-soft">{t.loading}</p>
        ) : (
          <>
            <div className="space-y-1">
              <h2 className="text-lg font-semibold">
                <span dir="auto">{format(tt.withName, { name })}</span>
              </h2>
              <p className="text-sm text-foreground-soft">
                <span dir="auto">{venueHeader(view.space, tt)}</span>
              </p>
              <p className="text-sm">{view.you === 1 ? t.together.youBreak : format(t.together.themBreak, { name })}</p>
              {view.status === "ACTIVE" && <p className="text-sm">{cueStatusLine(words, state, mySide, { kind: "them", name })}</p>}
            </div>
            <SeriesBar view={view} name={name} />
            {view.status === "ACTIVE" && (
              <p className="text-base font-semibold" aria-hidden="true">
                {playback ? t.rolling : view.turn === "you" ? tt.yourTurn : format(tt.theirTurn, { name })}
              </p>
            )}
            {view.status === "INVITED" &&
              (view.youInvited ? (
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm">{format(tt.waitingFor, { name, space: venueName(view.space, tt) })}</p>
                  <button type="button" disabled={pending} onClick={() => void takeBackInvite(view.id)} className={secondaryButton}>
                    {tt.takeBack}
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm">{format(tt.invitedYou, { name, space: venueName(view.space, tt) })}</p>
                  <button type="button" disabled={pending} onClick={() => void respond(view.id, true)} className={primaryButton}>
                    {tt.accept}
                  </button>
                  <button type="button" disabled={pending} onClick={() => void respond(view.id, false)} className={secondaryButton}>
                    {tt.decline}
                  </button>
                </div>
              ))}
            <CueTable
              key={view.id}
              game={game}
              state={state}
              canShoot={view.status === "ACTIVE" && view.turn === "you" && !pending && !playback}
              playback={playback}
              onPlaybackDone={onPlaybackDone}
              onShoot={(shot) => void shoot(shot)}
              ballName={ballName}
            />
            {result && <p className="rounded-xl border border-line bg-surface p-3 text-sm font-medium">{result}</p>}
            <PlayAgainPanel key={`play-again-${view.id}`} view={view} name={name} onOpen={open} errorText={errorText} />
            {view.status === "ACTIVE" && view.turn === "them" && <p className="text-xs text-foreground-soft">{tt.waitingNote}</p>}
            {view.status === "ACTIVE" &&
              (confirmResign ? (
                <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
                  <p className="text-sm">{format(tt.resignConfirm, { name })}</p>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={pending} onClick={() => void resign()} className={primaryButton}>
                      {tt.resign}
                    </button>
                    <button type="button" onClick={() => setConfirmResign(false)} className={secondaryButton}>
                      {tt.keepPlaying}
                    </button>
                  </div>
                </div>
              ) : (
                <button type="button" disabled={pending} onClick={() => setConfirmResign(true)} className={secondaryButton}>
                  <Flag size={16} aria-hidden="true" />
                  {tt.resign}
                </button>
              ))}
            <details className="rounded-xl border border-line bg-surface p-3 text-sm">
              <summary className="min-h-11 cursor-pointer content-center font-medium">{t.ballsTitle}</summary>
              <p className="mt-2">{cueBallsOnTable(words, state)}</p>
            </details>
          </>
        )}
        {status}
      </div>
    );
  }

  const incoming = (matches ?? []).filter((m) => m.status === "INVITED" && !m.youInvited);
  const outgoing = (matches ?? []).filter((m) => m.status === "INVITED" && m.youInvited);
  const active = (matches ?? []).filter((m) => m.status === "ACTIVE");
  const recent = (matches ?? []).filter((m) => m.status === "FINISHED");

  return (
    <div className="space-y-5">
      <p className="text-sm">{g.together.intro}</p>
      <button type="button" onClick={() => setMode({ kind: "invite" })} className={primaryButton}>
        <UserPlus size={16} aria-hidden="true" />
        {tt.newInvite}
      </button>
      {notice && (
        <p role="status" className="text-sm text-foreground-soft">
          {notice}
        </p>
      )}
      {matches === null ? (
        <p className="text-sm text-foreground-soft">{t.loading}</p>
      ) : matches.length === 0 ? (
        <p className="text-sm text-foreground-soft">{tt.none}</p>
      ) : (
        <>
          <MatchSection title={tt.invitesForYou} items={incoming}>
            {(m) => (
              <>
                <span className="text-sm" dir="auto">
                  {format(tt.invitedYou, { name: nameOf(m.opponent), space: venueName(m.space, tt) })}
                </span>
                <span className="flex flex-wrap gap-2">
                  <button type="button" disabled={pending} onClick={() => void respond(m.id, true)} className={primaryButton}>
                    {tt.accept}
                  </button>
                  <button type="button" disabled={pending} onClick={() => void respond(m.id, false)} className={secondaryButton}>
                    {tt.decline}
                  </button>
                </span>
              </>
            )}
          </MatchSection>
          <MatchSection title={tt.inProgress} items={active}>
            {(m) => (
              <>
                <span className="text-sm" dir="auto">
                  {format(tt.withName, { name: nameOf(m.opponent) })} ·{" "}
                  {m.turn === "you" ? tt.yourTurn : format(tt.theirTurn, { name: nameOf(m.opponent) })}
                </span>
                <button type="button" onClick={() => open(m.id)} className={m.turn === "you" ? primaryButton : secondaryButton}>
                  {tt.open}
                </button>
              </>
            )}
          </MatchSection>
          <MatchSection title={tt.yourInvites} items={outgoing}>
            {(m) => (
              <>
                <span className="text-sm" dir="auto">
                  {format(tt.waitingFor, { name: nameOf(m.opponent), space: venueName(m.space, tt) })}
                </span>
                <button type="button" disabled={pending} onClick={() => void takeBackInvite(m.id)} className={secondaryButton}>
                  {tt.takeBack}
                </button>
              </>
            )}
          </MatchSection>
          <MatchSection title={tt.recent} items={recent}>
            {(m) => (
              <>
                <span className="text-sm" dir="auto">
                  {format(tt.withName, { name: nameOf(m.opponent) })} · {resultText(m)}
                </span>
                <button type="button" onClick={() => open(m.id)} className={secondaryButton}>
                  {tt.open}
                </button>
              </>
            )}
          </MatchSection>
        </>
      )}
      {status}
    </div>
  );
}
