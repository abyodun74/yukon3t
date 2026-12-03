"use client";

import { useEffect, useId, useState } from "react";
import { Share2 } from "lucide-react";
import { getGhostSpaces, shareGhost, type GhostError } from "@/app/actions/game-ghosts";
import { useGamesText } from "@/components/games/games-text";
import { format } from "@/lib/i18n/locales";
import type { MatchSpaceView } from "@/lib/games/matches";
import type { TrackKey } from "@/lib/games/racing/tracks";

// "Share this run" (Ghost Racing, Games hub Phase 8): sends a finished run to a Circle or Collab the member belongs to,
// so the other members there can race it as a ghost (actions/game-ghosts.ts shareGhost: membership re-checked, the
// ticket's floor applied and the run replayed on the server before it is saved; sharing again on the same track there
// replaces it). Only the run is shared: no time is listed anywhere. Offered only for a finished, non-assisted run.

type Props = { track: TrackKey; inputs: string; dealId: string; ticket: string };

export function RacingShare({ track, inputs, dealId, ticket }: Props) {
  const { t: words } = useGamesText();
  const t = words.racing.share;
  const [open, setOpen] = useState(false);
  const [spaces, setSpaces] = useState<MatchSpaceView[] | null>(null);
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const selectId = useId();

  useEffect(() => {
    if (!open || spaces) return;
    let cancelled = false;
    getGhostSpaces()
      .then((res) => {
        if (cancelled) return;
        if (res.error) {
          setError(t.errors[res.error] ?? t.errors.invalid);
          setSpaces([]);
          return;
        }
        setSpaces(res.spaces);
        if (res.spaces[0]) setChoice(`${res.spaces[0].kind}:${res.spaces[0].id}`);
      })
      .catch(() => !cancelled && setError(words.errors.other));
    return () => {
      cancelled = true;
    };
  }, [open, spaces, t.errors, words.errors.other]);

  const share = async () => {
    const space = spaces?.find((s) => `${s.kind}:${s.id}` === choice);
    if (!space || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await shareGhost({ space: { kind: space.kind, id: space.id }, track, inputs, dealId, ticket });
      if (res.error) setError(t.errors[res.error as GhostError] ?? t.errors.invalid);
      else setDone(format(t.sharedTo, { space: space.name }));
    } catch {
      setError(words.errors.other);
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-medium hover:border-accent hover:text-accent"
      >
        <Share2 size={16} aria-hidden="true" />
        {t.open}
      </button>
    );
  }
  return (
    <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
      <p className="text-sm font-medium">{t.title}</p>
      <p className="text-xs text-foreground-soft">{t.hint}</p>
      {spaces === null ? (
        <p className="text-sm text-foreground-soft">{t.loading}</p>
      ) : spaces.length === 0 ? (
        <p className="text-sm">{t.noSpaces}</p>
      ) : done ? (
        <p role="status" className="text-sm font-medium">
          {done}
        </p>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <label htmlFor={selectId} className="min-w-[12rem] flex-1 space-y-1 text-sm font-medium">
            <span className="block">{t.spaceLabel}</span>
            <select id={selectId} value={choice} onChange={(e) => setChoice(e.target.value)} className="min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-base">
              {spaces.map((s) => (
                <option key={`${s.kind}:${s.id}`} value={`${s.kind}:${s.id}`}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => void share()}
            disabled={busy}
            className="inline-flex min-h-11 items-center rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink disabled:opacity-50"
          >
            {t.share}
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
