// Test-only Ghost Racing drivers (never imported by app code): runs made the way a person makes them, through the board's
// own RaceSession (held keys sampled once per tick, steering through the hold ramp), so check.ts sees exactly what the board
// would send. A "person" here decides what to hold from where the racing line goes (ai.ts driverInput), but only every
// `reactionTicks` ticks (people don't change their keys every frame), optionally with seeded slips (holding a key a little
// longer or letting go early), and frames can arrive in batches (a slow phone runs several ticks per frame with the same
// held keys). Used by check.test.ts, games-racing.test.ts and game-ghosts.test.ts.

import { driverInput, type DriverParams } from "@/lib/games/racing/ai";
import { COUNTDOWN_TICKS, RaceSession, type Held } from "@/lib/games/racing/runner";
import { RACING_MAX_TICKS } from "@/lib/games/racing/sim";
import { seededRandom } from "@/lib/games/seeded";
import type { Track } from "@/lib/games/racing/tracks";

export type HumanStyle = {
  /** How often (ticks) the person looks again and changes what they hold. */
  reactionTicks: number;
  /** Ticks per frame (1 = 60 fps; 4 = a 15 fps phone). */
  ticksPerFrame?: number;
  /** Chance per decision of a slip (keep the old keys a little longer). */
  slip?: number;
  seed?: number;
  /** "Accelerate automatically" on. */
  autoThrottle?: boolean;
  /** Where the person aims (pace /1024 and line). */
  line?: DriverParams;
};

/** A run as a person would drive it on the board: its stream, per-tick symbols and finish. */
export function humanRun(track: Track, style: HumanStyle) {
  const line = style.line ?? { pace: 1000, mistakes: [] };
  const session = new RaceSession({ track, ghost: null, autoThrottle: style.autoThrottle ?? false, assist: null });
  const random = seededRandom(style.seed ?? 1);
  let held: Held = { left: false, right: false, gas: false, brake: false };
  let nextDecision = 0;
  const sample = (tick: number): Held => {
    if (tick >= nextDecision) {
      nextDecision = tick + style.reactionTicks;
      if (!(style.slip && random() < style.slip)) {
        const want = driverInput(track, session.car, line);
        held = { left: want.steer < 0, right: want.steer > 0, gas: want.pedal === 1, brake: want.pedal === 2 };
      }
    }
    return held;
  };
  session.advance(COUNTDOWN_TICKS, sample);
  const step = style.ticksPerFrame ?? 1;
  while (session.phase === "racing" && session.car.tick < RACING_MAX_TICKS) session.advance(step, sample);
  return { stream: session.stream(), symbols: session.symbols(), finishTicks: session.car.finishTick };
}
