// Ghost Racing runs and their checks (Games hub Phase 8), pure and client-safe: the same functions decide on the board
// and on the server (actions/games.ts submitRacingGame, actions/game-ghosts.ts shareGhost).
// - Each level has its own track (RACING_TRACK_FOR_LEVEL) and its own computer ghost (ai.ts), placed by the deal's seed.
// - A run is its input stream (inputs.ts). replayRun runs it through the simulation (sim.ts) and accepts only a stream that
//   FINISHES ON ITS LAST TICK (all laps, every checkpoint in order): a stream that stops short, or carries ticks after the
//   finish, is not a finished run. The finish time is the tick count.
// - Solo clear: finished in FEWER ticks than that deal's computer ghost (a tie is not a clear).
// Nothing here reads a clock or Math.random. Tests: solo.test.ts.

import { computerGhost } from "@/lib/games/racing/ai";
import { checkRun } from "@/lib/games/racing/check";
import { decodeInputs } from "@/lib/games/racing/inputs";
import { RACING_MAX_TICKS, startState, stepCar, type Pedal } from "@/lib/games/racing/sim";
import { getTrack, type Track, type TrackKey } from "@/lib/games/racing/tracks";
import { TICKS_PER_SECOND } from "@/lib/games/racing/fixed";
import type { GameDifficulty } from "@/lib/games/progress";

/** Decision: one track per level. */
export const RACING_TRACK_FOR_LEVEL: Readonly<Record<GameDifficulty, TrackKey>> = {
  beginner: "harbour",
  intermediate: "quarry",
  expert: "lantern",
};

export function trackForLevel(level: GameDifficulty): Track {
  return getTrack(RACING_TRACK_FOR_LEVEL[level]);
}

/** Replays per-tick symbols on a track: the finish tick when the run finishes exactly on its last tick, else null. */
export function replaySymbols(track: Track, symbols: ArrayLike<number>): number | null {
  const s = startState(track);
  for (let i = 0; i < symbols.length; i++) {
    if (s.finishTick !== null) return null; // ticks after the finish: not a canonical finished run
    const sym = symbols[i];
    stepCar(track, s, Math.floor(sym / 3) - 3, (sym % 3) as Pedal);
  }
  return s.finishTick !== null && s.finishTick === symbols.length ? s.finishTick : null;
}

/** Replays a stream (inputs.ts): its finish ticks, or null for a malformed, oversized or unfinished stream. */
export function replayRun(track: Track, stream: string): number | null {
  const symbols = decodeInputs(stream, RACING_MAX_TICKS);
  return symbols ? replaySymbols(track, symbols) : null;
}

/** The ticks of a deal's computer ghost (null if, impossibly, it never finished: then any finish is ahead). */
export function computerGhostTicks(level: GameDifficulty, seed: number): number | null {
  return computerGhost(trackForLevel(level), level, seed).finishTicks;
}

export type RaceOutcome = "ahead" | "behind" | "level" | "unfinished";

/** How one race between a run and a ghost ended, from the two finish ticks alone. */
export function raceOutcome(runTicks: number | null, ghostTicks: number | null): RaceOutcome {
  if (runTicks === null) return "unfinished";
  if (ghostTicks === null || runTicks < ghostTicks) return "ahead";
  return runTicks === ghostTicks ? "level" : "behind";
}

export type RacingVerdict = "cleared" | "assisted" | "not_human" | "not_cleared";

/**
 * The server's verdict on a solo run (check.ts, one replay): "assisted" when every tick was steered by the assisted-run
 * controller (assisted runs never count), "not_human" when the steering isn't what the board's controls can produce or
 * changes more than STEER_CHANGES_PER_SECOND_MAX times in a second, "cleared" when it finishes in fewer ticks than the
 * deal's computer ghost, else "not_cleared" (unfinished, malformed, level or behind).
 */
export function racingClearVerdict(level: GameDifficulty, seed: number, stream: string): RacingVerdict {
  const symbols = decodeInputs(stream, RACING_MAX_TICKS);
  if (!symbols) return "not_cleared";
  const run = checkRun(trackForLevel(level), symbols);
  if (run.assisted) return "assisted";
  if (!run.humanSteering) return "not_human";
  return raceOutcome(run.finishTicks, computerGhostTicks(level, seed)) === "ahead" ? "cleared" : "not_cleared";
}

/** Whether a solo run clears its deal (racingClearVerdict is "cleared"). */
export function isClearedRacingGame(level: GameDifficulty, seed: number, stream: string): boolean {
  return racingClearVerdict(level, seed, stream) === "cleared";
}

/** A tick difference as seconds (for the one race's sentence only). */
export function ticksToSeconds(ticks: number): number {
  return ticks / TICKS_PER_SECOND;
}
