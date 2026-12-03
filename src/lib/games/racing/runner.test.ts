import { describe, expect, it } from "vitest";
import { COUNTDOWN_TICKS, MAX_TICKS_PER_FRAME, RaceSession, TICK_US, createTickAccumulator, steerFromHold, type Held } from "@/lib/games/racing/runner";
import { computerGhost, driverFor } from "@/lib/games/racing/ai";
import { decodeInputs } from "@/lib/games/racing/inputs";
import { TRACK_KEYS, getTrack } from "@/lib/games/racing/tracks";
import { replayRun } from "@/lib/games/racing/solo";
import { stateChecksum } from "@/lib/games/racing/sim";
import { hashString } from "@/lib/games/seeded";

// The run loop (runner.ts): ticks come from a fixed-timestep accumulator, never from the frame rate, and the session
// records one input per tick, so different frame rates (30, 60, 144 fps, an uneven phone) give the very same run, and the
// server's replay of the recorded stream is exactly the run that was shown (replay == live).

/** What a player holds at tick n: a fixed pattern from a seed (as a function of the TICK, like real held keys sampled per tick). */
function pattern(seed: number): (tick: number) => Held {
  return (tick) => {
    const h = hashString(`${seed}:${Math.floor(tick / 23)}`);
    return { left: (h & 3) === 1, right: (h & 3) === 2, gas: (h & 12) !== 0, brake: (h & 48) === 48 };
  };
}

/** Plays a run with frames of the given lengths (ms, cycling) until it finishes or `maxFrames` pass. */
function playAt(frames: number[], trackKey: (typeof TRACK_KEYS)[number], seed: number, maxTicks = 2500) {
  const session = new RaceSession({ track: getTrack(trackKey), ghost: computerGhost(getTrack(trackKey), "expert", 9).symbols, autoThrottle: false, assist: null });
  const clock = createTickAccumulator();
  let now = 1000;
  clock.frame(now);
  const sample = pattern(seed);
  let i = 0;
  while ((session.phase === "countdown" || session.phase === "racing") && session.car.tick < maxTicks) {
    now += frames[i++ % frames.length];
    const ticks = clock.frame(now);
    session.advance(Math.min(ticks, maxTicks + COUNTDOWN_TICKS - session.car.tick - session.countdown), sample);
  }
  return session;
}

describe("the tick accumulator", () => {
  it("runs whole ticks from elapsed time, never more than real time allows", () => {
    for (const fps of [24, 30, 60, 90, 144, 240]) {
      const clock = createTickAccumulator();
      let now = 0;
      clock.frame(now);
      let ticks = 0;
      for (let f = 0; f < fps * 10; f++) {
        now += 1000 / fps;
        ticks += clock.frame(now);
      }
      // Ten seconds of frames: 600 ticks (to within one), at any frame rate.
      expect(Math.abs(ticks - 600), `${fps} fps`).toBeLessThanOrEqual(1);
      expect(ticks * TICK_US).toBeLessThanOrEqual(now * 1000);
    }
  });

  it("caps the ticks of one long frame (a stall slows the race, it never jumps ahead) and ignores a clock going back", () => {
    const clock = createTickAccumulator();
    clock.frame(0);
    expect(clock.frame(5000)).toBe(MAX_TICKS_PER_FRAME);
    expect(clock.frame(5016)).toBe(0);
    expect(clock.frame(4000)).toBe(0);
    clock.reset();
    expect(clock.frame(10)).toBe(0);
  });
});

describe("a race session", () => {
  it("records the same run at any frame rate (frame-rate independence)", () => {
    for (const key of TRACK_KEYS) {
      const runs = [[1000 / 30], [1000 / 60], [1000 / 144], [16, 17, 50, 8, 33, 120, 4, 16.7], [250, 1, 1, 1]].map((frames) => playAt(frames, key, 42));
      const streams = runs.map((r) => r.stream());
      const states = runs.map((r) => stateChecksum(r.car));
      const ghosts = runs.map((r) => stateChecksum(r.ghost!));
      for (let i = 1; i < runs.length; i++) {
        expect(streams[i], key).toBe(streams[0]);
        expect(states[i], key).toBe(states[0]);
        expect(ghosts[i], key).toBe(ghosts[0]);
      }
    }
  });

  it("counts the 3-2-1-GO in ticks and records nothing for it", () => {
    const session = new RaceSession({ track: getTrack("harbour"), ghost: null, autoThrottle: true, assist: null });
    session.advance(COUNTDOWN_TICKS - 1, pattern(1));
    expect(session.phase).toBe("countdown");
    expect(session.symbols()).toHaveLength(0);
    session.advance(1, pattern(1));
    expect(session.phase).toBe("racing");
    session.advance(10, pattern(1));
    expect(session.symbols()).toHaveLength(10);
  });

  it("is exactly what the server replays (replay == live, fuzz over seeds and tracks)", () => {
    for (const key of TRACK_KEYS) {
      const t = getTrack(key);
      for (let seed = 1; seed <= 6; seed++) {
        // An assisted session drives the whole way (the line, with seeded braking taps), so it finishes.
        const session = new RaceSession({ track: t, ghost: null, autoThrottle: false, assist: { driver: driverFor(t, "intermediate", seed) } });
        const taps = pattern(seed * 31);
        session.advance(COUNTDOWN_TICKS, taps);
        while (session.phase === "racing") session.advance(7, (tick) => ({ ...taps(tick), brake: taps(tick).brake && tick % 5 === 0 }));
        expect(session.phase).toBe("finished");
        const stream = session.stream();
        expect(decodeInputs(stream)).toEqual(session.symbols());
        expect(replayRun(t, stream), `${key} ${seed}`).toBe(session.car.finishTick);
      }
    }
  });

  it("ramps steering the longer a direction is held", () => {
    expect([0, 1, 6, 7, 14, 15, 200].map(steerFromHold)).toEqual([0, 1, 1, 2, 2, 3, 3]);
  });
});
