"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { RotateCcw, Search, X } from "lucide-react";
import { getMatchSpaces, inviteToMatch, playAgain, searchMatchOpponents } from "@/app/actions/game-matches";
import { useGamesText } from "@/components/games/games-text";
import { useUiText } from "@/components/ui-text";
import { format } from "@/lib/i18n/locales";
import type { MatchError, MatchGame, MatchPerson, MatchSpaceView, MatchVenueView, MatchView } from "@/lib/games/matches";
import { GAME_DIFFICULTIES, type GameDifficulty } from "@/lib/games/progress";
import { TTT_VARIANTS } from "@/lib/games/tictactoe/rules";
import { BOWLING_MATCH_FORMATS, BOWLING_QUICK_THROWS, type BowlingMatchFormat } from "@/lib/games/bowling/format";

// Pieces every shared Games hub match screen uses (Four in a Row and Chess: four-matches.tsx, chess-matches.tsx): the
// list section, the invite flow (choose your connections or a shared Circle or Collab, then a person, and a single
// game or a best of three; for Tic-Tac-Toe also the level, which is its board: Phase E; for Bowling the format, a full
// game or a Quick game, which is always a single game) and "Play again" on a finished game ("Next game" inside a best of three, SeriesBar for its
// tally). The invite is for `game`; everything is decided on the server (actions/game-matches.ts). Their wording is the
// shared `games.four.together` area (nothing in it names a game).

const spaceKey = (space: MatchSpaceView) => `${space.kind}:${space.id}`;
/** The picker's fixed first option: your accepted connections, no Circle or Collab needed (Phase C). */
const CONNECTIONS_KEY = "CONNECTION";

/** Where a match is played, for its line: the Circle's or Collab's name, or the translated "Connections" label. */
export function venueName(space: MatchVenueView, tt: { spaceConnections: string }): string {
  return space.kind === "CONNECTION" ? tt.spaceConnections : space.name;
}

/** A match's header: "In <Circle or Collab>" as before, or its own phrase for a game between connections. */
export function venueHeader(space: MatchVenueView, tt: { inSpace: string; betweenConnections: string }): string {
  return space.kind === "CONNECTION" ? tt.betweenConnections : format(tt.inSpace, { space: space.name });
}

export const primaryButton =
  "inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-50";
export const secondaryButton =
  "inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-medium hover:border-accent hover:text-accent disabled:opacity-50";

export function MatchSection({
  title,
  items,
  children,
}: {
  title: string;
  items: MatchView[];
  children: (match: MatchView) => ReactNode;
}) {
  const { t: ui } = useUiText();
  if (items.length === 0) return null;
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold">{title}</h2>
      <ul className="space-y-2">
        {items.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface p-3">
            {children(m)}
            <SeriesBar view={m} name={m.opponent.name ?? m.opponent.username ?? ui.unknownName} compact />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * A best of three on one of its games (MatchView.series, worked out on the server; nothing shows for a single game):
 * before it starts, that it is a best of three and how it goes; then which game this is, how many games each of you
 * took so far in this series (a polite live region, read out as words, so a change is announced) and, once it is over,
 * a calm line saying how it ended. `compact` is the one line under a row of the games list (no live region).
 */
export function SeriesBar({ view, name, compact = false }: { view: MatchView; name: string; compact?: boolean }) {
  const { t: words } = useGamesText();
  const tt = words.four.together;
  const series = view.series;
  if (!series) return null;
  const invited = view.status === "INVITED";
  const tally = format(tt.seriesTally, { you: series.you, them: series.them, name });
  if (compact) {
    return (
      <p className="basis-full text-xs text-foreground-soft" dir="auto">
        {invited ? tt.bestOfThree : `${format(tt.seriesGame, { n: series.game })} · ${tally}`}
      </p>
    );
  }
  const outcome = !series.over
    ? null
    : series.outcome === "you"
      ? tt.seriesYou
      : series.outcome === "them"
        ? format(tt.seriesThem, { name })
        : series.outcome === "level"
          ? tt.seriesLevel
          : tt.seriesEnded;
  return (
    <div className="space-y-1 rounded-xl border border-line bg-surface p-3 text-sm">
      <p className="font-medium" dir="auto">
        {invited ? tt.bestOfThree : format(tt.seriesGame, { n: series.game })}
      </p>
      {invited ? (
        <p className="text-foreground-soft">{tt.seriesAbout}</p>
      ) : (
        <div role="status" aria-live="polite" className="space-y-1">
          <p className="text-base font-semibold tabular-nums" dir="auto">
            <span aria-hidden="true">{tally}</span>
            <span className="sr-only">{format(tt.seriesTallySpoken, { you: series.you, them: series.them, name })}</span>
          </p>
          {outcome && <p dir="auto">{outcome}</p>}
        </div>
      )}
    </div>
  );
}

/** The invite's length: a single game (the default, as before) or a best of three. */
type BestOf = 1 | 3;

/**
 * Choose your connections (the fixed first option) or a shared Circle or Collab, then a person to invite to a game of
 * `game`. The Circles and Collabs come from getMatchSpaces, unchanged; the connections option is added here. Tic-Tac-Toe
 * only (Phase E): the level, which is the board (TTT_VARIANTS), Expert by default (the board every match had before);
 * the invite always sends the chosen level. No other game has a level picker or sends one. Bowling only: the format,
 * Full game by default (the game every match had before) or Quick game (three throws each), always sent; a Quick game is
 * a single game, so its invite hides "How many games" and sends bestOf 1.
 */
export function InvitePanel({
  game,
  onClose,
  onInvited,
  onOpenExisting,
  nameOf,
  errorText,
}: {
  game: MatchGame;
  onClose: () => void;
  onInvited: (name: string) => void;
  onOpenExisting: (matchId: string) => void;
  nameOf: (person: MatchPerson) => string;
  errorText: (code: MatchError | "other") => string;
}) {
  const { t: words } = useGamesText();
  const tt = words.four.together;
  const [spaces, setSpaces] = useState<MatchSpaceView[] | null>(null);
  const [chosen, setChosen] = useState("");
  const [query, setQuery] = useState("");
  const [people, setPeople] = useState<MatchPerson[] | null>(null);
  const [bestOf, setBestOf] = useState<BestOf>(1);
  const [level, setLevel] = useState<GameDifficulty>("expert");
  const [bowlingFormat, setBowlingFormat] = useState<BowlingMatchFormat>("full");
  const quick = game === "bowling" && bowlingFormat === "quick";
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const search = useRef(0);

  useEffect(() => {
    let live = true;
    void getMatchSpaces().then((res) => {
      if (!live) return;
      if (res.error) setError(errorText(res.error));
      else setSpaces(res.spaces);
    });
    return () => {
      live = false;
    };
  }, [errorText]);

  const venue = useMemo(() => {
    if (chosen === CONNECTIONS_KEY) return { kind: "CONNECTION" } as const;
    const space = spaces?.find((s) => spaceKey(s) === chosen);
    return space ? { kind: space.kind, id: space.id } : null;
  }, [spaces, chosen]);

  useEffect(() => {
    if (!venue) return;
    const id = ++search.current;
    const timer = window.setTimeout(() => {
      void searchMatchOpponents({ space: venue, query: query.trim() || undefined }).then((res) => {
        if (id !== search.current) return;
        if (res.error) setError(errorText(res.error));
        else setPeople(res.people);
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [venue, query, errorText]);

  const invite = async (person: MatchPerson) => {
    if (!venue) return;
    setPending(true);
    setError(null);
    try {
      const res = await inviteToMatch({
        game,
        space: venue,
        inviteeId: person.id,
        bestOf: quick ? 1 : bestOf,
        ...(game === "ticTacToe" ? { level } : {}),
        ...(game === "bowling" ? { format: bowlingFormat } : {}),
      });
      if (!res.error) onInvited(nameOf(person));
      else if (res.error === "already_open" && res.matchId) onOpenExisting(res.matchId);
      else setError(errorText(res.error));
    } catch {
      setError(errorText("other"));
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="space-y-4 rounded-2xl border border-line bg-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{tt.newInvite}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={tt.close}
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-line hover:border-accent"
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      {game === "bowling" && (
        <fieldset className="space-y-1.5">
          <legend className="mb-1.5 text-sm font-medium">{words.bowling.together.formatLabel}</legend>
          <div className="flex flex-wrap gap-2">
            {BOWLING_MATCH_FORMATS.map((option) => (
              <label
                key={option}
                className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-2xl border border-line px-4 py-1.5 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent/10 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent"
              >
                <input
                  type="radio"
                  name="match-format"
                  value={option}
                  checked={bowlingFormat === option}
                  onChange={() => setBowlingFormat(option)}
                  className="h-4 w-4 shrink-0 accent-accent"
                />
                <span className="flex flex-col">
                  <span className={bowlingFormat === option ? "font-semibold" : undefined}>
                    {option === "quick" ? words.bowling.together.formatQuick : words.bowling.together.formatFull}
                  </span>
                  <span className="text-xs text-foreground-soft">
                    {option === "quick"
                      ? format(words.bowling.together.formatQuickAbout, { n: BOWLING_QUICK_THROWS })
                      : words.bowling.together.formatFullAbout}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {!quick && (
      <fieldset className="space-y-1.5">
        <legend className="mb-1.5 text-sm font-medium">{tt.lengthLabel}</legend>
        <div className="flex flex-wrap gap-2">
          {([1, 3] as const).map((length) => (
            <label
              key={length}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-line px-4 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent/10 has-[:checked]:font-semibold has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent"
            >
              <input
                type="radio"
                name="match-length"
                value={length}
                checked={bestOf === length}
                onChange={() => setBestOf(length)}
                className="h-4 w-4 shrink-0 accent-accent"
              />
              {length === 1 ? tt.singleGame : tt.bestOfThree}
            </label>
          ))}
        </div>
        {bestOf === 3 && <p className="text-xs text-foreground-soft">{tt.seriesAbout}</p>}
      </fieldset>
      )}
      {game === "ticTacToe" && (
        <fieldset className="space-y-1.5">
          <legend className="mb-1.5 text-sm font-medium">{words.levelLabel}</legend>
          <div className="flex flex-wrap gap-2">
            {GAME_DIFFICULTIES.map((option) => (
              <label
                key={option}
                className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-2xl border border-line px-4 py-1.5 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent/10 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent"
              >
                <input
                  type="radio"
                  name="match-level"
                  value={option}
                  checked={level === option}
                  onChange={() => setLevel(option)}
                  className="h-4 w-4 shrink-0 accent-accent"
                />
                <span className="flex flex-col">
                  <span className={level === option ? "font-semibold" : undefined}>{words.difficulties[option]}</span>
                  <span className="text-xs text-foreground-soft">
                    {format(words.ticTacToe.together.levelBoard, { size: TTT_VARIANTS[option].size, connect: TTT_VARIANTS[option].connect })}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {spaces === null ? (
        <p className="text-sm text-foreground-soft">{words.four.loading}</p>
      ) : (
        <label className="block space-y-1.5">
          <span className="block text-sm font-medium">{tt.spaceLabel}</span>
          <select
            value={chosen}
            onChange={(e) => {
              setChosen(e.target.value);
              setPeople(null);
            }}
            className="min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-base outline-none focus:border-accent"
          >
            <option value="">{tt.chooseVenue}</option>
            <option value={CONNECTIONS_KEY}>{tt.connectionsOption}</option>
            {spaces.map((s) => (
              <option key={spaceKey(s)} value={spaceKey(s)}>
                {format(s.kind === "CIRCLE" ? tt.spaceCircle : tt.spaceCollab, { name: s.name })}
              </option>
            ))}
          </select>
        </label>
      )}
      {venue && (
        <div className="space-y-2">
          <label className="block space-y-1.5">
            <span className="block text-sm font-medium">{tt.personLabel}</span>
            <span className="relative block">
              <Search size={16} aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-foreground-soft" />
              <input
                type="search"
                value={query}
                maxLength={60}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={venue.kind === "CONNECTION" ? tt.searchConnections : tt.search}
                className="min-h-11 w-full rounded-xl border border-line bg-surface py-2 pe-3 ps-9 text-base outline-none focus:border-accent"
              />
            </span>
          </label>
          {people === null ? (
            <p className="text-sm text-foreground-soft">{words.four.loading}</p>
          ) : people.length === 0 ? (
            <p className="text-sm text-foreground-soft">{venue.kind === "CONNECTION" && !query.trim() ? tt.noConnections : tt.noPeople}</p>
          ) : (
            <ul className="space-y-2">
              {people.map((person) => (
                <li key={person.id} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-sm" dir="auto">
                    {nameOf(person)}
                    {person.username && <span className="text-foreground-soft"> @{person.username}</span>}
                  </span>
                  <button type="button" disabled={pending} onClick={() => void invite(person)} className={primaryButton}>
                    {tt.invite}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </section>
  );
}

const playAgainPrimary =
  "inline-flex min-h-12 items-center gap-2 rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink disabled:opacity-50";
const playAgainSecondary =
  "inline-flex min-h-12 items-center gap-2 rounded-full border border-line px-5 text-sm font-medium hover:border-accent hover:text-accent disabled:opacity-50";

/**
 * "Play again" under a finished game (MatchView.playAgain, decided on the server; nothing shows while it is null, so a
 * game that ended without a result has none): start a new game with the same person, see that you're waiting for
 * them, take up their ask, or open the new game once it exists. `onOpen` is the screen's own way of opening a game.
 * Render it keyed by the game's id so nothing carries over from another game. In a best of three (offer.kind) the same
 * button is "Next game" while the series goes on (the next game starts at once) and "Another best of three" after it.
 */
export function PlayAgainPanel({
  view,
  name,
  onOpen,
  errorText,
}: {
  view: MatchView;
  name: string;
  onOpen: (matchId: string) => void;
  errorText: (code: MatchError | "other") => string;
}) {
  const { t: words } = useGamesText();
  const tt = words.four.together;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const offer = view.playAgain;
  if (!offer) return null;

  const ask = async () => {
    setPending(true);
    setError(null);
    try {
      const res = await playAgain({ matchId: view.id });
      if (!res.error) onOpen(res.matchId);
      else if (res.error === "already_open" && res.matchId) onOpen(res.matchId);
      else setError(errorText(res.error));
    } catch {
      setError(errorText("other"));
    } finally {
      setPending(false);
    }
  };

  // Inside a best of three that goes on, the button starts the next game (kind "game"); after it, a new best of three.
  const nextGame = offer.kind === "game";
  const status =
    offer.state === "invitedByYou"
      ? format(tt.playAgainWaiting, { name })
      : offer.state === "invitedYou"
        ? format(tt.playAgainInvitedYou, { name })
        : offer.state === "started"
          ? nextGame
            ? tt.seriesNextStarted
            : format(tt.playAgainStarted, { name })
          : view.you === 1
            ? format(nextGame ? tt.seriesNextThemFirst : tt.playAgainThemFirst, { name })
            : nextGame
              ? tt.seriesNextYouFirst
              : tt.playAgainYouFirst;
  const askLabel = nextGame ? tt.seriesNext : offer.kind === "series" ? tt.seriesAgain : tt.playAgain;

  return (
    <div className="space-y-2">
      <p role="status" aria-live="polite" className="text-sm" dir="auto">
        {status}
      </p>
      <div className="flex flex-wrap gap-2">
        {offer.state === "available" && (
          <button type="button" disabled={pending} onClick={() => void ask()} className={playAgainPrimary}>
            <RotateCcw size={16} aria-hidden="true" />
            {askLabel}
          </button>
        )}
        {offer.state === "invitedYou" && (
          <button type="button" disabled={pending} onClick={() => void ask()} className={playAgainPrimary}>
            {tt.accept}
          </button>
        )}
        {offer.state === "invitedByYou" && offer.matchId && (
          <button type="button" onClick={() => onOpen(offer.matchId!)} className={playAgainSecondary}>
            {tt.open}
          </button>
        )}
        {offer.state === "started" && offer.matchId && (
          <button type="button" onClick={() => onOpen(offer.matchId!)} className={playAgainPrimary}>
            {nextGame ? tt.seriesNextOpen : tt.playAgainOpen}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
