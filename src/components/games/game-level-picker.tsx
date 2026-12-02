"use client";

import { Lock } from "lucide-react";
import { useGamesText } from "@/components/games/games-text";
import { format, plural } from "@/lib/i18n/locales";
import { GAME_DIFFICULTIES, lockReason, type GameDifficulty, type GameProgressView } from "@/lib/games/progress";
import type { GameKey } from "@/lib/games/registry";

// The level picker every Games hub board shows above itself: Beginner / Intermediate / Expert as a radio group (locked
// levels disabled, with a lock icon and "locked" in their name), the reason the next level is still locked and how
// many of this level the player has cleared. Shared by Sudoku, Memory Pairs and Merge; the two sentences come from
// each game's own wording ("puzzles" vs "games" in some languages).

export type GameLevelPickerProps = {
  game: GameKey;
  difficulty: GameDifficulty;
  progress: GameProgressView;
  /** No level change while a finished game is being checked: its answer (and any level it opens) must land. */
  disabled: boolean;
  onChoose: (level: GameDifficulty) => void;
  /** "one: ... | other: ..." with {level} (the level to clear in), {next} (the locked one) and # (how many more). */
  lockReasonText: string;
  /** "one: ... | other: ..." with {level} and # (how many cleared). */
  clearedCountText: string;
};

export function GameLevelPicker({ game, difficulty, progress, disabled, onChoose, lockReasonText, clearedCountText }: GameLevelPickerProps) {
  const { t: words, locale } = useGamesText();
  const levelName = (d: GameDifficulty) => words.difficulties[d];
  const counts = progress.cleared;
  const firstLocked = GAME_DIFFICULTIES.find((d) => !progress.unlocked.includes(d));
  const reason = firstLocked ? lockReason(firstLocked, counts, game) : null;

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{words.levelLabel}</legend>
      <div className="grid grid-cols-3 gap-1 rounded-2xl border border-line bg-surface p-1">
        {GAME_DIFFICULTIES.map((level) => {
          const open = progress.unlocked.includes(level);
          return (
            <label
              key={level}
              className={`relative flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-center text-sm font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${
                difficulty === level
                  ? "cursor-pointer bg-accent text-accent-ink shadow-[var(--shadow-sm)]"
                  : open
                    ? "cursor-pointer text-foreground hover:bg-accent-soft"
                    : "cursor-not-allowed text-foreground-soft"
              }`}
            >
              <input
                type="radio"
                name={`${game}-level`}
                value={level}
                className="sr-only"
                checked={difficulty === level}
                disabled={!open || disabled}
                aria-label={open ? undefined : format(words.lockedLevel, { level: levelName(level) })}
                onChange={() => onChoose(level)}
              />
              {!open && <Lock size={14} aria-hidden="true" />}
              <span>{levelName(level)}</span>
            </label>
          );
        })}
      </div>
      {reason && firstLocked && (
        <p className="flex items-start gap-1.5 text-xs text-foreground-soft">
          <Lock size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            {format(plural(locale, lockReasonText, reason.remaining), {
              level: levelName(reason.clearIn),
              next: levelName(firstLocked),
            })}
          </span>
        </p>
      )}
      <p className="text-xs text-foreground-soft">
        {format(plural(locale, clearedCountText, counts[difficulty]), { level: levelName(difficulty) })}
      </p>
    </fieldset>
  );
}
