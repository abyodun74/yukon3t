import { describe, expect, it } from "vitest";
import { UNITS_PER_M } from "@/lib/games/racing/fixed";
import { CHECKPOINTS_PER_LAP, SAMPLE_M, TRACK_KEYS, getTrack, isTrackKey, trackChecksum } from "@/lib/games/racing/tracks";
import { RACING_TRACK_FOR_LEVEL } from "@/lib/games/racing/solo";

// Ghost Racing's three original tracks (tracks.ts): built the same everywhere (pinned checksums), closed loops sampled
// evenly, checkpoints in order with the finish line first, three genuinely different layouts, and no part of a track
// close enough to another part for their barriers to touch (so there is no way across: no shortcut).

const PINNED: Record<(typeof TRACK_KEYS)[number], { checksum: number; n: number; lap: number; laps: number }> = {
  harbour: { checksum: 3554302965, n: 229, lap: 685, laps: 3 },
  quarry: { checksum: 1697634494, n: 355, lap: 1065, laps: 2 },
  lantern: { checksum: 4094887404, n: 287, lap: 862, laps: 2 },
};

describe("tracks", () => {
  it("are built identically every time (pinned)", () => {
    for (const key of TRACK_KEYS) {
      const t = getTrack(key);
      expect({ checksum: trackChecksum(t), n: t.n, lap: t.lapMetres, laps: t.laps }, key).toEqual(PINNED[key]);
    }
  });

  it("give one track to each level", () => {
    expect(RACING_TRACK_FOR_LEVEL).toEqual({ beginner: "harbour", intermediate: "quarry", expert: "lantern" });
    expect(isTrackKey("quarry")).toBe(true);
    expect(isTrackKey("monaco")).toBe(false);
  });

  it("are closed loops of evenly spaced integer points", () => {
    for (const key of TRACK_KEYS) {
      const t = getTrack(key);
      for (let i = 0; i < t.n; i++) {
        expect(Number.isInteger(t.px[i]) && Number.isInteger(t.py[i])).toBe(true);
        expect(t.px[(i + 1) % t.n] - t.px[i]).toBe(t.dx[i]);
        expect(Math.abs(t.len[i] / UNITS_PER_M - SAMPLE_M)).toBeLessThan(0.6);
      }
    }
  });

  it("place the checkpoints in order round the lap, the finish line first", () => {
    for (const key of TRACK_KEYS) {
      const t = getTrack(key);
      expect(t.checkpoints).toHaveLength(CHECKPOINTS_PER_LAP);
      expect(t.checkpoints[0]).toBe(0);
      for (let c = 1; c < t.checkpoints.length; c++) expect(t.checkpoints[c]).toBeGreaterThan(t.checkpoints[c - 1]);
      expect(t.checkpoints.at(-1)!).toBeLessThan(t.n);
    }
  });

  it("keep every part of a track far enough from every other part that their barriers never meet", () => {
    for (const key of TRACK_KEYS) {
      const t = getTrack(key);
      let closest = Infinity;
      let where = "";
      for (let i = 0; i < t.n; i++) {
        for (let j = i + 1; j < t.n; j++) {
          const along = Math.min(j - i, t.n - (j - i));
          if (along < 10) continue; // within 30 m along the road: the same bend
          const dist = Math.sqrt((t.px[i] - t.px[j]) ** 2 + (t.py[i] - t.py[j]) ** 2);
          if (dist < closest) {
            closest = dist;
            where = `${i}-${j}`;
          }
        }
      }
      expect(closest, `${key} ${where}`).toBeGreaterThan(2 * t.barrier);
    }
  });

  it("are genuinely different: an oval-ish loop, a hairpin and chicane mix, and a technical sequence", () => {
    const harbour = getTrack("harbour");
    const quarry = getTrack("quarry");
    const lantern = getTrack("lantern");
    expect(harbour.corners.some((c) => c.kind === "hairpin")).toBe(false);
    expect(harbour.corners.length).toBeLessThanOrEqual(6);
    // A chicane (a left straight after a right, or the other way, on the main straight) and two hairpin-or-tight bends.
    expect(quarry.corners.filter((c) => c.kind !== "bend").length).toBeGreaterThanOrEqual(2);
    expect(quarry.corners.slice(0, 3).map((c) => c.dir)).toContain("left");
    // The most bends of the three, and the slowest corner of all.
    expect(lantern.corners.length).toBeGreaterThan(harbour.corners.length);
    expect(Math.min(...harbour.targetSpeed)).toBeGreaterThan(Math.min(...quarry.targetSpeed));
    expect(Math.min(...harbour.targetSpeed)).toBeGreaterThan(Math.min(...lantern.targetSpeed));
  });
});
