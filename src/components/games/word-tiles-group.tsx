"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Flag, Search, X } from "lucide-react";
import {
  cancelWordTilesGroup,
  createWordTilesGroup,
  getWordTilesGroup,
  leaveWordTilesGroup,
  playWordTilesGroupTurn,
  respondToWordTilesGroup,
  startWordTilesGroup,
  type GroupMatchError,
} from "@/app/actions/game-group-matches";
import { getMatchSpaces, searchMatchOpponents } from "@/app/actions/game-matches";
import { useGamesText } from "@/components/games/games-text";
import { WordTilesBoard } from "@/components/games/word-tiles-board";
import { WordTilesLegend } from "@/components/games/word-tiles-panels";
import { primaryButton, secondaryButton } from "@/components/games/match-parts";
import { useUiText } from "@/components/ui-text";
import { useRealtimeEvent } from "@/lib/realtime-client";
import { REALTIME_CHANNELS } from "@/lib/realtime-channels";
import { format, plural } from "@/lib/i18n/locales";
import type { MatchPerson, MatchSpaceView, MoveRefusal } from "@/lib/games/matches";
import type { Dawg } from "@/lib/games/word-tiles/dawg";
import { boardFromGroupPublicMoves } from "@/lib/games/word-tiles/group";
import {
  GROUP_MAX_INVITEES,
  GROUP_MIN_INVITEES,
  type GroupMatchView,
  type GroupPersonView,
  type GroupPublicTurn,
} from "@/lib/games/word-tiles/group-match";
import { WORD_TILES_EN, checkPlacementOn, formatMove, type Board, type WordTilesMove } from "@/lib/games/word-tiles/rules";

// Word Tiles group games (3 or 4 players in one Circle or Collab; server: actions/game-group-matches.ts). Two pieces:
// - GroupInvitePanel: choose a shared Circle or Collab, then 2 or 3 of its members (native checkboxes, 44px rows), and
//   send the invites. Everything is decided on the server.
// - WordTilesGroupScreen: one group game. In the lobby: who is in, who hasn't answered or said not now, Accept / Not now
//   for an invitee, Start (host, 3+ in) and Cancel. Once started: the "Players" list (at most 4 rows, in turn order,
//   each with its tile COUNT and this game's points, "playing now" said in words, not colour), the shared board
//   (word-tiles-board.tsx) with THIS player's own rack only, a polite live region that says each other player's turn in
//   plain language ("Bola played CAT for 5 points.", "Chidi left the game."), the turn list, Leave with a confirmation,
//   and at the end every rack left and who took the game (joint winners named together). Other players' turns arrive
//   through the realtime `game-matches:<me>` signal; no polling, no clock. Points are this game's only.

const emptyBoard = (): Board => new Array(WORD_TILES_EN.layout.size ** 2).fill(null);

/** The squares of the most recent placement (marked on the board). */
function lastPlacedSquares(turns: readonly GroupPublicTurn[]): Set<number> {
  const n = WORD_TILES_EN.layout.size;
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i];
    if (turn.kind === "place") return new Set(turn.tiles.map((p) => p.row * n + p.col));
  }
  return new Set<number>();
}
const spaceKey = (space: MatchSpaceView) => `${space.kind}:${space.id}`;

type GamesWords = ReturnType<typeof useGamesText>["t"];

/** The words for an error code from a group action. */
export function groupErrorText(words: GamesWords, code: GroupMatchError | "other"): string {
  const g = words.wordTiles.group.errors;
  if (code === "other") return words.errors.other;
  if (code === "not_enough" || code === "not_host" || code === "already_open" || code === "too_many_invites" || code === "unavailable") return g[code];
  if (code === "illegal_move") return words.wordTiles.placeErrors.bad_token;
  return words.four.together.errors[code];
}

/** The line a list shows for a group game. */
export function groupSummary(words: GamesWords, view: GroupMatchView, nameOf: (p: { id: string; name: string | null; username: string | null }) => string) {
  const g = words.wordTiles.group;
  const tt = words.four.together;
  const host = view.players.find((p) => p.host);
  if (view.status === "INVITED") {
    return view.yourStatus === "INVITED" && host ? format(g.invitedYou, { name: nameOf(host), space: view.space.name }) : g.waitingAnswers;
  }
  if (view.status === "ACTIVE") {
    if (view.turn === "you") return tt.yourTurn;
    if (view.yourStatus === "OUT") return g.youLeft;
    const on = view.wordTiles?.toMove ?? null;
    const p = view.players.find((x) => x.seat === on);
    return p ? format(tt.theirTurn, { name: nameOf(p) }) : "";
  }
  return groupResultText(words, view, nameOf) ?? "";
}

export function groupResultText(words: GamesWords, view: GroupMatchView, nameOf: (p: { id: string; name: string | null; username: string | null }) => string) {
  const g = words.wordTiles.group;
  if (view.status === "EXPIRED") return g.notStarted;
  if (view.status === "CANCELLED") return g.cancelled;
  if (view.status === "DECLINED") return g.youDeclined;
  if (!view.result) return view.yourStatus === "DECLINED" ? g.youDeclined : null;
  const { endReason, winners } = view.result;
  if (endReason === "ENDED" || winners.length === 0) return words.four.together.result.ended;
  const bySeat = (seat: number) => view.players.find((p) => p.seat === seat);
  const youWon = view.yourSeat !== null && winners.includes(view.yourSeat);
  const others = winners.filter((s) => s !== view.yourSeat).map((s) => bySeat(s)).filter((p): p is GroupPersonView => !!p).map(nameOf);
  if (endReason === "RESIGNED") return youWon ? g.result.lastYou : format(g.result.lastThem, { name: others[0] ?? "" });
  if (winners.length > 1) return youWon ? format(g.result.jointYou, { names: others.join(", ") }) : format(g.result.joint, { names: others.join(", ") });
  return youWon ? g.result.you : format(g.result.them, { name: others[0] ?? "" });
}

/** Choose a shared Circle or Collab, then 2 or 3 of its members, and invite them to one group game. */
export function GroupInvitePanel({
  onClose,
  onCreated,
  onOpenExisting,
  nameOf,
}: {
  onClose: () => void;
  onCreated: (matchId: string) => void;
  onOpenExisting: (matchId: string) => void;
  nameOf: (person: MatchPerson) => string;
}) {
  const { t: words, locale } = useGamesText();
  const g = words.wordTiles.group;
  const tt = words.four.together;
  const [spaces, setSpaces] = useState<MatchSpaceView[] | null>(null);
  const [chosen, setChosen] = useState("");
  const [query, setQuery] = useState("");
  const [people, setPeople] = useState<MatchPerson[] | null>(null);
  const [picked, setPicked] = useState<MatchPerson[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const search = useRef(0);

  useEffect(() => {
    let live = true;
    void getMatchSpaces().then((res) => {
      if (!live) return;
      if (res.error) setError(groupErrorText(words, res.error));
      else setSpaces(res.spaces);
    });
    return () => {
      live = false;
    };
  }, [words]);

  const space = useMemo(() => spaces?.find((s) => spaceKey(s) === chosen) ?? null, [spaces, chosen]);

  useEffect(() => {
    if (!space) return;
    const id = ++search.current;
    const timer = window.setTimeout(() => {
      void searchMatchOpponents({ space: { kind: space.kind, id: space.id }, query: query.trim() || undefined }).then((res) => {
        if (id !== search.current) return;
        if (res.error) setError(groupErrorText(words, res.error));
        else setPeople(res.people);
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [space, query, words]);

  const toggle = (person: MatchPerson) => {
    setError(null);
    setPicked((now) =>
      now.some((p) => p.id === person.id) ? now.filter((p) => p.id !== person.id) : now.length >= GROUP_MAX_INVITEES ? now : [...now, person],
    );
  };

  const send = async () => {
    if (!space) return;
    if (picked.length < GROUP_MIN_INVITEES || picked.length > GROUP_MAX_INVITEES) {
      setError(g.errors.pick);
      return;
    }
    setPending(true);
    setError(null);
    try {
      const res = await createWordTilesGroup({ space: { kind: space.kind, id: space.id }, inviteeIds: picked.map((p) => p.id) });
      if (!res.error) onCreated(res.matchId);
      else if (res.error === "already_open" && res.matchId) onOpenExisting(res.matchId);
      // One neutral sentence whether someone isn't a member, isn't active or has a block with the host.
      else setError(res.error === "unavailable" ? g.errors.inviteUnavailable : groupErrorText(words, res.error));
    } catch {
      setError(groupErrorText(words, "other"));
    } finally {
      setPending(false);
    }
  };

  // The chosen people stay listed (and can be unticked) even when a search no longer shows them.
  const shown = [...picked, ...(people ?? []).filter((p) => !picked.some((x) => x.id === p.id))];

  return (
    <section className="space-y-4 rounded-2xl border border-line bg-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{g.newGame}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={tt.close}
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-line hover:border-accent"
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      {spaces === null ? (
        <p className="text-sm text-foreground-soft">{words.four.loading}</p>
      ) : spaces.length === 0 ? (
        <p className="text-sm">{tt.noSpaces}</p>
      ) : (
        <label className="block space-y-1.5">
          <span className="block text-sm font-medium">{g.spaceLabel}</span>
          <select
            value={chosen}
            onChange={(e) => {
              setChosen(e.target.value);
              setPeople(null);
              setPicked([]);
            }}
            className="min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-base outline-none focus:border-accent"
          >
            <option value="">{tt.chooseSpace}</option>
            {spaces.map((s) => (
              <option key={spaceKey(s)} value={spaceKey(s)}>
                {format(s.kind === "CIRCLE" ? tt.spaceCircle : tt.spaceCollab, { name: s.name })}
              </option>
            ))}
          </select>
        </label>
      )}
      {space && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{g.pickTitle}</legend>
          <p className="text-xs text-foreground-soft">{g.pickHint}</p>
          <label className="block">
            <span className="sr-only">{tt.search}</span>
            <span className="relative block">
              <Search size={16} aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-foreground-soft" />
              <input
                type="search"
                value={query}
                maxLength={60}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={tt.search}
                className="min-h-11 w-full rounded-xl border border-line bg-surface py-2 pe-3 ps-9 text-base outline-none focus:border-accent"
              />
            </span>
          </label>
          {people === null && picked.length === 0 ? (
            <p className="text-sm text-foreground-soft">{words.four.loading}</p>
          ) : shown.length === 0 ? (
            <p className="text-sm text-foreground-soft">{tt.noPeople}</p>
          ) : (
            <ul className="space-y-1">
              {shown.map((person) => {
                const on = picked.some((p) => p.id === person.id);
                const full = !on && picked.length >= GROUP_MAX_INVITEES;
                return (
                  <li key={person.id}>
                    <label
                      className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${
                        full ? "opacity-50" : "hover:bg-accent-soft"
                      }`}
                    >
                      <input type="checkbox" checked={on} disabled={full} onChange={() => toggle(person)} className="size-5 shrink-0 accent-[var(--color-accent)]" />
                      <span className="min-w-0 truncate text-sm" dir="auto">
                        {nameOf(person)}
                        {person.username && <span className="text-foreground-soft"> @{person.username}</span>}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="text-sm" aria-live="polite">
            {format(plural(locale, g.chosen, picked.length), {})}
          </p>
          <button type="button" disabled={pending || picked.length < GROUP_MIN_INVITEES} onClick={() => void send()} className={primaryButton}>
            {g.send}
          </button>
        </fieldset>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </section>
  );
}

/** One player's row in the Players list: seat, name, (you / host), and either the lobby status or tiles + points. */
function PlayerRow({ person, view }: { person: GroupPersonView; view: GroupMatchView }) {
  const { t: words, locale } = useGamesText();
  const { t: ui } = useUiText();
  const g = words.wordTiles.group;
  const name = person.name ?? person.username ?? ui.unknownName;
  const wt = view.wordTiles;
  const seat = person.seat;
  const onTurn = view.status === "ACTIVE" && wt && seat !== null && wt.toMove === seat;
  const tags = [person.you ? g.you : null, person.host ? g.host : null].filter(Boolean).join(", ");
  const detail =
    wt && seat !== null
      ? wt.out[seat]
        ? g.status.OUT
        : [format(plural(locale, g.tiles, wt.tileCounts[seat]), {}), format(plural(locale, g.points, wt.totals[seat]), {})].join(" · ")
      : g.status[person.status];
  return (
    <li
      className={`flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded-xl border px-3 py-1.5 text-sm ${
        onTurn ? "border-accent bg-accent-soft" : "border-line bg-surface"
      }`}
    >
      <span className="min-w-0 truncate">
        {seat !== null && <span className="tabular-nums">{seat + 1}. </span>}
        <span dir="auto" className="font-medium">
          {name}
        </span>
        {tags && <span className="text-foreground-soft"> ({tags})</span>}
      </span>
      <span className="text-foreground-soft">
        {detail}
        {onTurn && <b className="ms-1 text-foreground">· {g.playingNow}</b>}
      </span>
    </li>
  );
}

/** Words for one public turn by `who` (a name or "You"). */
function turnText(words: GamesWords, locale: Parameters<typeof plural>[0], turn: GroupPublicTurn, who: string): string {
  const t = words.wordTiles;
  if (turn.kind === "place") return format(plural(locale, t.turn.place, turn.points), { who, words: turn.words.join(", ") });
  if (turn.kind === "exchange") return format(plural(locale, t.turn.exchange, turn.count), { who });
  if (turn.kind === "leave") return format(t.group.turnLeft, { who });
  return format(t.turn.pass, { who });
}

/** The live-region sentence for another player's turn. */
function announceTurn(words: GamesWords, locale: Parameters<typeof plural>[0], turn: GroupPublicTurn, name: string): string {
  const t = words.wordTiles;
  if (turn.kind === "place") return format(plural(locale, t.announce.them, turn.points), { words: turn.words.join(", "), name });
  if (turn.kind === "exchange") return format(plural(locale, t.announce.themSwap, turn.count), { name });
  if (turn.kind === "leave") return format(t.group.announceLeft, { name });
  return format(t.announce.themPass, { name });
}

export function WordTilesGroupScreen({
  viewerId,
  matchId,
  onBack,
  onChanged,
  dictionary,
  dictionaryFailed,
  onRetryDictionary,
  initial,
}: {
  viewerId: string;
  matchId: string;
  onBack: () => void;
  onChanged: () => void;
  dictionary: Dawg | null;
  dictionaryFailed: boolean;
  onRetryDictionary: () => void;
  /** A view already loaded (skips the first read). */
  initial?: GroupMatchView | null;
}) {
  const { t: words, locale, dir } = useGamesText();
  const { t: ui } = useUiText();
  const t = words.wordTiles;
  const g = t.group;
  const tt = words.four.together;
  const [view, setView] = useState<GroupMatchView | null>(initial ?? null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"leave" | "cancel" | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const flip = useRef(false);
  const shown = useRef<GroupMatchView | null>(initial ?? null);

  const announce = useCallback((text: string) => {
    flip.current = !flip.current;
    setAnnouncement(flip.current ? text : `${text} `);
  }, []);
  const nameOf = useCallback((p: { name: string | null; username: string | null }) => p.name ?? p.username ?? ui.unknownName, [ui.unknownName]);
  const nameAt = useCallback(
    (v: GroupMatchView, seat: number) => {
      const p = v.players.find((x) => x.seat === seat);
      return p ? (p.you ? t.you : nameOf(p)) : "";
    },
    [nameOf, t.you],
  );

  const show = useCallback(
    (next: GroupMatchView) => {
      const before = shown.current;
      shown.current = next;
      setView(next);
      if (!before || before.id !== next.id) return;
      if (before.status === "INVITED" && next.status === "ACTIVE" && next.wordTiles) {
        announce(next.turn === "you" ? g.announceYouFirst : format(g.announceStarted, { name: nameAt(next, next.wordTiles.toMove ?? 0) }));
        return;
      }
      if (next.wordTiles && before.wordTiles && next.wordTiles.turns.length > before.wordTiles.turns.length) {
        const fresh = next.wordTiles.turns.slice(before.wordTiles.turns.length).filter((turn) => turn.seat !== next.yourSeat);
        const lines = fresh.map((turn) => {
          const p = next.players.find((x) => x.seat === turn.seat);
          return announceTurn(words, locale, turn, p ? nameOf(p) : "");
        });
        if (next.turn === "you") lines.push(tt.yourTurn);
        if (lines.length > 0) announce(lines.join(" "));
      }
      const result = groupResultText(words, next, nameOf);
      if (result && result !== groupResultText(words, before, nameOf)) announce(result);
    },
    [announce, g.announceStarted, g.announceYouFirst, locale, nameAt, nameOf, tt.yourTurn, words],
  );

  const refresh = useCallback(async () => {
    const res = await getWordTilesGroup({ matchId });
    if (res.error) setError(groupErrorText(words, res.error));
    else show(res.group);
  }, [matchId, show, words]);

  useEffect(() => {
    if (initial) return;
    let live = true;
    void getWordTilesGroup({ matchId }).then((res) => {
      if (!live) return;
      if (res.error) setError(groupErrorText(words, res.error));
      else show(res.group);
    });
    return () => {
      live = false;
    };
  }, [initial, matchId, show, words]);

  // Everyone else's turns, answers and leaves: the thin signal on this person's channel, then one re-read.
  useRealtimeEvent(REALTIME_CHANNELS.gameMatches(viewerId), "changed", refresh);

  const run = async (fn: () => Promise<{ error: GroupMatchError | null; group?: GroupMatchView; refusal?: MoveRefusal }>) => {
    setPending(true);
    setError(null);
    try {
      const res = await fn();
      if (res.error) {
        const text = res.refusal
          ? format(t.placeErrors[res.refusal.reason], { words: (res.refusal.words ?? []).join(", ") })
          : groupErrorText(words, res.error);
        setError(text);
        announce(text);
        if (res.error !== "rate_limited" && res.error !== "invalid" && res.error !== "illegal_move") await refresh();
        return false;
      }
      if (res.group) show(res.group);
      else await refresh();
      onChanged();
      return true;
    } catch {
      setError(groupErrorText(words, "other"));
      return false;
    } finally {
      setPending(false);
      setConfirm(null);
    }
  };

  const wt = view?.wordTiles ?? null;
  // The React compiler memoizes these per view (manual useMemo on a value derived from state can't be preserved).
  const board = (wt ? boardFromGroupPublicMoves(WORD_TILES_EN, wt.publicMoves) : null) ?? emptyBoard();
  const lastSquares = lastPlacedSquares(wt?.turns ?? []);

  /** One turn: checked here first (rules + word list), then sent under the move count this board shows. */
  const send = async (move: WordTilesMove): Promise<boolean> => {
    if (!view || !wt || pending || view.status !== "ACTIVE" || view.turn !== "you") return false;
    if (move.kind === "place" && dictionary) {
      const check = checkPlacementOn(WORD_TILES_EN, board, wt.rack, move.tiles, dictionary);
      if (!check.ok) {
        const text = format(t.placeErrors[check.error], { words: (check.badWords ?? []).join(", ") });
        setError(text);
        announce(text);
        return false;
      }
    }
    return run(() => playWordTilesGroupTurn({ matchId: view.id, move: formatMove(move), expectedMoveCount: view.moveCount }));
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

  const back = (
    <button type="button" onClick={onBack} className={secondaryButton}>
      <ArrowLeft size={16} aria-hidden="true" className="rtl:rotate-180" />
      {tt.back}
    </button>
  );

  if (!view) {
    return (
      <div lang={locale} dir={dir} className="space-y-4">
        {back}
        <p className="text-sm text-foreground-soft">{t.loading}</p>
        {status}
      </div>
    );
  }

  const result = groupResultText(words, view, nameOf);
  const accepted = view.players.filter((p) => p.status === "ACCEPTED").length;
  const listed = view.wordTiles ? view.players.filter((p) => p.seat !== null) : view.players;
  const onTurnSeat = wt?.toMove ?? null;

  return (
    <div lang={locale} dir={dir} className="space-y-4">
      {back}
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">
          <span dir="auto">{format(g.inSpace, { space: view.space.name })}</span>
        </h2>
        <p className="text-sm font-medium">{t.englishOnly}</p>
        {wt && <p className="text-xs text-foreground-soft">{g.orderNote}</p>}
      </div>

      <section className="space-y-1.5" aria-labelledby={`wt-group-players-${view.id}`}>
        <h3 id={`wt-group-players-${view.id}`} className="text-sm font-semibold">
          {g.players}
        </h3>
        <ul className="space-y-1">
          {listed.slice(0, 4).map((p) => (
            <PlayerRow key={p.id} person={p} view={view} />
          ))}
        </ul>
        {wt && <p className="text-xs text-foreground-soft">{format(plural(locale, t.bagCount, wt.bagCount), {})}</p>}
      </section>

      {view.status === "INVITED" && (
        <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
          <p className="text-sm">{g.waitingAnswers}</p>
          {view.yourStatus === "INVITED" && (
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={pending} onClick={() => void run(() => respondToWordTilesGroup({ matchId: view.id, accept: true }))} className={primaryButton}>
                {tt.accept}
              </button>
              <button type="button" disabled={pending} onClick={() => void run(() => respondToWordTilesGroup({ matchId: view.id, accept: false }))} className={secondaryButton}>
                {tt.decline}
              </button>
            </div>
          )}
          {view.youAreHost && (
            <>
              <p className="text-sm">{view.canStart ? format(plural(locale, g.canStart, accepted), {}) : g.needThree}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={pending || !view.canStart} onClick={() => void run(() => startWordTilesGroup({ matchId: view.id }))} className={primaryButton}>
                  {g.start}
                </button>
                {confirm === "cancel" ? null : (
                  <button type="button" disabled={pending} onClick={() => setConfirm("cancel")} className={secondaryButton}>
                    {g.cancel}
                  </button>
                )}
              </div>
              {confirm === "cancel" && (
                <div className="space-y-2">
                  <p className="text-sm">{g.cancelConfirm}</p>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={pending} onClick={() => void run(() => cancelWordTilesGroup({ matchId: view.id }))} className={primaryButton}>
                      {g.cancelYes}
                    </button>
                    <button type="button" onClick={() => setConfirm(null)} className={secondaryButton}>
                      {g.keepIt}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
          {!view.youAreHost && view.yourStatus === "ACCEPTED" && (
            <button type="button" disabled={pending} onClick={() => void run(() => leaveWordTilesGroup({ matchId: view.id }))} className={secondaryButton}>
              {g.stepOut}
            </button>
          )}
        </div>
      )}

      {wt && (
        <>
          <WordTilesLegend />
          {view.status === "ACTIVE" && (
            <p className="text-base font-semibold">
              {view.turn === "you"
                ? tt.yourTurn
                : view.yourStatus === "OUT"
                  ? g.youLeft
                  : onTurnSeat !== null
                    ? format(tt.theirTurn, { name: nameAt(view, onTurnSeat) })
                    : null}
            </p>
          )}
          {dictionaryFailed && (
            <div className="flex flex-wrap items-center gap-2">
              <p role="alert" className="text-sm text-danger">
                {t.wordsFailed}
              </p>
              <button type="button" onClick={onRetryDictionary} className="wt-tool">
                {t.wordsRetry}
              </button>
            </div>
          )}
          <WordTilesBoard
            key={view.id}
            board={board}
            rack={wt.rack}
            canPlay={view.status === "ACTIVE" && view.turn === "you"}
            busy={pending}
            dictionary={dictionary}
            lastSquares={lastSquares}
            bagCount={wt.bagCount}
            onPlay={(tiles) => send({ kind: "place", tiles })}
            onExchange={(tiles) => send({ kind: "exchange", tiles })}
            onPass={() => send({ kind: "pass" })}
            announce={announce}
          />
        </>
      )}

      {result && (
        <div className="space-y-1 rounded-xl border border-line bg-surface p-3 text-sm">
          <p className="font-medium">{result}</p>
          {wt?.final && wt.final.end !== "last" && (
            <>
              <p className="text-xs text-foreground-soft">{wt.final.end === "out" ? g.endOut : g.endStalled}</p>
              <p className="text-xs text-foreground-soft">
                {g.finalRacks}:{" "}
                {view.players
                  .filter((p) => p.seat !== null)
                  .map((p) => `${p.you ? t.you : nameOf(p)} ${wt.final!.racks[p.seat!] || g.noTiles}`)
                  .join(" · ")}
              </p>
            </>
          )}
        </div>
      )}

      {view.status === "ACTIVE" && view.turn === "them" && <p className="text-xs text-foreground-soft">{tt.waitingNote}</p>}
      {view.status === "ACTIVE" && view.yourStatus === "ACCEPTED" && view.yourSeat !== null && wt && !wt.out[view.yourSeat] &&
        (confirm === "leave" ? (
          <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
            <p className="text-sm">{g.leaveConfirm}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={pending} onClick={() => void run(() => leaveWordTilesGroup({ matchId: view.id }))} className={primaryButton}>
                {g.leaveYes}
              </button>
              <button type="button" onClick={() => setConfirm(null)} className={secondaryButton}>
                {t.keepPlaying}
              </button>
            </div>
          </div>
        ) : (
          <button type="button" disabled={pending} onClick={() => setConfirm("leave")} className={secondaryButton}>
            <Flag size={16} aria-hidden="true" />
            {g.leave}
          </button>
        ))}

      {wt && (
        <section className="space-y-1.5">
          <h3 className="text-sm font-semibold">{t.turnsTitle}</h3>
          {wt.turns.length === 0 ? (
            <p className="text-sm text-foreground-soft">{t.turnsNone}</p>
          ) : (
            <ol className="space-y-1 text-sm">
              {wt.turns
                .map((turn, i) => ({ turn, i }))
                .reverse()
                .slice(0, 12)
                .map(({ turn, i }) => (
                  <li key={i} dir="auto" className="rounded-lg bg-surface px-2 py-1">
                    {turnText(words, locale, turn, nameAt(view, turn.seat))}
                  </li>
                ))}
            </ol>
          )}
        </section>
      )}
      {status}
    </div>
  );
}
