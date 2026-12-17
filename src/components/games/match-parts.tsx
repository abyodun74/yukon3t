"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { RotateCcw, Search, X } from "lucide-react";
import { getMatchSpaces, inviteToMatch, playAgain, searchMatchOpponents } from "@/app/actions/game-matches";
import { useGamesText } from "@/components/games/games-text";
import { format } from "@/lib/i18n/locales";
import type { MatchError, MatchGame, MatchPerson, MatchSpaceView, MatchView } from "@/lib/games/matches";

// Pieces every shared Games hub match screen uses (Four in a Row and Chess: four-matches.tsx, chess-matches.tsx): the
// list section, the invite flow (choose a shared Circle or Collab, then a member of it) and "Play again" on a finished
// game. The invite is for `game`; everything is decided on the server (actions/game-matches.ts). Their wording is the
// shared `games.four.together` area (nothing in it names a game).

const spaceKey = (space: MatchSpaceView) => `${space.kind}:${space.id}`;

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
  if (items.length === 0) return null;
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold">{title}</h2>
      <ul className="space-y-2">
        {items.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface p-3">
            {children(m)}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Choose a shared Circle or Collab, then a member of it to invite to a game of `game`. */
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

  const space = useMemo(() => spaces?.find((s) => spaceKey(s) === chosen) ?? null, [spaces, chosen]);

  useEffect(() => {
    if (!space) return;
    const id = ++search.current;
    const timer = window.setTimeout(() => {
      void searchMatchOpponents({ space: { kind: space.kind, id: space.id }, query: query.trim() || undefined }).then((res) => {
        if (id !== search.current) return;
        if (res.error) setError(errorText(res.error));
        else setPeople(res.people);
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [space, query, errorText]);

  const invite = async (person: MatchPerson) => {
    if (!space) return;
    setPending(true);
    setError(null);
    try {
      const res = await inviteToMatch({ game, space: { kind: space.kind, id: space.id }, inviteeId: person.id });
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
      {spaces === null ? (
        <p className="text-sm text-foreground-soft">{words.four.loading}</p>
      ) : spaces.length === 0 ? (
        <p className="text-sm">{tt.noSpaces}</p>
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
                placeholder={tt.search}
                className="min-h-11 w-full rounded-xl border border-line bg-surface py-2 pe-3 ps-9 text-base outline-none focus:border-accent"
              />
            </span>
          </label>
          {people === null ? (
            <p className="text-sm text-foreground-soft">{words.four.loading}</p>
          ) : people.length === 0 ? (
            <p className="text-sm text-foreground-soft">{tt.noPeople}</p>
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
 * Render it keyed by the game's id so nothing carries over from another game.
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

  const status =
    offer.state === "invitedByYou"
      ? format(tt.playAgainWaiting, { name })
      : offer.state === "invitedYou"
        ? format(tt.playAgainInvitedYou, { name })
        : offer.state === "started"
          ? format(tt.playAgainStarted, { name })
          : view.you === 1
            ? format(tt.playAgainThemFirst, { name })
            : tt.playAgainYouFirst;

  return (
    <div className="space-y-2">
      <p role="status" aria-live="polite" className="text-sm" dir="auto">
        {status}
      </p>
      <div className="flex flex-wrap gap-2">
        {offer.state === "available" && (
          <button type="button" disabled={pending} onClick={() => void ask()} className={playAgainPrimary}>
            <RotateCcw size={16} aria-hidden="true" />
            {tt.playAgain}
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
            {tt.playAgainOpen}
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
