// What the server checks about a Ghost Racing run besides "does it finish" (Games hub Phase 8), pure and client-safe:
// one replay of the run through the simulation answers all three questions together.
//
// 1. ASSISTED: was every tick's steering exactly what the assisted-run controller (ai.ts driverInput with ASSIST_DRIVER,
//    from the car's state before that tick) would have chosen? Then the run was steered by the assist and is refused for
//    a solo clear and for sharing (the player's own brake / accelerate choices don't matter). Only a run in which EVERY
//    tick matches counts as assisted: a single tick steered differently makes it the player's own, so an honest player is
//    never caught by it.
// 2. HUMAN STEERING (raises the bar against streams built offline by a search, without refusing honest players):
//    a. The steering must be exactly what the board's controls can produce. Every way of steering on the board (keys,
//       the stage halves, the buttons) goes through RaceSession's hold ramp (runner.ts steerFromHold): a direction starts
//       at 1, becomes 2 after STEER_RAMP thresholds and then 3, and only a release (0) or the other direction (starting at
//       1 again) ends it. A stream that jumps from 0 to 3, or from 3 down to 2, was not made on the board.
//    b. At most STEER_CHANGES_PER_SECOND_MAX changes of the steering value in any one second (60 ticks). The ramp itself
//       adds at most two changes per held press; the generated keyboard, touch and "fast human" streams in check.test.ts
//       peak at 9-21 changes in a second (21 for a superhuman 2-tick reaction), so 30 leaves room for frantic two-finger
//       tapping while a stream that changes its steering on most ticks is refused.
//    Neither check removes the honest limit: a search can still produce a stream that obeys both. They only make it work
//    within the same controls and pace a person has.
// Nothing here reads a clock or Math.random. Tests: check.test.ts.

import { ASSIST_DRIVER, driverInput } from "@/lib/games/racing/ai";
import { steerFromHold } from "@/lib/games/racing/runner";
import { startState, stepCar, STEER_MAX, type Pedal } from "@/lib/games/racing/sim";
import type { Track } from "@/lib/games/racing/tracks";
import { TICKS_PER_SECOND } from "@/lib/games/racing/fixed";

/** Generous cap on steering changes in any one second (the generated keyboard, touch and fast-human runs peak at 9-21; 30 leaves room for two-finger tapping). */
export const STEER_CHANGES_PER_SECOND_MAX = 30;

export type RunCheck = {
  /** The finish tick when the run finishes exactly on its last tick, else null. */
  finishTicks: number | null;
  /** Every tick's steering is exactly the assisted-run controller's. */
  assisted: boolean;
  /** The steering follows the board's hold ramp and stays under the change cap. */
  humanSteering: boolean;
};

/** Replays per-tick symbols once and answers every check. */
export function checkRun(track: Track, symbols: ArrayLike<number>): RunCheck {
  const s = startState(track);
  let allAssist = symbols.length > 0;
  let grammar = true;
  let dir = 0;
  let hold = 0;
  let prevSteer = 0;
  // Ticks at which the steering value changed, for the one-second window.
  const changes: number[] = [];
  let first = 0;
  let overCap = false;
  let trailing = false;
  for (let i = 0; i < symbols.length; i++) {
    if (s.finishTick !== null) {
      trailing = true;
      break;
    }
    const sym = symbols[i];
    const steer = Math.floor(sym / 3) - STEER_MAX;
    if (allAssist && driverInput(track, s, ASSIST_DRIVER).steer !== steer) allAssist = false;
    // The hold ramp: a held direction goes 1, 2, 3 by hold time; a release is 0; a new direction starts at 1.
    if (steer === 0) {
      dir = 0;
      hold = 0;
    } else {
      const sign = steer < 0 ? -1 : 1;
      if (sign === dir) hold += 1;
      else {
        dir = sign;
        hold = 1;
      }
      if (steerFromHold(hold) !== (steer < 0 ? -steer : steer)) grammar = false;
    }
    if (steer !== prevSteer) {
      changes.push(i);
      while (changes[first] <= i - TICKS_PER_SECOND) first++;
      if (changes.length - first > STEER_CHANGES_PER_SECOND_MAX) overCap = true;
    }
    prevSteer = steer;
    stepCar(track, s, steer, (sym % 3) as Pedal);
  }
  const finishTicks = !trailing && s.finishTick !== null && s.finishTick === symbols.length ? s.finishTick : null;
  return { finishTicks, assisted: allAssist, humanSteering: grammar && !overCap };
}
