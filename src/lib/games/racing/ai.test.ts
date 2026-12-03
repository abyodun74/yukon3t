import { describe, expect, it } from "vitest";
import { AI_LEVELS, computerGhost, driveRun, driverFor, mistakesFor } from "@/lib/games/racing/ai";
import { decodeInputs } from "@/lib/games/racing/inputs";
import { RACING_MAX_TICKS } from "@/lib/games/racing/sim";
import { TRACK_KEYS, getTrack } from "@/lib/games/racing/tracks";
import { replayRun, replaySymbols } from "@/lib/games/racing/solo";
import { dealSeed } from "@/lib/games/deals";
import { puzzleIdFor, GAME_DIFFICULTIES } from "@/lib/games/progress";

// The computer's ghosts (ai.ts): deterministic, a ghost is its own input stream replayed, every ghost finishes, the
// levels are in strength order on every track (Expert fastest), and the Expert ghost can be finished ahead of (a clean
// drive at the line's full pace gets there first).

const PINNED_TICKS = {
  harbour: { beginner: 4206, intermediate: 3910, expert: 3681 },
  quarry: { beginner: 4879, intermediate: 4661, expert: 4397 },
  lantern: { beginner: 4680, intermediate: 4338, expert: 4061 },
} as const;

describe("computer ghosts", () => {
  it("are deterministic and pinned", () => {
    for (const key of TRACK_KEYS) {
      for (const level of GAME_DIFFICULTIES) {
        const a = driveRun(getTrack(key), driverFor(getTrack(key), level, 12345));
        const b = driveRun(getTrack(key), driverFor(getTrack(key), level, 12345));
        expect(a.stream).toBe(b.stream);
        expect(a.finishTicks, `${key} ${level}`).toBe(PINNED_TICKS[key][level]);
      }
    }
  });

  it("are just their input stream: replaying it finishes on the same tick", () => {
    for (const key of TRACK_KEYS) {
      for (const level of GAME_DIFFICULTIES) {
        const ghost = computerGhost(getTrack(key), level, 777);
        expect(ghost.finishTicks).not.toBeNull();
        expect(replayRun(getTrack(key), ghost.stream)).toBe(ghost.finishTicks);
        expect(replaySymbols(getTrack(key), decodeInputs(ghost.stream)!)).toBe(ghost.finishTicks);
        expect(ghost.finishTicks!).toBeLessThan(RACING_MAX_TICKS);
      }
    }
  });

  it("place their mistakes by the deal's seed, more of them at lower levels", () => {
    const t = getTrack("quarry");
    expect(mistakesFor(t, "beginner", 1)).toEqual(mistakesFor(t, "beginner", 1));
    expect(mistakesFor(t, "beginner", 1)).not.toEqual(mistakesFor(t, "beginner", 2));
    expect(AI_LEVELS.beginner.mistakes).toBeGreaterThan(AI_LEVELS.intermediate.mistakes);
    expect(AI_LEVELS.intermediate.mistakes).toBeGreaterThan(AI_LEVELS.expert.mistakes);
  });

  it("are in strength order on every track, for every seed tried: Expert ahead of Intermediate ahead of Beginner", () => {
    for (const key of TRACK_KEYS) {
      const t = getTrack(key);
      for (let n = 1; n <= 12; n++) {
        const ticks = GAME_DIFFICULTIES.map((level) => computerGhost(t, level, dealSeed("racing", puzzleIdFor(level, n))).finishTicks!);
        expect(ticks[2], `${key} #${n}`).toBeLessThan(ticks[1]);
        expect(ticks[1], `${key} #${n}`).toBeLessThan(ticks[0]);
      }
    }
  });

  it("leave room to finish ahead: a clean drive at the line's full pace beats every Expert ghost", () => {
    for (const key of TRACK_KEYS) {
      const t = getTrack(key);
      const clean = driveRun(t, { pace: 1024, mistakes: [] }).finishTicks!;
      for (let n = 1; n <= 10; n++) {
        const expert = computerGhost(t, "expert", dealSeed("racing", puzzleIdFor("expert", n))).finishTicks!;
        expect(clean, `${key} #${n}`).toBeLessThan(expert);
      }
    }
  });
});
