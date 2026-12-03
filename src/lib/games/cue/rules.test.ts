import { describe, expect, it } from "vitest";
import type { Ball } from "@/lib/games/cue/physics";
import {
  CUE_MATCH_MAX_SHOTS,
  ballsOn,
  canPlaceCueBall,
  newPoolGame,
  newSnookerGame,
  playCueShot,
  replayCue,
  type PoolState,
  type SnookerState,
} from "@/lib/games/cue/rules";
import type { Shot } from "@/lib/games/cue/shot";
import { POOL_FOOT_SPOT, POOL_HEAD_STRING_X, SNOOKER_COLOUR_SPOTS } from "@/lib/games/cue/table";

// The cue rules (Games hub Phase 5): fouls, groups, ball in hand, the 8-ball's early pot and the break respot (Pool);
// the ball on, colours respotted while reds remain, the clearing order and the final black (Snooker); shot data that
// isn't allowed. Every scenario is a real simulated shot (shot 22500 sends a ball from (300, 300) straight at the
// corner pocket at (0, 0) through a ball at (200, 200)).

const ball = (id: number, x: number, y: number, on = true): Ball => ({ id, x, y, on });
const shot = (angle: number, power: number, extra: Partial<Shot> = {}): Shot => ({ angle, power, side: 0, follow: 0, ...extra });
const INTO_CORNER = shot(22500, 40);

function pool(balls: Ball[], extra: Partial<PoolState> = {}): PoolState {
  return { game: "pool", balls, toMove: 0, inHand: null, shots: 5, over: false, winner: null, end: null, groups: ["solids", "stripes"], ...extra };
}
function snooker(balls: Ball[], extra: Partial<SnookerState> = {}): SnookerState {
  return { game: "snooker", balls, toMove: 0, inHand: null, shots: 5, over: false, winner: null, end: null, phase: "red", ...extra };
}

describe("pool (simplified 8-ball)", () => {
  it("racks 15 balls with the 8 in the middle and a solid and a stripe in the back corners, cue ball in hand behind the line", () => {
    const g = newPoolGame(42);
    expect(g.balls.map((b) => b.id)).toEqual([...Array(16).keys()]);
    expect(g.inHand).toBe("kitchen");
    const rack = g.balls.filter((b) => b.on);
    expect(rack).toHaveLength(15);
    const eight = g.balls[8];
    const xs = [...new Set(rack.map((b) => Math.round(b.x)))].sort((a, b) => a - b);
    expect(Math.round(eight.x)).toBe(xs[2]);
    const back = rack.filter((b) => Math.round(b.x) === xs[4]).sort((a, b) => a.y - b.y);
    const kinds = [back[0].id, back[4].id].map((id) => (id < 8 ? "solid" : "stripe")).sort();
    expect(kinds).toEqual(["solid", "stripe"]);
    expect(Math.min(...rack.map((b) => b.x))).toBeCloseTo(POOL_FOOT_SPOT.x, 6);
    // The order is the deal's: another seed racks differently, the same seed the same.
    expect(newPoolGame(42)).toEqual(g);
    expect(newPoolGame(43).balls).not.toEqual(g.balls);
  });

  it("keeps the turn after a legal pot of your own group", () => {
    const out = playCueShot(pool([ball(0, 300, 300), ball(1, 200, 200), ball(9, 1800, 900), ball(8, 1500, 600)]), INTO_CORNER)!;
    expect(out.summary).toMatchObject({ firstHit: 1, potted: [1], foul: null, continues: true });
    expect(out.state.toMove).toBe(0);
  });

  it("fouls a scratch, a miss, the wrong ball first and no cushion after contact; each gives ball in hand anywhere", () => {
    const rest = [ball(2, 1800, 900), ball(9, 1800, 300), ball(8, 1500, 600)];
    const scratch = playCueShot(pool([ball(0, 300, 300), ...rest]), INTO_CORNER)!;
    expect(scratch.summary.foul).toBe("scratch");
    const miss = playCueShot(pool([ball(0, 600, 600), ...rest]), shot(18000, 20))!;
    expect(miss.summary.foul).toBe("no_hit");
    const wrong = playCueShot(pool([ball(0, 300, 300), ball(9, 200, 200), ball(2, 1800, 900), ball(8, 1500, 600)]), INTO_CORNER)!;
    expect(wrong.summary.foul).toBe("wrong_first");
    const tap = playCueShot(pool([ball(0, 1000, 600), ball(2, 1070, 600), ball(9, 1800, 300), ball(8, 1500, 900)]), shot(0, 2))!;
    expect(tap.summary.firstHit).toBe(2);
    expect(tap.summary.foul).toBe("no_rail");
    for (const o of [scratch, miss, wrong, tap]) {
      expect(o.state.toMove).toBe(1);
      expect(o.state.inHand).toBe("table");
      expect(o.summary.continues).toBe(false);
    }
  });

  it("gives groups on the first legal pot after the break (the shooter's first ball potted), never on the break", () => {
    const open = pool([ball(0, 300, 300), ball(10, 200, 200), ball(1, 1800, 900), ball(8, 1500, 600)], { groups: null });
    const out = playCueShot(open, INTO_CORNER)!;
    expect(out.summary.groupChosen).toBe("stripes");
    expect((out.state as PoolState).groups).toEqual(["stripes", "solids"]);
    expect(out.state.toMove).toBe(0);
    // On an open table the 8 may not be hit first.
    const eightFirst = playCueShot(pool([ball(0, 300, 300), ball(8, 200, 200), ball(1, 1800, 900)], { groups: null }), INTO_CORNER)!;
    expect(eightFirst.summary.foul).toBe("wrong_first");
    expect(eightFirst.state).toMatchObject({ over: true, winner: 1, end: "lost" });
  });

  it("loses on an early 8 or an 8 with a foul, takes the game on a legal 8", () => {
    const early = playCueShot(pool([ball(0, 300, 300), ball(8, 200, 200), ball(2, 1800, 900)]), INTO_CORNER)!;
    expect(early.state).toMatchObject({ over: true, winner: 1, end: "lost" });
    const legal = playCueShot(pool([ball(0, 300, 300), ball(8, 200, 200), ball(9, 1800, 900)]), INTO_CORNER)!;
    expect(legal.state).toMatchObject({ over: true, winner: 0, end: "won" });
    const scratched = playCueShot(pool([ball(0, 400, 400), ball(8, 200, 200), ball(9, 1800, 900)]), shot(22500, 60, { follow: 3 }))!;
    expect(scratched.summary.cuePotted).toBe(true);
    expect(scratched.state).toMatchObject({ over: true, winner: 1, end: "lost" });
    // Nothing is played after the end.
    expect(playCueShot(legal.state, shot(0, 10))).toBeNull();
  });

  it("brings an 8 potted on the break back to the foot spot, and the game goes on", () => {
    const brk = pool([ball(0, 0, 0, false), ball(8, 200, 200), ball(1, 1800, 900), ball(9, 1800, 300)], { shots: 0, inHand: "kitchen", groups: null });
    const out = playCueShot(brk, shot(22500, 40, { place: { x: 300, y: 300 } }))!;
    expect(out.summary.respotted).toEqual([8]);
    expect(out.state.over).toBe(false);
    const eight = out.state.balls.find((b) => b.id === 8)!;
    expect(eight).toMatchObject({ on: true, y: POOL_FOOT_SPOT.y });
    expect(eight.x).toBeGreaterThanOrEqual(POOL_FOOT_SPOT.x);
    expect(out.summary.continues).toBe(false);
  });

  it("refuses shot data that isn't allowed: no placement when in hand, a placement when not, a spot outside the area or on a ball", () => {
    const g = newPoolGame(1);
    expect(playCueShot(g, shot(0, 50))).toBeNull();
    expect(playCueShot(g, shot(0, 50, { place: { x: POOL_HEAD_STRING_X + 50, y: 600 } }))).toBeNull();
    expect(canPlaceCueBall(g, 10, 600)).toBe(false);
    expect(canPlaceCueBall(g, 400, 600)).toBe(true);
    const placed = playCueShot(g, shot(0, 100, { place: { x: 400, y: 635 } }))!;
    expect(placed).not.toBeNull();
    const playing = pool([ball(0, 300, 300), ball(1, 900, 900), ball(8, 1500, 600)]);
    expect(playCueShot(playing, shot(0, 10, { place: { x: 300, y: 300 } }))).toBeNull();
    const inHand = pool([ball(0, 300, 300, false), ball(1, 900, 900), ball(8, 1500, 600)], { inHand: "table" });
    expect(playCueShot(inHand, shot(0, 10, { place: { x: 900, y: 900 } }))).toBeNull();
    expect(playCueShot(inHand, shot(0, 10, { place: { x: 1200, y: 300 } }))).not.toBeNull();
  });

  it("ends a match game as a draw at the shot limit", () => {
    const near = pool([ball(0, 600, 600), ball(2, 1800, 900), ball(9, 1800, 300), ball(8, 1500, 600)], { shots: CUE_MATCH_MAX_SHOTS - 1 });
    const out = playCueShot(near, shot(18000, 10))!;
    expect(out.state).toMatchObject({ over: true, winner: null, end: "limit" });
  });
});

describe("snooker (six reds, nothing counted)", () => {
  const spots = SNOOKER_COLOUR_SPOTS;
  const colours = () => spots.map((p, i) => ball(7 + i, p.x, p.y));

  it("racks six reds behind the pink and the colours on their spots, cue ball in hand in the D", () => {
    const g = newSnookerGame();
    expect(g.balls.filter((b) => b.on)).toHaveLength(12);
    expect(g.inHand).toBe("d");
    expect(g.phase).toBe("red");
    expect(ballsOn(g)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(canPlaceCueBall(g, 600, 900)).toBe(true);
    expect(canPlaceCueBall(g, 900, 900)).toBe(false);
  });

  it("pots a red then any colour, which goes back on its spot while reds remain", () => {
    const s = snooker([ball(0, 300, 300), ball(1, 200, 200), ball(2, 2800, 900), ...colours()]);
    const red = playCueShot(s, INTO_CORNER)!;
    expect(red.summary).toMatchObject({ potted: [1], foul: null, continues: true });
    expect((red.state as SnookerState).phase).toBe("colour");
    const c = snooker([ball(0, 300, 300), ball(9, 200, 200), ball(2, 2800, 900), ...colours().filter((b) => b.id !== 9)], { phase: "colour" });
    const brown = playCueShot(c, INTO_CORNER)!;
    expect(brown.summary).toMatchObject({ potted: [9], foul: null, continues: true, respotted: [9] });
    expect(brown.state.balls.find((b) => b.id === 9)).toMatchObject({ on: true, x: spots[2].x, y: spots[2].y });
    expect((brown.state as SnookerState).phase).toBe("red");
  });

  it("fouls the wrong ball first and a ball not on going in; colours come back, the other side gets ball in hand in the D", () => {
    const s = snooker([ball(0, 300, 300), ball(7, 200, 200), ball(2, 2800, 900), ...colours().filter((b) => b.id !== 7)]);
    const out = playCueShot(s, INTO_CORNER)!;
    expect(out.summary.foul).toBe("wrong_first");
    expect(out.summary.respotted).toEqual([7]);
    expect(out.state).toMatchObject({ toMove: 1, inHand: "d", phase: "red" });
    const potRed = snooker([ball(0, 300, 300), ball(2, 200, 200), ball(3, 2800, 900), ...colours()], { phase: "colour" });
    const bad = playCueShot(potRed, INTO_CORNER)!;
    expect(bad.summary.foul).toBe("wrong_first");
  });

  it("clears the colours in order once the reds are gone, keeping them down", () => {
    const s = snooker([ball(0, 300, 300), ball(7, 200, 200), ...colours().filter((b) => b.id !== 7)], { phase: "sequence" });
    expect(ballsOn(s)).toEqual([7]);
    const out = playCueShot(s, INTO_CORNER)!;
    expect(out.summary).toMatchObject({ potted: [7], foul: null, continues: true, respotted: [] });
    expect(out.state.balls.find((b) => b.id === 7)!.on).toBe(false);
    expect(ballsOn(out.state)).toEqual([8]);
    // The green while the yellow is on: a foul, and the green comes back.
    const early = snooker([ball(0, 300, 300), ball(8, 200, 200), ...colours().filter((b) => b.id !== 8)], { phase: "sequence" });
    const foul = playCueShot(early, INTO_CORNER)!;
    expect(foul.summary.foul).toBe("wrong_first");
    expect(foul.summary.respotted).toEqual([8]);
  });

  it("gives the game to whoever pots the final black legally, and to the other side when it goes in with a foul", () => {
    const last = snooker([ball(0, 300, 300), ball(12, 200, 200)], { phase: "sequence" });
    expect(playCueShot(last, INTO_CORNER)!.state).toMatchObject({ over: true, winner: 0, end: "won" });
    const withScratch = snooker([ball(0, 400, 400), ball(12, 200, 200)], { phase: "sequence", toMove: 1 });
    const out = playCueShot(withScratch, shot(22500, 60, { follow: 3 }))!;
    expect(out.summary.cuePotted).toBe(true);
    expect(out.state).toMatchObject({ over: true, winner: 0, end: "lost" });
  });

  it("respots a colour whose own spot is taken on the next free spot, never on top of a ball", () => {
    const blocked = colours().filter((b) => b.id !== 7);
    const s = snooker([ball(0, 300, 300), ball(7, 200, 200), ball(2, spots[0].x, spots[0].y), ...blocked], { phase: "colour" });
    const out = playCueShot(s, INTO_CORNER)!;
    const yellow = out.state.balls.find((b) => b.id === 7)!;
    expect(yellow.on).toBe(true);
    expect(yellow.x === spots[0].x && yellow.y === spots[0].y).toBe(false);
    for (const b of out.state.balls) {
      if (!b.on || b.id === 7) continue;
      expect(Math.hypot(b.x - yellow.x, b.y - yellow.y)).toBeGreaterThanOrEqual(2 * 26.25);
    }
  });
});

describe("replay", () => {
  it("replays a stored list to the same state as playing it, and refuses an illegal list", () => {
    let state = newPoolGame(9) as PoolState;
    const shots: Shot[] = [shot(0, 100, { place: { x: 400, y: 640 } }), shot(4000, 50), shot(25000, 40), shot(9000, 70)];
    const played: Shot[] = [];
    for (const s of shots) {
      const next = state.inHand ? { ...s, place: s.place ?? { x: 400, y: 640 } } : { ...s, place: undefined };
      const fixed: Shot = next.place ? next : { angle: s.angle, power: s.power, side: 0, follow: 0 };
      const out = playCueShot(state, fixed);
      if (!out) continue;
      played.push(fixed);
      state = out.state as PoolState;
    }
    expect(replayCue("pool", 9, played)).toEqual(state);
    expect(replayCue("pool", 9, [shot(0, 100)])).toBeNull();
  });
});
