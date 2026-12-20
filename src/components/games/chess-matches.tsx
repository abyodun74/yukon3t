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
import { ChessBoard } from "@/components/games/chess-board";
import { ChessCaptured, ChessMoveList, describeMove } from "@/components/games/chess-panels";
import { InvitePanel, MatchSection, PlayAgainPanel, SeriesBar, primaryButton, secondaryButton, venueHeader, venueName } from "@/components/games/match-parts";
import { useUiText } from "@/components/ui-text";
import { useRealtimeEvent } from "@/lib/realtime-client";
import { REALTIME_CHANNELS } from "@/lib/realtime-channels";
import { format } from "@/lib/i18n/locales";
import { newChessGame, parseUciList, replayChess, type ChessGame } from "@/lib/games/chess/rules";
import { discOfMove, type MatchError, type MatchPerson, type MatchView } from "@/lib/games/matches";

// Chess with someone (Games hub Phase 4), on the same shared-match infrastructure as Four in a Row
// (actions/game-matches.ts, src/lib/games/matches.ts MATCH_RULES): the list of this person's chess invites and games,
// the invite flow (match-parts.tsx: a shared Circle or Collab, then a member of it) and one game's board. The invited
// person plays White and moves first (owner decision; matches.ts). Everything is decided on the server; this only
// shows what it answers. A move is drawn at once and then replaced by the server's answer; a "stale" answer (a double
// tap, another device, the other player's move landing first) reloads the game. The other player's moves arrive
// through the realtime `game-matches:<me>` signal (thin: "go refetch"), which also re-reads on returning to the app;
// there is no polling, no clock and no takeback. Only how THIS game ended is shown: no totals, records or comparisons.

type Mode = { kind: "list" } | { kind: "invite" } | { kind: "match"; id: string };

function gameOf(view: MatchView | null): ChessGame {
  const list = view ? parseUciList(view.moves) : [];
  return (list && replayChess(list)) || newChessGame();
}

export function ChessMatches({ viewerId, openMatchId }: { viewerId: string; openMatchId: string | null }) {
  const { t: words, locale, dir } = useGamesText();
  const t = words.chess;
  const ct = t.together;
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
  const flip = useRef(false);
  const shown = useRef<MatchView | null>(null);

  const announce = useCallback((text: string) => {
    flip.current = !flip.current;
    setAnnouncement(flip.current ? text : `${text} `);
  }, []);

  const nameOf = useCallback((person: MatchPerson) => person.name ?? person.username ?? ui.unknownName, [ui.unknownName]);
  const errorText = useCallback(
    (code: MatchError | "other") => (code === "other" ? words.errors.other : code === "illegal_move" ? ct.illegalMove : tt.errors[code]),
    [ct.illegalMove, tt.errors, words.errors],
  );

  const drawReason = useCallback(
    (view: MatchView) => {
      const status = gameOf(view).status;
      return status.over && status.end !== "checkmate" ? t.draws[status.end] : ct.result.draw;
    },
    [ct.result.draw, t.draws],
  );

  const resultText = useCallback(
    (view: MatchView) => {
      const name = nameOf(view.opponent);
      if (view.status === "DECLINED") return view.youInvited ? format(tt.status.declined, { name }) : tt.status.youDeclined;
      if (view.status === "CANCELLED") return tt.status.cancelled;
      if (view.status === "EXPIRED") return tt.status.expired;
      if (!view.result) return null;
      const { endReason, winner } = view.result;
      if (endReason === "CHECKMATE") return winner === "you" ? format(ct.result.you, { name }) : format(ct.result.them, { name });
      if (endReason === "DRAW") return drawReason(view);
      if (endReason === "RESIGNED") return winner === "you" ? format(tt.result.resignedThem, { name }) : format(tt.result.resignedYou, { name });
      if (endReason === "ABANDONED") return tt.result.abandoned;
      return tt.result.ended;
    },
    [ct.result, drawReason, nameOf, tt],
  );

  /** Shows a fresh copy of the open game, announcing the other player's new move and a new result. */
  const showMatch = useCallback(
    (next: MatchView) => {
      const before = shown.current;
      shown.current = next;
      setMatch(next);
      if (!before || before.id !== next.id) return;
      if (next.moveCount > before.moveCount) {
        const game = gameOf(next);
        const last = game.moves.length - 1;
        if (last >= 0 && discOfMove(last) !== next.you) {
          const text = describeMove(game.moves[last], "them", t, nameOf(next.opponent));
          announce(game.status.check && !game.status.over ? `${text} ${t.inCheck}` : text);
        }
      }
      const result = resultText(next);
      if (result && result !== resultText(before)) announce(result);
    },
    [announce, nameOf, resultText, t],
  );

  const refreshList = useCallback(async () => {
    const res = await getGameMatches({ game: "chess" });
    if (!res.error) setMatches(res.matches);
  }, []);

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
    void getGameMatches({ game: "chess" }).then((res) => {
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

  // The other player's moves, answers and resigns: a thin signal on this person's channel, then the actions re-read.
  useRealtimeEvent(REALTIME_CHANNELS.gameMatches(viewerId), "changed", refresh);

  const open = (id: string) => {
    shown.current = null;
    setMatch(null);
    setConfirmResign(false);
    setError(null);
    setNotice(null);
    setMode({ kind: "match", id });
  };

  const backToList = () => {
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

  const move = async (uci: string) => {
    if (!match || pending || match.status !== "ACTIVE" || match.turn !== "you") return;
    const before = match;
    const after = replayChess([...(parseUciList(before.moves) ?? []), uci]);
    if (!after) {
      announce(t.announce.illegal);
      return;
    }
    // Drawn at once; the server's answer replaces it.
    const optimistic: MatchView = {
      ...match,
      moves: after.moves.map((m) => m.uci).join(" "),
      moveCount: match.moveCount + 1,
      turn: "them",
    };
    shown.current = optimistic;
    setMatch(optimistic);
    setPending(true);
    setError(null);
    announce(describeMove(after.moves[after.moves.length - 1], "you", t));
    try {
      const res = await playMatchMove({ matchId: match.id, move: uci, expectedMoveCount: before.moveCount });
      if (res.error) {
        shown.current = before;
        setMatch(before);
        setError(errorText(res.error));
        if (res.error !== "rate_limited" && res.error !== "invalid") await refreshMatch(match.id);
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

  const game = useMemo(() => gameOf(match), [match]);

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
          game="chess"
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
    const myColor = view?.you === 2 ? 1 : 0;
    const result = view ? resultText(view) : null;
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
              <p className="text-sm">{view.you === 1 ? ct.youWhite : format(ct.youBlack, { name })}</p>
            </div>
            <SeriesBar view={view} name={name} />
            {view.status === "ACTIVE" && (
              <p className="text-base font-semibold" aria-hidden="true">
                {view.turn === "you" ? (game.status.check ? t.inCheck : tt.yourTurn) : format(tt.theirTurn, { name })}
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
            <ChessBoard
              key={view.id}
              game={game}
              orientation={myColor}
              playerColor={myColor}
              canMove={view.status === "ACTIVE" && view.turn === "you" && !pending}
              onMove={(uci) => void move(uci)}
              announce={announce}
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
            <div className="grid gap-4 sm:grid-cols-2">
              <ChessCaptured game={game} />
              <ChessMoveList game={game} />
            </div>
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
      <p className="text-sm">{ct.intro}</p>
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
