import { describe, expect, it } from "vitest";
import { chooseCueBotShot, CUE_BOT_VERSION } from "@/lib/games/cue/bot";
import { dealSeed } from "@/lib/games/deals";
import { puzzleIdFor } from "@/lib/games/progress";
import { aimGuide } from "@/lib/games/cue/aim";
import { ballLook, contrast, CUE_COLORS } from "@/lib/games/cue/palette";
import { formatShotList, type Shot } from "@/lib/games/cue/shot";
import {
  CUE_SOLO_MAX_PLAYER_SHOTS,
  isClearedCueGame,
  newSoloGame,
  replaySoloCue,
  restoreSoloCue,
  soloComputerShot,
  soloOutcome,
  soloPlayerShot,
  soloPlayerShots,
  type SoloGame,
} from "@/lib/games/cue/solo";
import { createCueSaveStore, restoreCueGame, withCueGame } from "@/lib/games/cue/saved";
import { POOL_TABLE, type CueGameKey } from "@/lib/games/cue/table";
import type { GameDifficulty } from "@/lib/games/progress";

// Solo cue games (Games hub Phase 5): replaying the player's shots against the computer gives exactly the live game
// (a fuzz over many seeded games, both tables, every level), a clear is the player taking the game, illegal or extra
// shots are refused, saved games restore by the rules only; plus the aim guide and the table colours.

const BREAK = { pool: { x: 400, y: 635 }, snooker: { x: 600, y: 860 } } as const;

/** A live solo game whose player is itself a computer of `playerLevel` (a different seed), as the board would play it. */
function liveSolo(game: CueGameKey, level: GameDifficulty, seed: number, playerLevel: GameDifficulty): SoloGame {
  const solo = newSoloGame(game, seed);
  soloPlayerShot(solo, { angle: 0, power: 100, side: 0, follow: 0, place: BREAK[game] });
  while (soloOutcome(solo) === "playing") {
    if (solo.state.toMove === 1) soloComputerShot(solo, level, seed);
    else soloPlayerShot(solo, chooseCueBotShot(solo.state, playerLevel, seed ^ 0x5a5a, solo.steps.length));
  }
  return solo;
}

describe("solo replay", () => {
  it("replays the player's shots to exactly the live game (fuzz: both tables, every level, many seeds)", () => {
    let cleared = 0;
    for (const game of ["pool", "snooker"] as const) {
      for (const level of ["beginner", "intermediate", "expert"] as const) {
        for (let n = 0; n < 4; n++) {
          const seed = dealSeed(game, puzzleIdFor(level, n + 1));
          const live = liveSolo(game, level, seed, n % 2 === 0 ? "expert" : "beginner");
          const replay = replaySoloCue(game, level, seed, soloPlayerShots(live))!;
          expect(replay).not.toBeNull();
          expect(JSON.stringify(replay.state)).toBe(JSON.stringify(live.state));
          expect(replay.steps.map((s) => s.shot)).toEqual(live.steps.map((s) => s.shot));
          expect(isClearedCueGame(game, level, seed, soloPlayerShots(live))).toBe(soloOutcome(live) === "cleared");
          if (soloOutcome(live) === "cleared") cleared++;
        }
      }
    }
    expect(cleared).toBeGreaterThan(0);
  }, 120_000);

  it("refuses a shot that isn't allowed, a shot after the end, and more shots than the cap", () => {
    const seed = dealSeed("pool", "b01");
    expect(replaySoloCue("pool", "beginner", seed, [{ angle: 0, power: 100, side: 0, follow: 0 }])).toBeNull();
    const live = liveSolo("pool", "beginner", seed, "expert");
    const shots = soloPlayerShots(live);
    expect(replaySoloCue("pool", "beginner", seed, [...shots, { angle: 0, power: 10, side: 0, follow: 0 }])).toBeNull();
    const tooMany: Shot[] = Array.from({ length: CUE_SOLO_MAX_PLAYER_SHOTS.pool + 1 }, () => ({ angle: 0, power: 1, side: 0, follow: 0 }));
    expect(replaySoloCue("pool", "beginner", seed, tooMany)).toBeNull();
    expect(isClearedCueGame("pool", "beginner", seed, [])).toBe(false);
  });

  it("restores a saved full list by the rules only, refusing one where a side shot out of turn", () => {
    const seed = dealSeed("snooker", "b02");
    const live = liveSolo("snooker", "beginner", seed, "beginner");
    const all = live.steps.map((s) => ({ shot: s.shot, by: s.by }));
    expect(JSON.stringify(restoreSoloCue("snooker", seed, all)!.state)).toBe(JSON.stringify(live.state));
    const swapped = all.map((s, i) => (i === 0 ? { ...s, by: "computer" as const } : s));
    expect(restoreSoloCue("snooker", seed, swapped)).toBeNull();
  });
});

describe("saved solo cue games", () => {
  it("keeps an unfinished game per level, drops other computer versions, stale tickets and malformed entries", () => {
    const seed = dealSeed("pool", "i03");
    const solo = newSoloGame("pool", seed);
    soloPlayerShot(solo, { angle: 0, power: 100, side: 0, follow: 0, place: BREAK.pool });
    while (solo.state.toMove === 1 && !solo.state.over) soloComputerShot(solo, "intermediate", seed);
    const now = Date.now();
    const entry = {
      dealId: "i03",
      ticket: "t",
      receivedAt: now - 1000,
      bot: CUE_BOT_VERSION,
      shots: formatShotList(solo.steps.map((s) => s.shot)),
      by: solo.steps.map((s) => (s.by === "you" ? "y" : "c")).join(""),
    };
    const restored = restoreCueGame("pool", entry, "intermediate", now);
    expect(restored?.solo.state).toEqual(solo.state);
    expect(restoreCueGame("pool", { ...entry, bot: CUE_BOT_VERSION + 1 }, "intermediate", now)).toBeNull();
    expect(restoreCueGame("pool", { ...entry, receivedAt: now - 8 * 24 * 3600 * 1000 }, "intermediate", now)).toBeNull();
    expect(restoreCueGame("pool", { ...entry, by: entry.by.slice(1) }, "intermediate", now)).toBeNull();
    expect(restoreCueGame("pool", entry, "beginner", now)).toBeNull();
    expect(restoreCueGame("snooker", entry, "intermediate", now)).toBeNull();
    const memory = new Map<string, string>();
    const store = createCueSaveStore("pool", () => ({
      getItem: (k) => memory.get(k) ?? null,
      setItem: (k, v) => void memory.set(k, v),
      removeItem: (k) => void memory.delete(k),
    }));
    store.write("k", withCueGame(null, "intermediate", entry));
    expect(store.read("k")?.levels.intermediate).toEqual(entry);
    memory.set("k", "{nope");
    expect(store.read("k")).toBeNull();
  });
});

describe("aim guide and colours", () => {
  it("finds the first ball along the aim and the ghost-ball contact, else the cushion", () => {
    const balls = [
      { id: 0, x: 500, y: 600, on: true },
      { id: 3, x: 900, y: 600, on: true },
    ];
    const g = aimGuide(POOL_TABLE, balls, { x: 500, y: 600 }, 0);
    expect(g.targetId).toBe(3);
    expect(g.ghost.x).toBeCloseTo(900 - 2 * POOL_TABLE.ballRadius, 6);
    expect(g.objectDir!.x).toBeCloseTo(1, 6);
    const wall = aimGuide(POOL_TABLE, balls, { x: 500, y: 600 }, 18000);
    expect(wall.targetId).toBeNull();
    expect(wall.ghost.x).toBeCloseTo(POOL_TABLE.ballRadius, 6);
  });

  it("labels every numbered ball 4.5:1, shows every ball 3:1 against its cloth (body or rim), and lines 3:1", () => {
    for (const game of ["pool", "snooker"] as const) {
      const cloth = CUE_COLORS[game].cloth;
      expect(contrast(CUE_COLORS[game].line, cloth)).toBeGreaterThanOrEqual(3);
      for (let id = 0; id <= (game === "pool" ? 15 : 12); id++) {
        const look = ballLook(game, id);
        if (look.label) expect(contrast(CUE_COLORS.labelInk, CUE_COLORS.labelDisc)).toBeGreaterThanOrEqual(4.5);
        const seen = Math.max(contrast(look.stripe ? "#ffffff" : look.body, cloth), contrast(look.rim, cloth));
        expect(seen, `${game} ${id}`).toBeGreaterThanOrEqual(3);
      }
      // Pool: solids and stripes are told apart by the band and the number, never colour alone.
      if (game === "pool") for (let n = 1; n <= 7; n++) expect(ballLook("pool", n + 8)).toMatchObject({ stripe: true, body: ballLook("pool", n).body, label: String(n + 8) });
      // Snooker colours carry their clearing-order number; reds and the cue ball carry none.
      if (game === "snooker") expect([7, 8, 9, 10, 11, 12].map((id) => ballLook(game, id).label)).toEqual(["1", "2", "3", "4", "5", "6"]);
    }
    expect(contrast(CUE_COLORS.aim, CUE_COLORS.pool.cloth)).toBeGreaterThanOrEqual(3);
    expect(contrast(CUE_COLORS.aimInvalid, CUE_COLORS.snooker.cloth)).toBeGreaterThanOrEqual(3);
  });
});
