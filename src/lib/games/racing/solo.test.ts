import { describe, expect, it } from "vitest";
import { computerGhost, driveRun } from "@/lib/games/racing/ai";
import { decodeInputs, encodeInputs } from "@/lib/games/racing/inputs";
import { getTrack } from "@/lib/games/racing/tracks";
import { computerGhostTicks, isClearedRacingGame, raceOutcome, replayRun, replaySymbols, trackForLevel } from "@/lib/games/racing/solo";
import { dealSeed } from "@/lib/games/deals";
import { GAME_DIFFICULTIES, puzzleIdFor } from "@/lib/games/progress";
import { RACING_MAX_TICKS } from "@/lib/games/racing/sim";
import { humanRun } from "@/lib/testing/racing-drivers";

// Solo Ghost Racing checks (solo.ts): a run counts only when it finishes on its last tick, a clear is finishing in fewer
// ticks than the deal's computer ghost, and the worst-case replay stays far under the ~2 s guard.

describe("replaying a run", () => {
  const track = getTrack("harbour");
  const clean = driveRun(track, { pace: 1024, mistakes: [] });

  it("accepts a run that finishes on its last tick", () => {
    expect(replayRun(track, clean.stream)).toBe(clean.finishTicks);
  });

  it("refuses a run cut short, or carrying ticks after the finish, or malformed", () => {
    const short = clean.symbols.slice(0, clean.symbols.length - 1);
    expect(replaySymbols(track, short)).toBeNull();
    const extra = new Uint8Array(clean.symbols.length + 1);
    extra.set(clean.symbols);
    extra[clean.symbols.length] = clean.symbols.at(-1)! === 4 ? 5 : 4;
    expect(replayRun(track, encodeInputs(extra))).toBeNull();
    expect(replayRun(track, "")).toBeNull();
    expect(replayRun(track, "zz")).toBeNull();
    expect(replayRun(track, `${clean.stream}j1`)).toBeNull();
  });

  it("refuses a run on another track", () => {
    expect(replayRun(getTrack("lantern"), clean.stream)).toBeNull();
  });
});

describe("a solo clear", () => {
  it("is a finish ahead of the deal's computer ghost, never level or behind", () => {
    expect(raceOutcome(100, 101)).toBe("ahead");
    expect(raceOutcome(101, 101)).toBe("level");
    expect(raceOutcome(102, 101)).toBe("behind");
    expect(raceOutcome(null, 101)).toBe("unfinished");
    for (const level of GAME_DIFFICULTIES) {
      const track = trackForLevel(level);
      const seed = dealSeed("racing", puzzleIdFor(level, 1));
      // Driven the way a person drives (through the board's hold ramp), close to the line's full pace.
      const fast = humanRun(track, { reactionTicks: 3 });
      expect(isClearedRacingGame(level, seed, fast.stream), level).toBe(true);
      // The ghost itself doesn't clear (level), and a slower run doesn't either.
      expect(isClearedRacingGame(level, seed, computerGhost(track, level, seed).stream)).toBe(false);
      const slow = driveRun(track, { pace: 700, mistakes: [] });
      expect(isClearedRacingGame(level, seed, slow.stream)).toBe(false);
    }
  });

  it("knows each deal's ghost from the seed alone", () => {
    const seed = dealSeed("racing", "i07");
    expect(computerGhostTicks("intermediate", seed)).toBe(computerGhost(getTrack("quarry"), "intermediate", seed).finishTicks);
  });

  it("replays the worst case far inside the guard (measured)", () => {
    // The longest stream the decoder takes: every run 2 ticks long, alternating, up to the character cap or tick cap.
    const symbols = new Uint8Array(RACING_MAX_TICKS);
    for (let i = 0; i < symbols.length; i++) symbols[i] = Math.floor(i / 2) % 2 === 0 ? 4 : 13;
    const stream = encodeInputs(symbols).slice(0, 20000).replace(/[a-u]\d*$/, "");
    const started = performance.now();
    for (const level of GAME_DIFFICULTIES) {
      const track = trackForLevel(level);
      expect(decodeInputs(stream)).not.toBeNull();
      replayRun(track, stream);
      isClearedRacingGame(level, dealSeed("racing", puzzleIdFor(level, 50)), stream);
    }
    const ms = performance.now() - started;
    // Three worst-case replays plus three computer ghosts: logged for CLAUDE.md, guarded at 2 s.
    console.log(`[racing] worst-case replay x3 + ghosts: ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThan(2000);
  });
});
