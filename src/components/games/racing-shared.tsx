"use client";

import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { Flag, Trash2 } from "lucide-react";
import { deleteGhost, getGhostSpaces, listSharedGhosts, loadGhostRace, type GhostError } from "@/app/actions/game-ghosts";
import { useGamesText } from "@/components/games/games-text";
import { RacingStage, type RaceResult } from "@/components/games/racing-stage";
import { RacingShare } from "@/components/games/racing-share";
import { CONNECTIONS_KEY, settleVenueChoice, spaceChoiceKey, venueOfChoice } from "@/components/games/racing-venue";
import { raceSentence, raceTitle } from "@/components/games/racing-text";
import { format } from "@/lib/i18n/locales";
import type { MatchSpaceView } from "@/lib/games/matches";
import type { GhostRace, GhostView, MyGhostView } from "@/lib/games/ghosts-data";
import { decodeInputs } from "@/lib/games/racing/inputs";
import { GHOST_LOOK, type CarLook } from "@/lib/games/racing/palette";
import { getTrack } from "@/lib/games/racing/tracks";

// Racing members' shared ghosts (Ghost Racing, Games hub Phase 8; actions/game-ghosts.ts). Pick your connections (the
// fixed first option: runs you and your accepted connections shared with connections) or one of your Circles or Collabs,
// then a run someone there shared (listed by whose and which track, never by time), and race it: the run is
// replayed on this device as the see-through ghost, nothing is live and nobody is told. Who got to the line first in that
// one race is shown here only, from the two finish times; nothing is stored, totalled or ranked, and it never opens a
// level. Every track is open here whatever your solo levels. Your own finished run can then be shared with your connections
// or to a space (replacing your earlier one there on that track), and "Runs you've shared" lists yours with Delete.

type Props = { car: CarLook; reducedMotion: boolean; announce: (text: string) => void };

type Race = { ghost: GhostRace; dealId: string; ticket: string };

export function RacingShared({ car, reducedMotion, announce }: Props) {
  const { t: words, locale } = useGamesText();
  const t = words.racing;
  const ts = t.share;
  const [spaces, setSpaces] = useState<MatchSpaceView[] | null>(null);
  const [mine, setMine] = useState<MyGhostView[]>([]);
  const [space, setSpace] = useState("");
  const [ghosts, setGhosts] = useState<GhostView[] | null>(null);
  const [race, setRace] = useState<Race | null>(null);
  const [result, setResult] = useState<RaceResult | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [autoThrottle, setAutoThrottle] = useState(true);
  const selectId = useId();

  const errorOf = useCallback((code: GhostError) => ts.errors[code] ?? ts.errors.invalid, [ts.errors]);

  const applySpaces = useCallback(
    (res: Awaited<ReturnType<typeof getGhostSpaces>>) => {
      if (res.error) {
        setError(errorOf(res.error));
        setSpaces([]);
        setSpace((current) => settleVenueChoice(current, []));
        return;
      }
      setSpaces(res.spaces);
      setMine(res.mine);
      // A Circle or Collab that has gone since (left, deleted, hidden by a block) falls back to "Your connections".
      setSpace((current) => settleVenueChoice(current, res.spaces));
    },
    [errorOf],
  );
  const refreshSpaces = useCallback(async () => {
    try {
      applySpaces(await getGhostSpaces());
    } catch {
      setError(words.errors.other);
    }
  }, [applySpaces, words.errors.other]);

  useEffect(() => {
    // Loaded once when this mode opens (a Server Action, answered asynchronously).
    let cancelled = false;
    getGhostSpaces()
      .then((res) => !cancelled && applySpaces(res))
      .catch(() => !cancelled && setError(words.errors.other));
    return () => {
      cancelled = true;
    };
  }, [applySpaces, words.errors.other]);

  const venue = useMemo(() => (spaces === null ? null : venueOfChoice(space, spaces)), [spaces, space]);

  useEffect(() => {
    if (!venue) return;
    let cancelled = false;
    listSharedGhosts({ space: venue })
      .then((res) => {
        if (cancelled) return;
        if (res.error) {
          setError(errorOf(res.error));
          setGhosts([]);
        } else setGhosts(res.ghosts);
      })
      .catch(() => !cancelled && setError(words.errors.other));
    return () => {
      cancelled = true;
      setGhosts(null);
    };
  }, [venue, errorOf, words.errors.other]);

  const startRace = async (ghostId: string) => {
    setError(null);
    setResult(null);
    try {
      const res = await loadGhostRace({ ghostId });
      if (res.error) {
        setError(errorOf(res.error));
        return;
      }
      setRace({ ghost: res.ghost, dealId: res.dealId, ticket: res.ticket });
    } catch {
      setError(words.errors.other);
    }
  };

  const remove = async (ghostId: string) => {
    setConfirmDelete(null);
    try {
      const res = await deleteGhost({ ghostId });
      if (res.error) setError(errorOf(res.error));
      else announce(ts.deleted);
      await refreshSpaces();
      setGhosts((list) => list?.filter((g) => g.id !== ghostId) ?? list);
    } catch {
      setError(words.errors.other);
    }
  };

  const ownerName = (g: GhostView) => (g.mine ? ts.you : (g.owner.name ?? g.owner.username ?? ts.member));
  const raceGhost = useMemo(() => {
    if (!race) return null;
    const symbols = decodeInputs(race.ghost.inputs);
    const who = race.ghost.mine ? ts.you : (race.ghost.owner.name ?? race.ghost.owner.username ?? ts.member);
    return symbols ? { symbols, finishTicks: race.ghost.finishTicks, look: GHOST_LOOK, label: format(ts.ghostOf, { name: who }) } : null;
  }, [race, ts.you, ts.member, ts.ghostOf]);

  if (race && raceGhost) {
    const track = getTrack(race.ghost.trackKey);
    const trackName = t.tracks[race.ghost.trackKey];
    return (
      <div className="space-y-4">
        <p className="text-sm font-medium">{format(t.trackLine, { track: trackName, laps: String(track.laps), metres: String(track.lapMetres) })}</p>
        <p className="text-sm">
          <span className="font-medium">{t.ghostCar}: </span>
          {raceGhost.label}
        </p>
        <label className="flex min-h-11 items-start gap-3 text-sm">
          <input type="checkbox" className="mt-1 h-5 w-5" checked={autoThrottle} onChange={(e) => setAutoThrottle(e.target.checked)} />
          <span>
            <span className="block font-medium">{t.autoThrottle}</span>
            <span className="block text-xs text-foreground-soft">{t.autoThrottleHint}</span>
          </span>
        </label>
        <RacingStage
          key={`${race.ghost.id}:${car.id}`}
          track={track}
          trackName={trackName}
          car={car}
          ghost={raceGhost}
          autoThrottle={autoThrottle}
          assist={null}
          reducedMotion={reducedMotion}
          onStart={() => setResult(null)}
          onFinished={(r) => {
            setResult(r);
            announce(`${raceTitle(t, r.outcome)} ${raceSentence(t, r.outcome, r.finishTicks, r.ghostTicks, locale)}`);
          }}
          announce={announce}
        />
        {result && (
          <div className="flex flex-col items-center gap-2 rounded-2xl border border-line bg-surface p-4 text-center">
            <p className="text-lg font-bold">{raceTitle(t, result.outcome)}</p>
            <p className="max-w-[26rem] text-sm">{raceSentence(t, result.outcome, result.finishTicks, result.ghostTicks, locale)}</p>
            <p className="max-w-[26rem] text-xs text-foreground-soft">{ts.raceNote}</p>
            {result.finishTicks !== null && <RacingShare track={race.ghost.trackKey} inputs={result.stream} dealId={race.dealId} ticket={race.ticket} />}
          </div>
        )}
        <button
          type="button"
          onClick={() => {
            setRace(null);
            setResult(null);
            void refreshSpaces();
          }}
          className="inline-flex min-h-11 items-center rounded-full border border-line px-4 text-sm font-medium hover:border-accent hover:text-accent"
        >
          {ts.back}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <p className="text-sm">{ts.intro}</p>
      {spaces === null ? (
        <p className="text-sm text-foreground-soft">{ts.loading}</p>
      ) : (
        <>
          <label htmlFor={selectId} className="block space-y-1 text-sm font-medium">
            <span className="block">{ts.spaceLabel}</span>
            <select id={selectId} value={space} onChange={(e) => setSpace(e.target.value)} className="min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-base">
              <option value={CONNECTIONS_KEY}>{ts.connectionsOption}</option>
              {spaces.map((s) => (
                <option key={spaceChoiceKey(s)} value={spaceChoiceKey(s)}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          {ghosts === null ? (
            <p className="text-sm text-foreground-soft">{ts.loading}</p>
          ) : ghosts.length === 0 ? (
            <p className="text-sm text-foreground-soft">{venue?.kind === "CONNECTION" ? ts.emptyConnections : ts.empty}</p>
          ) : (
            <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
              {ghosts.map((g) => (
                <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span className="text-sm">{format(ts.ghostLine, { name: ownerName(g), track: t.tracks[g.trackKey] })}</span>
                  <button
                    type="button"
                    onClick={() => void startRace(g.id)}
                    aria-label={format(ts.raceLabel, { name: ownerName(g), track: t.tracks[g.trackKey] })}
                    className="inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink"
                  >
                    <Flag size={16} aria-hidden="true" />
                    {ts.race}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">{ts.mineTitle}</h3>
        {mine.length === 0 ? (
          <p className="text-sm text-foreground-soft">{ts.mineEmpty}</p>
        ) : (
          <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
            {mine.map((g) => (
              <li key={g.id} className="space-y-2 px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm">
                    {g.space.kind === "CONNECTION"
                      ? format(ts.mineLineConnections, { track: t.tracks[g.trackKey] })
                      : format(ts.mineLine, { track: t.tracks[g.trackKey], space: g.space.name })}
                  </span>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(g.id)}
                    aria-label={
                      g.space.kind === "CONNECTION"
                        ? format(ts.deleteLabelConnections, { track: t.tracks[g.trackKey] })
                        : format(ts.deleteLabel, { track: t.tracks[g.trackKey], space: g.space.name })
                    }
                    className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-medium hover:border-danger hover:text-danger"
                  >
                    <Trash2 size={16} aria-hidden="true" />
                    {ts.delete}
                  </button>
                </div>
                {confirmDelete === g.id && (
                  <div className="space-y-2 rounded-xl border border-line p-3">
                    <p className="text-sm">{ts.deleteConfirm}</p>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => void remove(g.id)} className="inline-flex min-h-11 items-center rounded-full bg-danger px-4 text-sm font-semibold text-white">
                        {ts.delete}
                      </button>
                      <button type="button" onClick={() => setConfirmDelete(null)} className="inline-flex min-h-11 items-center rounded-full border border-line px-4 text-sm font-medium">
                        {ts.keep}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
