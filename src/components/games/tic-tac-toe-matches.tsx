"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Flag, UserPlus } from "lucide-react";
import {
  cancelMatchInvite,
  getGameMatch,
  getGameMatches,
  playMatchMove,
  resignMatch,
  respondToMatchInvite,
} from "@/app/actions/game-matches";
import { InvitePanel, MatchSection, PlayAgainPanel, SeriesBar, primaryButton, secondaryButton, venueHeader, venueName } from "@/components/games/match-parts";
import { useGamesText } from "@/components/games/games-text";
import { TicTacToeBoard, TicTacToeMark } from "@/components/games/tic-tac-toe-board";
import { useUiText } from "@/components/ui-text";
import { useRealtimeEvent } from "@/lib/realtime-client";
import { REALTIME_CHANNELS } from "@/lib/realtime-channels";
import { format } from "@/lib/i18n/locales";
import { formatCells, parseCells, replayCells, type TttPlayer, type TttVariant } from "@/lib/games/tictactoe/rules";
import { discOfMove, tttVariantOf, type MatchError, type MatchPerson, type MatchView } from "@/lib/games/matches";

// Tic-Tac-Toe with someone (Games hub Phase 9), built like Four in a Row's (four-matches.tsx): the list of this person's
// invites and games, the invite flow (a shared Circle or Collab, then a member of it, and the level) and one game's
// board, the board of the match's level (Phase E, `view.level` through tttVariantOf: Beginner 3 x 3 three in a row,
// Intermediate 4 x 4 three in a row, Expert 5 x 5 four in a row; a match with no level is the Expert board, as before);
// the invited person is X and moves first unless Play again passed X over. Everything is decided on the server
// (actions/game-matches.ts); this only shows what it answers. A move is drawn at once and then replaced by the server's
// answer, and it carries the level this board shows (a 3 x 3 or 4 x 4 match refuses a move without it as "stale"); a
// "stale" answer reloads the game. The other player's moves arrive through the realtime
// `game-matches:<me>` signal (thin: "go refetch"); there is no polling. Only who made a line in THIS game is shown: no
// totals, records or comparisons. The shared match wording is Four in a Row's (`four.together`); the game's own is
// `ticTacToe.together`.

type Mode = { kind: "list" } | { kind: "invite" } | { kind: "match"; id: string };

/** A square's row and column on `variant`'s board, counted from 1, for announcements. */
function squareOf(cell: number, variant: TttVariant): { row: number; col: number } {
  return { row: Math.floor(cell / variant.size) + 1, col: (cell % variant.size) + 1 };
}

export function TicTacToeMatches({ viewerId, openMatchId }: { viewerId: string; openMatchId: string | null }) {
  const { t: words, locale, dir } = useGamesText();
  const t = words.ticTacToe;
  const tc = t.together;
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
    (code: MatchError | "other") => (code === "other" ? words.errors.other : code === "illegal_move" ? tc.illegalMove : tt.errors[code]),
    [tc.illegalMove, tt.errors, words.errors],
  );

  /** The level of a match and its board, e.g. "Beginner · 3 × 3, 3 in a row" (a match with no level is the Expert board). */
  const levelText = useCallback(
    (view: MatchView) => {
      const variant = tttVariantOf(view.level);
      return `${words.difficulties[view.level ?? "expert"]} · ${format(tc.levelBoard, { size: variant.size, connect: variant.connect })}`;
    },
    [tc.levelBoard, words.difficulties],
  );

  const resultText = useCallback(
    (view: MatchView) => {
      const name = nameOf(view.opponent);
      if (view.status === "DECLINED") return view.youInvited ? format(tt.status.declined, { name }) : tt.status.youDeclined;
      if (view.status === "CANCELLED") return tt.status.cancelled;
      if (view.status === "EXPIRED") return tt.status.expired;
      if (!view.result) return null;
      const { endReason, winner } = view.result;
      if (endReason === "FOUR_IN_A_ROW") return winner === "you" ? tc.result.you : format(tc.result.them, { name });
      if (endReason === "DRAW") return tc.result.draw;
      if (endReason === "RESIGNED") return winner === "you" ? format(tt.result.resignedThem, { name }) : format(tt.result.resignedYou, { name });
      if (endReason === "ABANDONED") return tt.result.abandoned;
      return tt.result.ended;
    },
    [nameOf, tc, tt],
  );

  /** Shows a fresh copy of the open game, announcing the other player's new mark and a new result. */
  const showMatch = useCallback(
    (next: MatchView) => {
      const before = shown.current;
      shown.current = next;
      setMatch(next);
      if (!before || before.id !== next.id) return;
      const variant = tttVariantOf(next.level);
      const cells = parseCells(next.moves, variant) ?? [];
      if (next.moveCount > before.moveCount && cells.length > 0) {
        const last = cells.length - 1;
        if (discOfMove(last) !== next.you) announce(format(t.announce.them, { name: nameOf(next.opponent), ...squareOf(cells[last], variant) }));
      }
      const result = resultText(next);
      if (result && result !== resultText(before)) announce(result);
    },
    [announce, nameOf, resultText, t.announce.them],
  );

  const refreshList = useCallback(async () => {
    const res = await getGameMatches({ game: "ticTacToe" });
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
    void getGameMatches({ game: "ticTacToe" }).then((res) => {
      if (live && !res.error) setMatches(res.matches);
    });
    return () => {
      live = false;
    };
  }, []);

  // The open game: loaded when it is opened (open() clears the previous one first).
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

  const takeBack = async (id: string) => {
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

  const mark = async (cell: number) => {
    if (!match || pending || match.status !== "ACTIVE" || match.turn !== "you") return;
    const before = match;
    const letter = formatCells([cell]);
    // Drawn at once; the server's answer replaces it.
    const optimistic: MatchView = { ...match, moves: `${match.moves}${letter}`, moveCount: match.moveCount + 1, turn: "them" };
    shown.current = optimistic;
    setMatch(optimistic);
    setPending(true);
    setError(null);
    // The mark is announced only once the server accepted it; a refusal takes the mark back off the board and says
    // why in the error line (role="alert", so a screen reader hears it at once).
    try {
      const res = await playMatchMove({ matchId: match.id, move: letter, expectedMoveCount: before.moveCount, level: before.level ?? undefined });
      if (res.error) {
        shown.current = before;
        setMatch(before);
        setError(errorText(res.error));
        if (res.error !== "rate_limited" && res.error !== "invalid") await refreshMatch(match.id);
        return;
      }
      announce(format(t.announce.you, squareOf(cell, tttVariantOf(before.level))));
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
          game="ticTacToe"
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
    const variant = tttVariantOf(view?.level);
    const cells = view ? (parseCells(view.moves, variant) ?? []) : [];
    const line = view ? (replayCells(variant, cells)?.line ?? []) : [];
    const them = (view?.you === 1 ? 2 : 1) as TttPlayer;
    const owners = view
      ? ({ [view.you]: t.ownerYou, [them]: format(t.ownerThem, { name }) } as Record<TttPlayer, string>)
      : ({ 1: "", 2: "" } as Record<TttPlayer, string>);
    const markOf = (player: TttPlayer) => (player === 1 ? t.markX : t.markO);
    const result = view ? resultText(view) : null;
    return (
      <div lang={locale} dir={dir} className="space-y-4">
        <button
          type="button"
          onClick={backToList}
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-medium hover:border-accent hover:text-accent"
        >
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
            </div>
            <SeriesBar view={view} name={name} />
            <p className="text-sm">
              <span className="font-medium">{words.difficulties[view.level ?? "expert"]}</span>
              {" · "}
              {format(tc.board, { size: variant.size, connect: variant.connect })}
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {([view.you, them] as TttPlayer[]).map((player) => (
                <span key={player} className="inline-flex items-center gap-1.5">
                  <TicTacToeMark player={player} className="ttt-swatch" />
                  {format(t.legend, { owner: player === view.you ? t.legendYou : format(t.legendThem, { name }), mark: markOf(player) })}
                </span>
              ))}
            </div>
            {view.status === "ACTIVE" && (
              <p className="text-base font-semibold" aria-hidden="true">
                {view.turn === "you" ? tt.yourTurn : format(tt.theirTurn, { name })}
              </p>
            )}
            {view.status === "ACTIVE" && view.moveCount === 0 && (
              <p className="text-sm text-foreground-soft">{view.you === 1 ? tc.youX : format(tc.youO, { name })}</p>
            )}
            {view.status === "INVITED" &&
              (view.youInvited ? (
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm">{format(tt.waitingFor, { name, space: venueName(view.space, tt) })}</p>
                  <button type="button" disabled={pending} onClick={() => void takeBack(view.id)} className={secondaryButton}>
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
            <TicTacToeBoard
              key={view.id}
              variant={variant}
              moves={cells}
              line={line}
              owners={owners}
              canPlay={view.status === "ACTIVE" && view.turn === "you" && !pending}
              onPlay={(cell) => void mark(cell)}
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
      <p className="text-sm">{tc.intro}</p>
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
                  {format(tt.invitedYou, { name: nameOf(m.opponent), space: venueName(m.space, tt) })} · {levelText(m)}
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
                  {format(tt.withName, { name: nameOf(m.opponent) })} · {words.difficulties[m.level ?? "expert"]} ·{" "}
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
                  {format(tt.waitingFor, { name: nameOf(m.opponent), space: venueName(m.space, tt) })} · {levelText(m)}
                </span>
                <button type="button" disabled={pending} onClick={() => void takeBack(m.id)} className={secondaryButton}>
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
