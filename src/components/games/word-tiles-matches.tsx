"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Flag, UserPlus, Users } from "lucide-react";
import {
  cancelMatchInvite,
  getGameMatch,
  getGameMatches,
  playMatchMove,
  resignMatch,
  respondToMatchInvite,
} from "@/app/actions/game-matches";
import { getWordTilesGroup, getWordTilesGroups } from "@/app/actions/game-group-matches";
import { GroupInvitePanel, WordTilesGroupScreen, groupSummary } from "@/components/games/word-tiles-group";
import type { GroupMatchView } from "@/lib/games/word-tiles/group-match";
import { useGamesText } from "@/components/games/games-text";
import { WordTilesBoard } from "@/components/games/word-tiles-board";
import {
  WordTilesLegend,
  WordTilesTotals,
  WordTilesTurnList,
  describeTurn,
  lastPlacementSquares,
} from "@/components/games/word-tiles-panels";
import { InvitePanel, MatchSection, PlayAgainPanel, SeriesBar, primaryButton, secondaryButton, venueHeader, venueName } from "@/components/games/match-parts";
import { useUiText } from "@/components/ui-text";
import { useRealtimeEvent } from "@/lib/realtime-client";
import { REALTIME_CHANNELS } from "@/lib/realtime-channels";
import { format } from "@/lib/i18n/locales";
import type { MatchError, MatchPerson, MatchView, MoveRefusal } from "@/lib/games/matches";
import type { Dawg } from "@/lib/games/word-tiles/dawg";
import { loadWordTilesDictionary } from "@/lib/games/word-tiles/dictionary-client";
import {
  WORD_TILES_EN,
  boardFromPublicMoves,
  checkPlacementOn,
  formatMove,
  type Board,
  type WordTilesMove,
} from "@/lib/games/word-tiles/rules";

// Word Tiles with someone (Games hub Phase 6), on the shared-match infrastructure (actions/game-matches.ts,
// src/lib/games/matches.ts). The server is the referee and holds what is hidden: both racks and the bag's order (from
// the match's own secret). This screen gets only the view the server builds for this player (matches.ts
// buildMatchView -> word-tiles/match.ts): the public turns (a swap as its count), its OWN rack, the bag's count, the other
// rack's count and this game's two totals; after the end, both racks left. The invited person goes first. A turn is
// checked here first with the same rules and dictionary (so a word not in the list never leaves the device), then sent
// as one token under the turn count the board showed; a "stale" answer (a double tap, another device, the other
// player's turn landing first) reloads, and a refusal from the server says why and leaves the turn with the player. The
// other player's turns arrive through the realtime `game-matches:<me>` signal; no polling, no clock. Points are this
// game's only: nothing is added up or compared across games.
// Group games (3 or 4 players, word-tiles-group.tsx, actions/game-group-matches.ts) are listed here too, with their own
// "Start a group game" flow; a notification link (`openMatchId`) is looked up as a group game first, then as a
// two-player match.

type Mode =
  | { kind: "list" }
  | { kind: "invite" }
  | { kind: "match"; id: string }
  | { kind: "resolving"; id: string }
  | { kind: "groupInvite" }
  | { kind: "group"; id: string; initial: GroupMatchView | null };

const emptyBoard = (): Board => new Array(WORD_TILES_EN.layout.size ** 2).fill(null);

export function WordTilesMatches({ viewerId, openMatchId }: { viewerId: string; openMatchId: string | null }) {
  const { t: words, locale, dir } = useGamesText();
  const t = words.wordTiles;
  const wt = t.together;
  const tt = words.four.together;
  const { t: ui } = useUiText();
  const [mode, setMode] = useState<Mode>(openMatchId ? { kind: "resolving", id: openMatchId } : { kind: "list" });
  const [matches, setMatches] = useState<MatchView[] | null>(null);
  const [groups, setGroups] = useState<GroupMatchView[] | null>(null);
  const [match, setMatch] = useState<MatchView | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmResign, setConfirmResign] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [dictionary, setDictionary] = useState<Dawg | null>(null);
  const [dictionaryFailed, setDictionaryFailed] = useState(false);
  const flip = useRef(false);
  const shown = useRef<MatchView | null>(null);

  const announce = useCallback((text: string) => {
    flip.current = !flip.current;
    setAnnouncement(flip.current ? text : `${text} `);
  }, []);

  // The dictionary loads on this screen only; a failed load is retried with the button (a new attempt number).
  const [dictionaryAttempt, setDictionaryAttempt] = useState(0);
  const loadDictionary = useCallback(() => {
    setDictionaryFailed(false);
    setDictionaryAttempt((n) => n + 1);
  }, []);
  const wantsDictionary = mode.kind === "match" || mode.kind === "group";
  useEffect(() => {
    if (!wantsDictionary) return;
    let live = true;
    loadWordTilesDictionary("en").then(
      (d) => live && setDictionary(d),
      () => live && setDictionaryFailed(true),
    );
    return () => {
      live = false;
    };
  }, [wantsDictionary, dictionaryAttempt]);

  const nameOf = useCallback((person: MatchPerson) => person.name ?? person.username ?? ui.unknownName, [ui.unknownName]);
  const refusalText = useCallback(
    (refusal: MoveRefusal) => format(t.placeErrors[refusal.reason], { words: (refusal.words ?? []).join(", ") }),
    [t.placeErrors],
  );
  const errorText = useCallback(
    (code: MatchError | "other") => (code === "other" ? words.errors.other : code === "illegal_move" ? t.placeErrors.bad_token : tt.errors[code]),
    [t.placeErrors.bad_token, tt.errors, words.errors],
  );

  const resultText = useCallback(
    (view: MatchView) => {
      const name = nameOf(view.opponent);
      if (view.status === "DECLINED") return view.youInvited ? format(tt.status.declined, { name }) : tt.status.youDeclined;
      if (view.status === "CANCELLED") return tt.status.cancelled;
      if (view.status === "EXPIRED") return tt.status.expired;
      if (!view.result) return null;
      const { endReason, winner } = view.result;
      if (endReason === "FINAL_TALLY") return winner === "you" ? wt.result.you : format(wt.result.them, { name });
      if (endReason === "DRAW") return wt.result.draw;
      if (endReason === "RESIGNED") return winner === "you" ? format(tt.result.resignedThem, { name }) : format(tt.result.resignedYou, { name });
      if (endReason === "ABANDONED") return tt.result.abandoned;
      return tt.result.ended;
    },
    [nameOf, tt, wt.result],
  );

  const showMatch = useCallback(
    (next: MatchView) => {
      const before = shown.current;
      shown.current = next;
      setMatch(next);
      if (!before || before.id !== next.id || !next.wordTiles) return;
      if (next.moveCount > before.moveCount) {
        const last = next.wordTiles.turns.at(-1);
        if (last && last.by === "them") announce(`${describeTurn(last, t, locale, nameOf(next.opponent))} ${next.turn === "you" ? tt.yourTurn : ""}`.trim());
      }
      const result = resultText(next);
      if (result && result !== resultText(before)) announce(result);
    },
    [announce, locale, nameOf, resultText, t, tt.yourTurn],
  );

  const refreshList = useCallback(async () => {
    const [res, grp] = await Promise.all([getGameMatches({ game: "wordTiles" }), getWordTilesGroups()]);
    if (!res.error) setMatches(res.matches);
    if (!grp.error) setGroups(grp.groups);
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
    void getGameMatches({ game: "wordTiles" }).then((res) => {
      if (live && !res.error) setMatches(res.matches);
    });
    void getWordTilesGroups().then((res) => {
      if (live && !res.error) setGroups(res.groups);
    });
    return () => {
      live = false;
    };
  }, []);

  // A notification link: a group game if it is one, else a two-player match.
  useEffect(() => {
    if (mode.kind !== "resolving") return;
    let live = true;
    void getWordTilesGroup({ matchId: mode.id }).then(
      (res) => {
        if (!live) return;
        setMode(res.error ? { kind: "match", id: mode.id } : { kind: "group", id: mode.id, initial: res.group });
      },
      () => live && setMode({ kind: "match", id: mode.id }),
    );
    return () => {
      live = false;
    };
  }, [mode]);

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

  // The other player's turns, answers and resigns: a thin signal on this person's channel, then the actions re-read.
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

  const board = useMemo(() => (match?.wordTiles ? boardFromPublicMoves(WORD_TILES_EN, match.wordTiles.publicMoves) : null) ?? emptyBoard(), [match]);
  const lastSquares = useMemo(
    () => (match?.wordTiles ? lastPlacementSquares(match.wordTiles.turns, WORD_TILES_EN.layout.size) : new Set<number>()),
    [match],
  );

  /** One turn: checked here first (rules + dictionary), then sent; false (with a reason) when refused. */
  const send = async (move: WordTilesMove): Promise<boolean> => {
    if (!match?.wordTiles || pending || match.status !== "ACTIVE" || match.turn !== "you") return false;
    if (move.kind === "place" && dictionary) {
      const check = checkPlacementOn(WORD_TILES_EN, board, match.wordTiles.rack, move.tiles, dictionary);
      if (!check.ok) {
        const text = refusalText({ reason: check.error, words: check.badWords });
        setError(text);
        announce(text);
        return false;
      }
    }
    setPending(true);
    setError(null);
    try {
      const res = await playMatchMove({ matchId: match.id, move: formatMove(move), expectedMoveCount: match.moveCount });
      if (res.error) {
        const text = res.refusal ? refusalText(res.refusal) : errorText(res.error);
        setError(text);
        announce(text);
        if (res.error !== "rate_limited" && res.error !== "invalid" && res.error !== "illegal_move") await refreshMatch(match.id);
        return false;
      }
      const last = res.match.wordTiles?.turns.at(-1);
      if (last) announce(describeTurn(last, t, locale, null));
      showMatch(res.match);
      void refreshList();
      return true;
    } catch {
      setError(errorText("other"));
      return false;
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

  const openGroup = (id: string) => {
    setError(null);
    setNotice(null);
    setMode({ kind: "group", id, initial: null });
  };

  if (mode.kind === "resolving") {
    return <p className="text-sm text-foreground-soft">{t.loading}</p>;
  }

  if (mode.kind === "groupInvite") {
    return (
      <GroupInvitePanel
        onClose={() => setMode({ kind: "list" })}
        onCreated={(id) => {
          setNotice(words.wordTiles.group.sent);
          void refreshList();
          openGroup(id);
        }}
        onOpenExisting={openGroup}
        nameOf={nameOf}
      />
    );
  }

  if (mode.kind === "group") {
    return (
      <WordTilesGroupScreen
        key={mode.id}
        viewerId={viewerId}
        matchId={mode.id}
        initial={mode.initial}
        onBack={backToList}
        onChanged={() => void refreshList()}
        dictionary={dictionary}
        dictionaryFailed={dictionaryFailed}
        onRetryDictionary={loadDictionary}
      />
    );
  }

  if (mode.kind === "invite") {
    return (
      <div className="space-y-4">
        <InvitePanel
          game="wordTiles"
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
    const wtView = view?.wordTiles;
    return (
      <div lang={locale} dir={dir} className="space-y-4">
        <button type="button" onClick={backToList} className={secondaryButton}>
          <ArrowLeft size={16} aria-hidden="true" className="rtl:rotate-180" />
          {tt.back}
        </button>
        {!view || !wtView ? (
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
              <p className="text-sm">{view.you === 1 ? wt.youFirst : format(wt.themFirst, { name })}</p>
              <p className="text-sm font-medium">{t.englishOnly}</p>
              <WordTilesLegend />
            </div>
            <SeriesBar view={view} name={name} />
            <WordTilesTotals
              you={wtView.totals.you}
              them={wtView.totals.them}
              otherName={name}
              bagCount={wtView.bagCount}
              theirTiles={wtView.theirTileCount}
            />
            {view.status === "ACTIVE" && (
              <p className="text-base font-semibold" aria-hidden="true">
                {view.turn === "you" ? tt.yourTurn : format(tt.theirTurn, { name })}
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
            {dictionaryFailed && (
              <div className="flex flex-wrap items-center gap-2">
                <p role="alert" className="text-sm text-danger">
                  {t.wordsFailed}
                </p>
                <button type="button" onClick={loadDictionary} className="wt-tool">
                  {t.wordsRetry}
                </button>
              </div>
            )}
            <WordTilesBoard
              key={view.id}
              board={board}
              rack={wtView.rack}
              canPlay={view.status === "ACTIVE" && view.turn === "you"}
              busy={pending}
              dictionary={dictionary}
              lastSquares={lastSquares}
              bagCount={wtView.bagCount}
              onPlay={(tiles) => send({ kind: "place", tiles })}
              onExchange={(tiles) => send({ kind: "exchange", tiles })}
              onPass={() => send({ kind: "pass" })}
              announce={announce}
            />
            {result && (
              <div className="space-y-1 rounded-xl border border-line bg-surface p-3 text-sm">
                <p className="font-medium">{result}</p>
                {wtView.final && (
                  <p className="text-xs text-foreground-soft">
                    {wtView.final.end === "out" ? t.endOut : t.endStalled}{" "}
                    <span dir="auto">
                      {format(t.finalRacks, { you: wtView.final.yourRack || "-", other: name, them: wtView.final.theirRack || "-" })}
                    </span>
                  </p>
                )}
              </div>
            )}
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
            <WordTilesTurnList turns={wtView.turns} otherName={name} />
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
  const g = t.group;

  return (
    <div className="space-y-5">
      <p className="text-sm">{wt.intro}</p>
      <p className="text-sm font-medium">{t.englishOnly}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setMode({ kind: "invite" })} className={primaryButton}>
          <UserPlus size={16} aria-hidden="true" />
          {tt.newInvite}
        </button>
        <button type="button" onClick={() => setMode({ kind: "groupInvite" })} className={secondaryButton}>
          <Users size={16} aria-hidden="true" />
          {g.newGame}
        </button>
      </div>
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">{g.title}</h2>
        <p className="text-xs text-foreground-soft">{g.intro}</p>
        {groups && groups.length > 0 && (
          <ul className="space-y-2">
            {groups.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface p-3">
                <span className="text-sm" dir="auto">
                  {format(g.inSpace, { space: v.space.name })} · {groupSummary(words, v, nameOf)}
                </span>
                <button type="button" onClick={() => openGroup(v.id)} className={v.turn === "you" || v.yourStatus === "INVITED" ? primaryButton : secondaryButton}>
                  {tt.open}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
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
