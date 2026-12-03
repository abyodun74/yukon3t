import { describe, expect, it } from "vitest";
import { ASSIST_DRIVER, AI_LEVELS, driveRun } from "@/lib/games/racing/ai";
import { STEER_CHANGES_PER_SECOND_MAX, checkRun } from "@/lib/games/racing/check";
import { inputSymbol, encodeInputs, decodeInputs } from "@/lib/games/racing/inputs";
import { COUNTDOWN_TICKS, RaceSession } from "@/lib/games/racing/runner";
import { TRACK_KEYS, getTrack } from "@/lib/games/racing/tracks";
import { racingClearVerdict } from "@/lib/games/racing/solo";
import { dealSeed } from "@/lib/games/deals";
import { seededRandom } from "@/lib/games/seeded";
import { humanRun, type HumanStyle } from "@/lib/testing/racing-drivers";

// The server's run checks (check.ts): an assisted run is recognised only when EVERY tick's steering is the assist's
// (a few ticks steered by hand make it the player's own), and steering must be what the board's controls produce (the hold
// ramp) and change at most STEER_CHANGES_PER_SECOND_MAX times a second. Runs made the way people make them (keyboard
// and touch styles, slow phones, slips, "fast humans") must all pass; streams no board can produce must not.

const STYLES: HumanStyle[] = [
  { reactionTicks: 3 },
  { reactionTicks: 6 },
  { reactionTicks: 10, autoThrottle: true },
  { reactionTicks: 4, ticksPerFrame: 4 },
  { reactionTicks: 5, ticksPerFrame: 8, autoThrottle: true },
  { reactionTicks: 2, slip: 0.1, seed: 5 },
  { reactionTicks: 2, slip: 0.3, seed: 9, ticksPerFrame: 2 },
];

function assistedSession(trackKey: (typeof TRACK_KEYS)[number], brakeEvery: number) {
  const s = new RaceSession({ track: getTrack(trackKey), ghost: null, autoThrottle: false, assist: { driver: ASSIST_DRIVER } });
  s.advance(COUNTDOWN_TICKS, () => ({ left: false, right: false, gas: false, brake: false }));
  while (s.phase === "racing") s.advance(5, (tick) => ({ left: false, right: false, gas: false, brake: tick % brakeEvery < 3 }));
  return s.symbols();
}

describe("assisted runs", () => {
  it("are recognised whatever the player did with brake and accelerate", () => {
    expect(ASSIST_DRIVER.pace).toBe(AI_LEVELS.intermediate.pace);
    for (const key of TRACK_KEYS) {
      for (const brakeEvery of [97, 41, 1000]) {
        const run = checkRun(getTrack(key), assistedSession(key, brakeEvery));
        expect(run.assisted, `${key} ${brakeEvery}`).toBe(true);
        expect(run.finishTicks).not.toBeNull();
      }
    }
  });

  it("are not, once a few ticks are steered differently (the player's own run, so it may count)", () => {
    const symbols = assistedSession("harbour", 97);
    const changed = symbols.slice();
    for (const at of [400, 1200, 2500]) {
      const steer = Math.floor(changed[at] / 3) - 3;
      changed[at] = inputSymbol(steer === 0 ? 1 : 0, (changed[at] % 3) as 0 | 1 | 2);
    }
    expect(checkRun(getTrack("harbour"), changed).assisted).toBe(false);
  });

  it("never catches a run steered by hand", () => {
    for (const key of TRACK_KEYS) for (const style of STYLES) expect(checkRun(getTrack(key), humanRun(getTrack(key), style).symbols).assisted).toBe(false);
  });

  it("can't clear a solo race", () => {
    const stream = encodeInputs(assistedSession("harbour", 97));
    expect(racingClearVerdict("beginner", dealSeed("racing", "b01"), stream)).toBe("assisted");
  });
});

describe("human steering", () => {
  it("passes every keyboard, touch, slow-phone and fast-human style, and those runs can clear", () => {
    for (const key of TRACK_KEYS) {
      for (const style of STYLES) {
        const run = humanRun(getTrack(key), style);
        const check = checkRun(getTrack(key), run.symbols);
        expect(check.humanSteering, `${key} ${JSON.stringify(style)}`).toBe(true);
        expect(check.finishTicks).toBe(run.finishTicks);
      }
    }
    const fast = humanRun(getTrack("harbour"), { reactionTicks: 3 });
    expect(racingClearVerdict("beginner", dealSeed("racing", "b01"), fast.stream)).toBe("cleared");
  });

  it("refuses steering no board can produce (jumps past the hold ramp)", () => {
    // The computer's own line (steering straight to 2 or 3) is not made with the board's controls.
    const line = driveRun(getTrack("quarry"), { pace: 1024, mistakes: [{ lap: 0, from: 10, to: 40, kind: "wide", amount: 3 * 65536 }] });
    expect(checkRun(getTrack("quarry"), line.symbols).humanSteering).toBe(false);
    // 0 straight to 3.
    expect(checkRun(getTrack("harbour"), decodeInputs("e30u4e30")!).humanSteering).toBe(false);
    // 3 down to 2 without letting go.
    const ramp = [...Array(6).fill(13), ...Array(8).fill(16), ...Array(10).fill(19), ...Array(5).fill(16)];
    expect(checkRun(getTrack("harbour"), Uint8Array.from(ramp)).humanSteering).toBe(false);
  });

  it("refuses more than the cap of steering changes in a second, and accepts it at the cap", () => {
    // Tapping right on and off: each tap is 0 -> 1 -> 0, two changes. Taps every 4 ticks = 30 changes a second.
    const taps = (every: number) => Uint8Array.from({ length: 600 }, (_, i) => (i % every < every / 2 ? inputSymbol(1, 1) : inputSymbol(0, 1)));
    expect(STEER_CHANGES_PER_SECOND_MAX).toBe(30);
    expect(checkRun(getTrack("harbour"), taps(4)).humanSteering).toBe(true);
    expect(checkRun(getTrack("harbour"), taps(2)).humanSteering).toBe(false);
    // A random search's stream (a valid ramp value chosen on most ticks) is refused.
    const random = seededRandom(3);
    const jitter = Uint8Array.from({ length: 900 }, () => inputSymbol(Math.floor(random() * 3) - 1, 1));
    expect(checkRun(getTrack("harbour"), jitter).humanSteering).toBe(false);
  });
});
