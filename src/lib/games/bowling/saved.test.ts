import { describe, expect, it } from "vitest";
import { DEAL_TICKET_MAX_AGE_MS, dealSeed } from "@/lib/games/deals";
import { FULL_RACK } from "@/lib/games/bowling/physics";
import { formatRolls, type Roll } from "@/lib/games/bowling/roll";
import { playThrow } from "@/lib/games/bowling/game";
import { BOWLING_BOT_VERSION } from "@/lib/games/bowling/bot";
import { computerAim, newBowlingSolo, playerRolls } from "@/lib/games/bowling/solo";
import { PERFECT_GAME, createBowlingSaveStore, restoreBowlingGame, withBest, withBowlingGame } from "@/lib/games/bowling/saved";

// Solo Bowling kept on this device: only an unfinished game (or one taken, until its check) of the right level, the
// same computer version and a usable ticket comes back; the person's own highest total per level is kept only when it
// is a whole number 0..300 and higher than before, and only on this device.

const NOW = Date.now();
const seed = dealSeed("bowling", "b03");
const straight: Roll = { x: 0, a: 0, p: 70, h: 0 };

function playedRolls(count: number): string {
  let g = newBowlingSolo(seed);
  while (g.turn !== null && playerRolls(g).length < count) g = playThrow(g, g.turn === 1 ? computerAim(g, "beginner")! : straight)!.game;
  return formatRolls(playerRolls(g));
}

const game = { dealId: "b03", ticket: "t".repeat(40), receivedAt: NOW - 1000, bot: BOWLING_BOT_VERSION, rolls: playedRolls(4) };

describe("saved Bowling games", () => {
  it("restore a legal unfinished game, replayed with the computer", () => {
    const r = restoreBowlingGame(game, "beginner", NOW)!;
    expect(r.saved).toEqual(game);
    expect(playerRolls(r.game)).toHaveLength(4);
    expect(r.game.turn).not.toBeNull();
  });

  it("drop another level, a bad deal id, another computer version, an old ticket, an empty or tampered list", () => {
    expect(restoreBowlingGame(game, "expert", NOW)).toBeNull();
    expect(restoreBowlingGame({ ...game, dealId: "b00" }, "beginner", NOW)).toBeNull();
    expect(restoreBowlingGame({ ...game, bot: BOWLING_BOT_VERSION + 1 }, "beginner", NOW)).toBeNull();
    expect(restoreBowlingGame({ ...game, ticket: "" }, "beginner", NOW)).toBeNull();
    expect(restoreBowlingGame({ ...game, receivedAt: NOW - DEAL_TICKET_MAX_AGE_MS }, "beginner", NOW)).toBeNull();
    expect(restoreBowlingGame({ ...game, rolls: "" }, "beginner", NOW)).toBeNull();
    expect(restoreBowlingGame({ ...game, rolls: "x0a0p0h0" }, "beginner", NOW)).toBeNull();
    expect(restoreBowlingGame({ ...game, rolls: Array(22).fill("x0a0p50h0").join(" ") }, "beginner", NOW)).toBeNull();
    expect(restoreBowlingGame(null, "beginner", NOW)).toBeNull();
  });

  it("keep the own highest total per level only when higher, and only whole numbers 0..300", () => {
    let s = withBest(null, "beginner", 120);
    expect(s.best.beginner).toBe(120);
    s = withBest(s, "beginner", 90);
    expect(s.best.beginner).toBe(120);
    s = withBest(s, "beginner", 151);
    expect(s.best.beginner).toBe(151);
    for (const bad of [-1, 301, 12.5, Number.NaN]) expect(withBest(s, "expert", bad).best.expert).toBeUndefined();
    expect(withBest(s, "expert", PERFECT_GAME).best.expert).toBe(300);
    // Saving or clearing a level's game keeps the totals.
    expect(withBowlingGame(s, "beginner", game).best.beginner).toBe(151);
    expect(withBowlingGame(s, "beginner", null).best.beginner).toBe(151);
  });

  it("round-trip through a device store; a malformed best is dropped", () => {
    const memory = new Map<string, string>();
    const storage = { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) };
    const store = createBowlingSaveStore(() => storage);
    store.write("k", withBest(withBowlingGame(null, "beginner", game), "beginner", 133));
    const back = store.read("k")!;
    expect(back.levels.beginner?.dealId).toBe("b03");
    expect(back.best.beginner).toBe(133);
    const raw = JSON.parse(memory.get("k")!);
    raw.best = { beginner: 999, intermediate: "200", expert: 180 };
    memory.set("k", JSON.stringify(raw));
    expect(store.read("k")!.best).toEqual({ expert: 180 });
    expect(FULL_RACK).toBe(0x3ff);
  });
});
