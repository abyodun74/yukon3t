import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createPlaybackTracker, type BowlingRenderer, type PlaybackItem } from "@/components/games/bowling-renderer";

// A throw's playback survives a renderer swap: when the 3D lane's WebGL context is lost mid-throw, its dispose() drops
// the playback without calling onDone, the lane goes flat, and the flat renderer must play the same throw to its end so
// the queue (bowling-playback.ts) hears it is done and the next turn can start. Without this the lane froze until Skip.

function fakeRenderer(kind: "3d" | "2d") {
  const plays: (() => void)[] = [];
  let stops = 0;
  const r: BowlingRenderer = {
    kind,
    setScene: () => {},
    play: (_frames, _falls, onDone) => void plays.push(onDone),
    stop: () => void stops++,
    toLane: () => null,
    resize: () => {},
    dispose: () => {
      // Like bowling-three.ts: the playback is dropped, its onDone never called.
      plays.length = 0;
    },
  };
  return { r, plays, stops: () => stops };
}

const item = (key: number): PlaybackItem => ({ key, before: 0x3ff, ballColor: "#1d4ed8", frames: [], falls: [] });

describe("the playback tracker", () => {
  it("hands a throw to a renderer once, however often the lane re-renders", () => {
    const t = createPlaybackTracker();
    const three = fakeRenderer("3d");
    const done: number[] = [];
    expect(t.sync(three.r, item(1), (k) => done.push(k))).toBe(true);
    expect(t.sync(three.r, item(1), (k) => done.push(k))).toBe(false);
    expect(three.plays).toHaveLength(1);
    three.plays[0]();
    expect(done).toEqual([1]);
  });

  it("replays the in-flight throw on the flat lane after the 3D one is lost mid-throw, and the queue still finishes", () => {
    const t = createPlaybackTracker();
    const three = fakeRenderer("3d");
    const flat = fakeRenderer("2d");
    const done: number[] = [];
    const onDone = (k: number) => done.push(k);
    // A queue of two throws, the first playing on the 3D lane when its context is lost.
    const queue = [item(7), item(8)];
    t.sync(three.r, queue[0], onDone);
    three.r.dispose();
    expect(done).toEqual([]);
    // The lane re-runs its playback effect with the new renderer (kind 3d -> 2d).
    expect(t.sync(flat.r, queue[0], onDone)).toBe(true);
    flat.plays[0]();
    expect(done).toEqual([7]);
    // The queue moves on and the next throw plays on the flat lane too.
    t.sync(flat.r, queue[1], onDone);
    flat.plays[1]();
    expect(done).toEqual([7, 8]);
  });

  it("forgets a throw taken away early (Skip), so the caller stops the renderer", () => {
    const t = createPlaybackTracker();
    const flat = fakeRenderer("2d");
    expect(t.clear()).toBe(false);
    t.sync(flat.r, item(3), () => {});
    expect(t.clear()).toBe(true);
    expect(t.sync(flat.r, item(3), () => {})).toBe(true);
  });

  it("is what the lane uses, re-run whenever the renderer kind changes", () => {
    const lane = readFileSync(path.join(process.cwd(), "src/components/games/bowling-lane.tsx"), "utf8");
    expect(lane).toMatch(/tracker\.sync\(r, playback, onPlaybackDone, startSound, prefersReducedMotion\(\)\);\n  \}, \[playback, kind, onPlaybackDone, tracker\]\);/);
    expect(lane).toMatch(/if \(tracker\.clear\(\)\) r\.stop\(\);/);
    expect(lane).not.toMatch(/playingKey/);
    // The 3D renderer's context loss is what triggers the swap.
    expect(lane).toMatch(/webglKnown = false;\n\s*goFlat\(\);/);
    expect(lane).toMatch(/setKind\("2d"\)/);
  });
});
