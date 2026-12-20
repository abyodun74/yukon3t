"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, FastForward, Flag, UserPlus } from "lucide-react";
import {
  cancelMatchInvite,
  getGameMatch,
  getGameMatches,
  playMatchMove,
  resignMatch,
  respondToMatchInvite,
} from "@/app/actions/game-matches";
import { useGamesText } from "@/components/games/games-text";
import { BowlingLane } from "@/components/games/bowling-lane";
import { BowlingScoresheet } from "@/components/games/bowling-scoresheet";
import { useBowlingPlayback } from "@/components/games/bowling-playback";
import {
  ballColorOf,
  countsShown,
  frameNow,
  pinsTotal,
  quickCells,
  replayQueue,
  sheetNames,
  throwNow,
  throwsToReplay,
  totalsFor,
  type ShownThrows,
} from "@/components/games/bowling-match-view";
import { InvitePanel, MatchSection, PlayAgainPanel, SeriesBar, primaryButton, secondaryButton, venueHeader, venueName } from "@/components/games/match-parts";
import { useUiText } from "@/components/ui-text";
import { useRealtimeEvent } from "@/lib/realtime-client";
import { REALTIME_CHANNELS } from "@/lib/realtime-channels";
import { format } from "@/lib/i18n/locales";
import { formatRoll, type Roll } from "@/lib/games/bowling/roll";
import { BOWLING_QUICK_THROWS } from "@/lib/games/bowling/format";
import type { MatchError, MatchPerson, MatchView } from "@/lib/games/matches";

// Bowling with someone (Bowling online, part 2), on the shared-match infrastructure of the other games
// (actions/game-matches.ts, src/lib/games/matches.ts MATCH_RULES, bowling/match.ts): the list of this person's Bowling
// invites and games, the invite flow (match-parts.tsx) and one game's lane and scoresheet. The server is the referee:
// a move is one AIMED throw; the server releases it with a small wobble drawn from the match's secret (never sent
// here), plays it through the same physics and answers with every throw as released. So nothing is drawn before the
// answer: the lane then plays back the server's throw (bowling-match-view.ts, bowling-playback.ts), and the player sees
// where the ball really went. The other player's throws arrive through the realtime `game-matches:<me>` signal and play
// back the same way, one after another when several land at once; opening a game shows where it stands without
// replaying its history. "stale" (a double tap, another device) reloads the game. Reduced motion still plays every
// throw (the lane fixes its camera), with Skip. Only how THIS game ended is shown (its two totals): nothing is added up
// across games, and these games never touch solo totals or levels. A Quick game (MatchView.bowlingFormat "quick", the
// inviter's choice) is played on the same lane: three throws each in turn, every one at a full rack, so the screen shows
// "Throw n of 3" and each player's throws and running total (QuickSheet) instead of the ten-frame scoresheet.

type QuickSheetProps = { names: [string, string]; counts: [number[], number[]]; turn: number | null };

/**
 * A Quick game's sheet: one row per player (player 1 = the first mover first), the pins of each of their three throws
 * and their total so far. A real table like the scoresheet (caption, row and column headers, "not bowled yet" spelled
 * out), the player whose turn it is named in words. Read left to right in every language, like the scoresheet.
 */
function QuickSheet({ names, counts, turn }: QuickSheetProps) {
  const { t: words } = useGamesText();
  const t = words.bowling;
  return (
    <div className="overflow-x-auto rounded-xl border border-line" data-no-tab-swipe="">
      <table dir="ltr" className="w-full border-collapse text-center text-sm">
        <caption className="sr-only">{t.together.quickCaption}</caption>
        <thead>
          <tr>
            <th scope="col" className="px-2 py-1 text-start text-xs">
              {t.sheet.player}
            </th>
            {quickCells([]).map((_, i) => (
              <th scope="col" key={i} className="border-s border-line px-2 py-1 text-xs font-medium">
                {format(t.together.throwHeader, { n: i + 1 })}
              </th>
            ))}
            <th scope="col" className="border-s border-line px-2 py-1 text-xs">
              {t.sheet.total}
            </th>
          </tr>
        </thead>
        <tbody>
          {names.map((name, p) => (
            <tr key={p} className={`border-t border-line ${turn === p ? "bg-accent/10" : ""}`}>
              <th scope="row" className="px-2 py-1 text-start font-semibold">
                <span dir="auto">{name}</span>
                {turn === p && <span className="ms-1 text-xs font-normal">({t.sheet.up})</span>}
              </th>
              {quickCells(counts[p]).map((pins, i) => (
                <td key={i} className="border-s border-line px-2 py-1 font-mono">
                  {pins === null ? <span className="sr-only">{t.sheet.notYet}</span> : pins}
                </td>
              ))}
              <td className="border-s border-line px-2 py-1 text-base font-bold tabular-nums">{pinsTotal(counts[p])}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Mode = { kind: "list" } | { kind: "invite" } | { kind: "match"; id: string };

export function BowlingMatches({ viewerId, openMatchId }: { viewerId: string; openMatchId: string | null }) {
  const { t: words, locale, dir } = useGamesText();
  const t = words.bowling;
  const bt = t.together;
  const tt = words.four.together;
  const { t: ui } = useUiText();
  const [mode, setMode] = useState<Mode>(openMatchId ? { kind: "match", id: openMatchId } : { kind: "list" });
  const [matches, setMatches] = useState<MatchView[] | null>(null);
  const [match, setMatch] = useState<MatchView | null>(null);
  /** The game as it stood once every throw handed to the lane had played (results wait for the ball that decided them). */
  const [settled, setSettled] = useState<MatchView | null>(null);
  const [pending, setPending] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmResign, setConfirmResign] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const flip = useRef(false);
  const shown = useRef<ShownThrows>(null);
  const current = useRef<MatchView | null>(null);
  const openId = useRef<string | null>(openMatchId);
  const inFlight = useRef(false);

  const announce = useCallback((text: string) => {
    flip.current = !flip.current;
    setAnnouncement(flip.current ? text : `${text} `);
  }, []);
  const { playback, pending: queued, enqueue, onPlaybackDone, skip, clear } = useBowlingPlayback(announce);

  if (queued === 0 && settled !== match) setSettled(match);

  const nameOf = useCallback((person: MatchPerson) => person.name ?? person.username ?? ui.unknownName, [ui.unknownName]);
  const errorText = useCallback(
    (code: MatchError | "other") => (code === "other" ? words.errors.other : code === "illegal_move" ? bt.illegalThrow : tt.errors[code]),
    [bt.illegalThrow, tt.errors, words.errors],
  );

  /** The format's label for a list row or the header: "Full game", or "Quick game · 3 throws each". */
  const formatText = useCallback(
    (view: MatchView) => (view.bowlingFormat === "quick" ? format(bt.quickBadge, { n: BOWLING_QUICK_THROWS }) : bt.formatFull),
    [bt.formatFull, bt.quickBadge],
  );

  const resultText = useCallback(
    (view: MatchView) => {
      const name = nameOf(view.opponent);
      if (view.status === "DECLINED") return view.youInvited ? format(tt.status.declined, { name }) : tt.status.youDeclined;
      if (view.status === "CANCELLED") return tt.status.cancelled;
      if (view.status === "EXPIRED") return tt.status.expired;
      if (!view.result) return null;
      const { endReason, winner } = view.result;
      const totals = view.bowling ? totalsFor(view.bowling, view.you) : { you: 0, them: 0 };
      if (endReason === "FINAL_TALLY") return format(winner === "you" ? bt.result.you : bt.result.them, { ...totals, name });
      if (endReason === "DRAW") return format(bt.result.draw, totals);
      if (endReason === "RESIGNED") return winner === "you" ? format(tt.result.resignedThem, { name }) : format(tt.result.resignedYou, { name });
      if (endReason === "ABANDONED") return tt.result.abandoned;
      return tt.result.ended;
    },
    [bt.result, nameOf, tt],
  );

  /** Shows a fresh copy of the open game: the throws not shown yet go to the lane, and a new result is said after them. */
  const showMatch = useCallback(
    (next: MatchView) => {
      if (openId.current !== next.id) return;
      const replay = throwsToReplay(shown.current, next.id, next.bowling?.throws ?? []);
      if (replay.older) return;
      const before = current.current;
      shown.current = replay.shown;
      current.current = next;
      setMatch(next);
      if (!before || before.id !== next.id) return;
      const result = resultText(next);
      const newResult = result && result !== resultText(before) ? result : null;
      if (replay.fresh.length > 0 && next.bowling) {
        const name = nameOf(next.opponent);
        enqueue(
          replayQueue(t, next.bowling, replay.fresh, {
            you: next.you,
            youName: t.you,
            themName: name,
            yourTurn: tt.yourTurn,
            theirTurn: format(tt.theirTurn, { name }),
            result: newResult,
          }),
        );
        if (newResult && !next.bowling.over) announce(newResult);
      } else if (newResult) {
        announce(newResult);
      }
    },
    [announce, enqueue, nameOf, resultText, t, tt.theirTurn, tt.yourTurn],
  );

  const refreshList = useCallback(async () => {
    const res = await getGameMatches({ game: "bowling" });
    if (!res.error) setMatches(res.matches);
  }, []);

  const refreshMatch = useCallback(
    async (id: string) => {
      const res = await getGameMatch({ matchId: id });
      if (res.error) {
        if (openId.current === id) setError(errorText(res.error));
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
    void getGameMatches({ game: "bowling" }).then((res) => {
      if (live && !res.error) setMatches(res.matches);
    });
    return () => {
      live = false;
    };
  }, []);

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

  // The other player's throws, answers and resigns: a thin signal on this person's channel, then the actions re-read.
  useRealtimeEvent(REALTIME_CHANNELS.gameMatches(viewerId), "changed", refresh);

  const open = (id: string) => {
    clear();
    openId.current = id;
    shown.current = null;
    current.current = null;
    setMatch(null);
    setSettled(null);
    setConfirmResign(false);
    setError(null);
    setNotice(null);
    setMode({ kind: "match", id });
  };

  const backToList = () => {
    clear();
    openId.current = null;
    setError(null);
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

  /** Sends the aimed throw; the lane plays back the server's release from its answer (nothing is guessed here). */
  const roll = async (aimed: Roll) => {
    const view = current.current;
    if (!view || inFlight.current || queued > 0 || pending || view.status !== "ACTIVE" || view.turn !== "you") return;
    inFlight.current = true;
    setSending(true);
    setError(null);
    setConfirmResign(false);
    try {
      const res = await playMatchMove({ matchId: view.id, move: formatRoll(aimed), expectedMoveCount: view.moveCount });
      if (res.error) {
        if (openId.current === view.id) setError(errorText(res.error));
        if (res.error !== "rate_limited" && res.error !== "invalid") await refreshMatch(view.id);
        return;
      }
      showMatch(res.match);
      void refreshList();
    } catch {
      if (openId.current === view.id) setError(errorText("other"));
    } finally {
      inFlight.current = false;
      setSending(false);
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
          game="bowling"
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
    const shownView = settled ?? match;
    const name = view ? nameOf(view.opponent) : "";
    const bw = view?.bowling ?? null;
    const result = shownView ? resultText(shownView) : null;
    const active = view?.status === "ACTIVE" && shownView?.status === "ACTIVE";
    const myTurn = active && view?.turn === "you";
    const canRoll = myTurn && !pending && !sending && queued === 0;
    const quick = view?.bowlingFormat === "quick";
    const frame = bw && queued === 0 && !quick ? frameNow(bw) : null;
    const throwNumber = bw && queued === 0 && quick ? throwNow(bw) : null;
    const counts = bw ? countsShown(bw.throws, bw.throws.length - queued) : null;
    const sheetTurn = bw && active && queued === 0 && bw.turn !== null ? bw.turn - 1 : null;
    const position =
      frame !== null
        ? `${format(bt.frame, { n: frame })} · `
        : throwNumber !== null
          ? `${format(bt.throwOf, { n: throwNumber, total: BOWLING_QUICK_THROWS })} · `
          : "";
    return (
      <div lang={locale} dir={dir} className="space-y-4">
        <button type="button" onClick={backToList} className={secondaryButton}>
          <ArrowLeft size={16} aria-hidden="true" className="rtl:rotate-180" />
          {tt.back}
        </button>
        {!view || !bw || !shownView ? (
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
              <p className="text-sm font-medium">{formatText(view)}</p>
              <p className="text-sm">{view.you === 1 ? bt.youFirst : format(bt.themFirst, { name })}</p>
              <p className="text-xs text-foreground-soft">{bt.fairNote}</p>
            </div>
            <SeriesBar view={shownView} name={name} />
            {quick ? (
              <QuickSheet names={sheetNames(view.you, t.you, name)} counts={counts!} turn={sheetTurn} />
            ) : (
              <BowlingScoresheet names={sheetNames(view.you, t.you, name)} counts={counts!} turn={sheetTurn} />
            )}
            {active && (
              <p className="text-base font-semibold" aria-hidden="true">
                {sending || queued > 0
                  ? bt.rolling
                  : `${position}${view.turn === "you" ? tt.yourTurn : format(tt.theirTurn, { name })}`}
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
            <BowlingLane
              key={view.id}
              standing={bw.standing}
              ballColor={ballColorOf(bw.turn ?? view.you)}
              who={view.turn === "you" ? t.turn.you : format(tt.theirTurn, { name })}
              canRoll={canRoll}
              turnKey={view.id}
              playback={playback}
              onPlaybackDone={onPlaybackDone}
              onRoll={(aimed) => void roll(aimed)}
            />
            {queued > 0 && (
              <button type="button" onClick={skip} className={secondaryButton}>
                <FastForward size={16} aria-hidden="true" />
                {t.skip}
              </button>
            )}
            {result && <p className="rounded-xl border border-line bg-surface p-3 text-sm font-medium">{result}</p>}
            {queued === 0 && <PlayAgainPanel key={view.id} view={shownView} name={name} onOpen={open} errorText={errorText} />}
            {active && view.turn === "them" && <p className="text-xs text-foreground-soft">{tt.waitingNote}</p>}
            {active &&
              (confirmResign ? (
                <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
                  <p className="text-sm">{format(tt.resignConfirm, { name })}</p>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={pending || sending} onClick={() => void resign()} className={primaryButton}>
                      {tt.resign}
                    </button>
                    <button type="button" onClick={() => setConfirmResign(false)} className={secondaryButton}>
                      {tt.keepPlaying}
                    </button>
                  </div>
                </div>
              ) : (
                <button type="button" disabled={pending || sending} onClick={() => setConfirmResign(true)} className={secondaryButton}>
                  <Flag size={16} aria-hidden="true" />
                  {tt.resign}
                </button>
              ))}
            <details className="rounded-xl border border-line bg-surface p-3 text-sm">
              <summary className="min-h-11 cursor-pointer content-center font-medium">{t.rulesTitle}</summary>
              <div className="mt-2 space-y-1">
                <p>{t.howTo}</p>
                <p>{quick ? bt.quickRules : t.scoringHelp}</p>
              </div>
            </details>
          </>
        )}
        {status}
      </div>
    );
  }

  const incoming = (matches ?? []).filter((m) => m.status === "INVITED" && !m.youInvited);
  const outgoing = (matches ?? []).filter((m) => m.status === "INVITED" && m.youInvited);
  const inProgress = (matches ?? []).filter((m) => m.status === "ACTIVE");
  const recent = (matches ?? []).filter((m) => m.status === "FINISHED");

  return (
    <div className="space-y-5">
      <p className="text-sm">{bt.intro}</p>
      <p className="text-sm">{bt.quickRules}</p>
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
                  {format(tt.invitedYou, { name: nameOf(m.opponent), space: venueName(m.space, tt) })} · {formatText(m)}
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
          <MatchSection title={tt.inProgress} items={inProgress}>
            {(m) => (
              <>
                <span className="text-sm" dir="auto">
                  {format(tt.withName, { name: nameOf(m.opponent) })} · {formatText(m)} ·{" "}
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
                  {format(tt.waitingFor, { name: nameOf(m.opponent), space: venueName(m.space, tt) })} · {formatText(m)}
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
                  {format(tt.withName, { name: nameOf(m.opponent) })} · {formatText(m)} · {resultText(m)}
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
