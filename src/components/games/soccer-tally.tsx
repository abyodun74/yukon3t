"use client";

import { useGamesText } from "@/components/games/games-text";
import { format } from "@/lib/i18n/locales";
import { SHOOTOUT_REGULATION_KICKS, type ShootoutState } from "@/lib/games/soccer/shootout";
import type { Club } from "@/lib/games/soccer/teams";

// The Penalty Shootout's in-game tally (this shootout only: nothing is added up across games): each side's crest,
// club name and goals, and a mark per kick (● scored, ✕ no goal, ○ still to come in the five), every mark named in
// text, never by colour alone. Crests are procedural and invented (teams.ts): a shape, a mark and the club's initials.

export function ClubCrest({ club, size = 36 }: { club: Club; size?: number }) {
  const { shirt, trim, number } = club.kit;
  const outline =
    club.crest.shape === "round"
      ? "M20 2a18 18 0 1 1 0 36a18 18 0 1 1 0-36z"
      : club.crest.shape === "diamond"
        ? "M20 1L39 20L20 39L1 20z"
        : "M4 3h32v16c0 10-7 16-16 19C11 35 4 29 4 19z";
  const mark =
    club.crest.mark === "stripe"
      ? <rect x="16" y="0" width="8" height="40" fill={trim} />
      : club.crest.mark === "chevron"
        ? <path d="M6 16l14 10l14-10v6L20 32L6 22z" fill={trim} />
        : club.crest.mark === "star"
          ? <path d="M20 7l2.6 6.4l6.9.4l-5.3 4.4l1.7 6.7L20 21.3l-5.9 3.6l1.7-6.7l-5.3-4.4l6.9-.4z" fill={trim} />
          : club.crest.mark === "wave"
            ? <path d="M2 24c6-5 10-5 18 0s12 5 18 0v6c-6 5-10 5-18 0s-12-5-18 0z" fill={trim} />
            : club.crest.mark === "ring"
              ? <circle cx="20" cy="17" r="8" fill="none" stroke={trim} strokeWidth="3" />
              : <path d="M17 4h6v32h-6zM4 17h32v6H4z" fill={trim} />;
  return (
    <svg viewBox="0 0 40 40" width={size} height={size} aria-hidden="true" className="shrink-0">
      <clipPath id={`crest-${club.id}`}>
        <path d={outline} />
      </clipPath>
      <g clipPath={`url(#crest-${club.id})`}>
        <rect width="40" height="40" fill={shirt} />
        {mark}
      </g>
      <path d={outline} fill="none" stroke={trim} strokeWidth="2" />
      <text x="20" y="35" textAnchor="middle" fontSize="8" fontWeight="800" fill={number} fontFamily="system-ui, sans-serif">
        {club.initials}
      </text>
    </svg>
  );
}

export function SoccerTally({ state, home, away, homeName, awayName }: { state: ShootoutState; home: Club; away: Club; homeName: string; awayName: string }) {
  const { t: words } = useGamesText();
  const t = words.soccer;
  const row = (side: 0 | 1, club: Club, name: string) => {
    const kicks = state.kicks.filter((k) => k.kicker === side);
    const slots = Math.max(SHOOTOUT_REGULATION_KICKS, kicks.length);
    return (
      <div className="flex items-center gap-2">
        <ClubCrest club={club} />
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{name}</span>
        <ol className="flex flex-wrap items-center gap-1" aria-label={club.short}>
          {Array.from({ length: slots }, (_, i) => {
            const k = kicks[i];
            const result = k ? (k.result.outcome === "goal" ? t.kickMarks.goal : t.kickMarks.miss) : null;
            return (
              <li
                key={i}
                aria-label={result ? format(t.kickMarkLabel, { club: club.short, n: String(i + 1), result }) : undefined}
                aria-hidden={result ? undefined : true}
                className={`grid h-6 w-6 place-items-center rounded-full border text-xs font-bold ${
                  !k ? "border-line text-foreground-soft" : k.result.outcome === "goal" ? "border-accent bg-accent text-accent-ink" : "border-foreground-soft text-foreground"
                }`}
              >
                <span aria-hidden="true">{!k ? "○" : k.result.outcome === "goal" ? "●" : "✕"}</span>
              </li>
            );
          })}
        </ol>
        <span className="w-6 text-end text-lg font-black tabular-nums" aria-hidden="true">
          {state.goals[side]}
        </span>
      </div>
    );
  };
  return (
    <section
      aria-label={format(t.tallyLabel, { home: home.short, homeGoals: String(state.goals[0]), away: away.short, awayGoals: String(state.goals[1]) })}
      className="space-y-2 rounded-2xl border border-line bg-surface p-3"
    >
      {row(0, home, homeName)}
      {row(1, away, awayName)}
      {state.kicks.length >= 2 * SHOOTOUT_REGULATION_KICKS && !state.over && (
        <p className="text-xs font-semibold uppercase tracking-wide text-foreground-soft">{t.suddenDeath}</p>
      )}
    </section>
  );
}
