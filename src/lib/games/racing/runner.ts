// The Ghost Racing run loop (Games hub Phase 8), pure and client-safe: what turns a browser's frames into simulation
// ticks, and a race session that records exactly one input per tick.
// - FIXED TIMESTEP: the board's requestAnimationFrame callback hands frame times to a TickAccumulator, which answers how
//   many whole ticks (TICK_US each) are due. The simulation only ever advances by whole ticks, so a 30 fps phone, a 60 fps
//   laptop and a 144 fps monitor run the very same ticks; a slow frame runs several ticks (at most MAX_TICKS_PER_FRAME,
//   so a stalled page slows the race down, never speeds it past real time), a fast one may run none.
// - RECORDED INPUTS: RaceSession.advance(ticks, sample) asks for the held controls once PER TICK and records that tick's
//   quantised input (steering ramps from 1 to 3 the longer a direction is held: steerFromHold), so a slow phone records
//   the same input for each of the ticks of one long frame instead of skipping them, and the server's replay of the
//   recorded stream is exactly the run that was shown. The ghost car is replayed tick by tick in lockstep.
// - The 3, 2, 1, GO before the start is counted in ticks too (COUNTDOWN_TICKS, cosmetic: nothing is recorded for it).
// Nothing here reads a clock: frame times come in from the caller. Tests: runner.test.ts (frame-rate independence).

import { driverInput, type DriverParams } from "@/lib/games/racing/ai";
import { encodeInputs, inputSymbol } from "@/lib/games/racing/inputs";
import {
  PEDAL_BRAKE,
  PEDAL_COAST,
  PEDAL_GAS,
  RACING_MAX_TICKS,
  startState,
  stepCar,
  type CarState,
  type Pedal,
} from "@/lib/games/racing/sim";
import type { Track } from "@/lib/games/racing/tracks";

/** One tick, in whole microseconds (60 ticks a second, to within 0.002%). */
export const TICK_US = 16667;
/** A frame never runs more ticks than this (a stall slows the race; it never jumps ahead). */
export const MAX_TICKS_PER_FRAME = 8;
/** The 3-2-1-GO before the start: one second per number (cosmetic). */
export const COUNTDOWN_TICKS = 180;

export type TickAccumulator = {
  /** A frame at `nowMs` (any monotonic milliseconds): how many ticks to run now. */
  frame(nowMs: number): number;
  /** How far into the next tick the time left over is, in [0, 1): for drawing between two ticks only. */
  alpha(): number;
  /** Forget the last frame time (after a pause: the gap is not run). */
  reset(): void;
};

export function createTickAccumulator(): TickAccumulator {
  let last: number | null = null;
  let carryUs = 0;
  return {
    frame(nowMs: number): number {
      if (last === null || !Number.isFinite(nowMs) || nowMs < last) {
        last = nowMs;
        return 0;
      }
      carryUs += Math.floor((nowMs - last) * 1000);
      last = nowMs;
      let ticks = Math.floor(carryUs / TICK_US);
      if (ticks > MAX_TICKS_PER_FRAME) {
        ticks = MAX_TICKS_PER_FRAME;
        carryUs = 0;
      } else carryUs -= ticks * TICK_US;
      return ticks;
    },
    alpha() {
      return Math.min(0.999, carryUs / TICK_US);
    },
    reset() {
      last = null;
      carryUs = 0;
    },
  };
}

/** What the player is holding at a tick. */
export type Held = { left: boolean; right: boolean; gas: boolean; brake: boolean };

/** Steering strength from how many ticks a direction has been held: 1, then 2, then full lock. */
export function steerFromHold(holdTicks: number): number {
  if (holdTicks <= 0) return 0;
  if (holdTicks < 7) return 1;
  if (holdTicks < 15) return 2;
  return 3;
}

export type Assist = {
  /** The car steers along the line by itself (ai.ts driverInput) and holds the line's speed at this pace (/1024). */
  driver: DriverParams;
};

export type SessionOptions = {
  track: Track;
  /** The ghost's per-tick symbols (a computer ghost or a member's shared run), or null for none. */
  ghost: Uint8Array | null;
  /** Accelerate whenever Brake isn't held (the "Accelerate automatically" assist; on by default for Beginner). */
  autoThrottle: boolean;
  /** An assisted run: steering and speed by the line (the player can still brake). Never checked or shared. */
  assist: Assist | null;
};

export type SessionPhase = "countdown" | "racing" | "finished" | "stopped";

export class RaceSession {
  readonly track: Track;
  readonly ghostSymbols: Uint8Array | null;
  readonly car: CarState;
  readonly ghost: CarState | null;
  /** The car and ghost one tick ago (the board draws between the two: cosmetic only). */
  prevCar: CarState;
  prevGhost: CarState | null;
  phase: SessionPhase = "countdown";
  countdown = 0;
  private recorded: Uint8Array;
  private used = 0;
  private holdLeft = 0;
  private holdRight = 0;
  private readonly options: SessionOptions;

  constructor(options: SessionOptions) {
    this.options = options;
    this.track = options.track;
    this.ghostSymbols = options.ghost;
    this.car = startState(options.track);
    this.ghost = options.ghost ? startState(options.track) : null;
    this.prevCar = { ...this.car };
    this.prevGhost = this.ghost ? { ...this.ghost } : null;
    this.recorded = new Uint8Array(RACING_MAX_TICKS);
  }

  /** The input for this tick from what is held (steering ramps with hold time; brake beats accelerate). */
  private inputFor(held: Held): { steer: number; pedal: Pedal } {
    this.holdLeft = held.left && !held.right ? this.holdLeft + 1 : 0;
    this.holdRight = held.right && !held.left ? this.holdRight + 1 : 0;
    const pedalOf = (gas: boolean): Pedal => (held.brake ? PEDAL_BRAKE : gas ? PEDAL_GAS : PEDAL_COAST);
    if (this.options.assist) {
      const auto = driverInput(this.track, this.car, this.options.assist.driver);
      return { steer: auto.steer, pedal: held.brake ? PEDAL_BRAKE : auto.pedal };
    }
    const steer = this.holdRight > 0 ? steerFromHold(this.holdRight) : -steerFromHold(this.holdLeft);
    return { steer, pedal: pedalOf(held.gas || this.options.autoThrottle) };
  }

  /** Runs `ticks` ticks (the countdown first), sampling the held controls once per racing tick. */
  advance(ticks: number, sample: (tick: number) => Held): void {
    for (let k = 0; k < ticks; k++) {
      if (this.phase === "countdown") {
        this.countdown += 1;
        if (this.countdown >= COUNTDOWN_TICKS) this.phase = "racing";
        continue;
      }
      if (this.phase !== "racing") return;
      this.prevCar = { ...this.car };
      if (this.ghost) this.prevGhost = { ...this.ghost };
      const input = this.inputFor(sample(this.car.tick));
      this.recorded[this.used++] = inputSymbol(input.steer, input.pedal);
      stepCar(this.track, this.car, input.steer, input.pedal);
      if (this.ghost && this.ghostSymbols && this.ghost.tick < this.ghostSymbols.length) {
        const sym = this.ghostSymbols[this.ghost.tick];
        stepCar(this.track, this.ghost, Math.floor(sym / 3) - 3, (sym % 3) as Pedal);
      }
      if (this.car.finishTick !== null) this.phase = "finished";
      else if (this.used >= RACING_MAX_TICKS) this.phase = "stopped";
    }
  }

  /** The recorded inputs so far, as a stream (inputs.ts). */
  stream(): string {
    return encodeInputs(this.recorded.subarray(0, this.used));
  }

  /** The recorded inputs so far, per tick. */
  symbols(): Uint8Array {
    return this.recorded.slice(0, this.used);
  }
}
