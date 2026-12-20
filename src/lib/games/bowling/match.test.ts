import { describe, expect, it } from "vitest";
import { hashString, seededRandom } from "@/lib/games/seeded";
import { matchRandom } from "@/lib/games/match-random";
import { FULL_RACK, countPins, simulateRoll } from "@/lib/games/bowling/physics";
import { formatRoll, parseRolls, type Roll } from "@/lib/games/bowling/roll";
import { newBowlingGame, playThrow, releaseWobble, wobbleRange, type WobbleSource } from "@/lib/games/bowling/game";
import {
  BOWLING_MATCH_MAX_THROWS,
  BOWLING_QUICK_MAX_THROWS,
  bowlingMatchOutcome,
  bowlingMatchView,
  playBowlingMatch,
  replayBowlingMatch,
  type BowlingMatchServices,
} from "@/lib/games/bowling/match";
import { BOWLING_QUICK_LEVEL, BOWLING_QUICK_THROWS, bowlingFormatOf } from "@/lib/games/bowling/format";

// Bowling online (part 1): the match adapter. Whole games by the rules (a perfect game, all gutters, spares, strikes and
// the tenth frame's bonus balls), turn order by whole frames, the end on the two totals (a tie is a draw), the server's
// release wobble from the match secret (depends on the secret and the throw, identical for the same ones, never the
// solo seed path), a pinned determinism corpus, the view a browser replays each throw from, and solo play unchanged.

/** No wobble at all (every pick lands on 0), so a test can aim exactly. */
const still: BowlingMatchServices = { wobble: () => () => 0.5 };
/** The wobble the server uses: matches-data.ts matchContext. */
const secretWobble = (secret: string): BowlingMatchServices => {
  const random = matchRandom(secret);
  return { wobble: (player, index) => random(`release:${player}:${index}`) };
};
const SECRET_A = "0a".repeat(32);
const SECRET_B = "b0".repeat(32);

/** The computer's strike line, which strikes from a full rack (physics.test.ts), and a throw straight into the gutter. */
const STRIKE = "x150a46p72h-2";
const GUTTER = "x400a600p50h3";

let keySeq = 0;
const freshKey = () => `test-${++keySeq}`;

/** Plays tokens chosen by `pick(player, ballInTurn)` until the game ends; returns the moves and the players in order. */
function playOut(services: BowlingMatchServices, pick: (player: number, ball: number, standing: number) => string) {
  const key = freshKey();
  let moves = "";
  const order: number[] = [];
  let ball = 0;
  let last: number | null = null;
  for (let guard = 0; guard < 100; guard++) {
    const game = replayBowlingMatch(moves, services, key)!;
    if (game.turn === null) return { moves, order, game, key };
    ball = game.turn === last ? ball + 1 : 0;
    last = game.turn;
    order.push(game.turn);
    const out = playBowlingMatch(moves, pick(game.turn, ball, game.standing), services, key);
    if (!out.ok) throw new Error(out.reason);
    moves = out.moves;
  }
  throw new Error("never ended");
}

describe("whole games by the rules", () => {
  it("a perfect game for both (12 strikes each, turns alternating by frame, three balls each in the tenth) is a draw at 300", () => {
    const { order, game, moves } = playOut(still, () => STRIKE);
    expect(order).toEqual([...Array.from({ length: 9 }, () => [0, 1]).flat(), 0, 0, 0, 1, 1, 1]);
    expect(moves.split(" ")).toHaveLength(24);
    const view = bowlingMatchView(game);
    expect(view.sheets.map((s) => s.total)).toEqual([300, 300]);
    expect(view.sheets[0].frames[9].marks).toEqual(["X", "X", "X"]);
    expect(view.over).toBe(true);
    expect(view.turn).toBeNull();
    expect(bowlingMatchOutcome(game)).toEqual({ over: true, winner: null });
  });

  it("all gutters for both: two balls a frame each, 40 throws, a 0-0 draw", () => {
    const { order, game } = playOut(still, () => GUTTER);
    expect(order).toEqual(Array.from({ length: 10 }, () => [0, 0, 1, 1]).flat());
    const view = bowlingMatchView(game);
    expect(view.sheets.map((s) => s.total)).toEqual([0, 0]);
    expect(view.throws.every((t) => t.gutter && t.down === 0 && t.before === FULL_RACK)).toBe(true);
    expect(view.sheets[1].frames[0].marks).toEqual(["-", "-"]);
    expect(bowlingMatchOutcome(game)).toEqual({ over: true, winner: null });
  });

  it("strikes against spares: the striker keeps one ball a frame, the spare bowler two, the tenth's bonus balls stay with their bowler; the higher total takes it", () => {
    // Player 0 strikes every ball; player 1 throws a gutter, then the strike line at the full rack (a spare), and in the
    // tenth a third (bonus) ball into the gutter.
    const { order, game } = playOut(still, (player, ball) => (player === 0 ? STRIKE : ball === 1 ? STRIKE : GUTTER));
    expect(order).toEqual([...Array.from({ length: 9 }, () => [0, 1, 1]).flat(), 0, 0, 0, 1, 1, 1]);
    const view = bowlingMatchView(game);
    expect(view.sheets[1].frames[0].marks).toEqual(["-", "/"]);
    expect(view.sheets[1].frames[9].marks).toEqual(["-", "/", "-"]);
    expect(view.sheets.map((s) => s.total)).toEqual([300, 100]);
    expect(bowlingMatchOutcome(game)).toEqual({ over: true, winner: 0 });
    // The other way round: the second player takes it.
    const swapped = playOut(still, (player, ball) => (player === 1 ? STRIKE : ball === 1 ? STRIKE : GUTTER));
    expect(bowlingMatchOutcome(swapped.game)).toEqual({ over: true, winner: 1 });
    expect(bowlingMatchView(swapped.game).sheets.map((s) => s.total)).toEqual([100, 300]);
  });

  it("an open tenth frame ends a player's game after two balls; a spare earns exactly one more; a strike two more", () => {
    // Both gutter the first nine frames; then player 0 spares the tenth (one bonus ball), player 1 strikes it (two).
    const services = still;
    const key = freshKey();
    const nine = Array.from({ length: 9 }, () => [GUTTER, GUTTER, GUTTER, GUTTER]).flat();
    let moves = nine.join(" ");
    const play = (token: string) => {
      const out = playBowlingMatch(moves, token, services, key);
      if (!out.ok) throw new Error(out.reason);
      moves = out.moves;
      return out.game;
    };
    expect(play(GUTTER).turn).toBe(0);
    expect(play(STRIKE).turn).toBe(0); // the spare: one bonus ball
    expect(play(GUTTER).turn).toBe(1);
    expect(play(STRIKE).turn).toBe(1); // a strike: two more
    expect(play(STRIKE).turn).toBe(1);
    const end = play(GUTTER);
    expect(end.turn).toBeNull();
    expect(bowlingMatchView(end).sheets.map((s) => s.total)).toEqual([10, 20]);
    expect(bowlingMatchOutcome(end)).toEqual({ over: true, winner: 1 });
    expect(playBowlingMatch(moves, STRIKE, services, key)).toEqual({ ok: false, reason: "game_over" });
  });

  it("holds at most 21 throws a player (42 in all), and nothing after the end", () => {
    // Gutter + spare in every frame, tenth included, for both: 21 throws each.
    const { moves, game } = playOut(still, (_p, ball) => (ball === 1 ? STRIKE : GUTTER));
    expect(moves.split(" ")).toHaveLength(BOWLING_MATCH_MAX_THROWS);
    expect(BOWLING_MATCH_MAX_THROWS).toBe(42);
    expect(game.counts.map((c) => c.length)).toEqual([21, 21]);
    expect(replayBowlingMatch(`${moves} ${GUTTER}`, still, freshKey())).toBeNull();
  });
});

describe("tokens and stored lists", () => {
  it("refuses anything but one canonical, in-range throw token", () => {
    for (const bad of ["", "e2e4", "a17950p62s0f-1", "a", "P77C78A", "x0a0p0h0", "x-0a0p50h0", "x401a0p50h0", "x0a0p50h0 x0a0p50h0", " x0a0p50h0", 3 as never]) {
      expect(playBowlingMatch("", bad, still, freshKey()), String(bad)).toEqual({ ok: false, reason: "bad_token" });
    }
    expect(playBowlingMatch("", "x0a0p50h0", still, freshKey())).toMatchObject({ ok: true, moves: "x0a0p50h0" });
  });

  it("replays a stored list or answers null for a malformed or over-long one", () => {
    expect(replayBowlingMatch("", still, freshKey())).toMatchObject({ turn: 0, throws: [], standing: FULL_RACK });
    for (const bad of ["x0a0p50h0  x0a0p50h0", "x0a0p50h0 junk", "x01a0p50h0", Array(43).fill(GUTTER).join(" ")]) {
      expect(replayBowlingMatch(bad, still, freshKey()), bad).toBeNull();
    }
  });

  it("stores the AIMED tokens only, while the game is played with the released throws", () => {
    const services = secretWobble(SECRET_A);
    const key = freshKey();
    const out = playBowlingMatch("", "x0a0p100h0", services, key);
    if (!out.ok) throw new Error(out.reason);
    expect(out.moves).toBe("x0a0p100h0");
    const t = out.game.throws[0];
    expect(t.aimed).toEqual({ x: 0, a: 0, p: 100, h: 0 });
    expect(formatRoll(t.released)).not.toBe("x0a0p100h0");
  });
});

describe("the release wobble from the match secret", () => {
  const aimed = Array.from({ length: 21 }, (_, i) => `x${(i % 5) * 20}a${i * 3}p${60 + i}h0`).join(" ");
  const rel = (secret: string, moves = aimed) => replayBowlingMatch(moves, secretWobble(secret), freshKey())!.throws.map((t) => t.released);

  it("depends on the secret: another secret releases the same aimed throws differently; the same secret identically", () => {
    expect(rel(SECRET_A)).toEqual(rel(SECRET_A));
    expect(rel(SECRET_A)).not.toEqual(rel(SECRET_B));
  });

  it("depends on the player and their throw index, and stays within the solo wobble's range (curve untouched)", () => {
    const random = matchRandom(SECRET_A);
    const draw = (p: number, i: number) => {
      const g = random(`release:${p}:${i}`);
      return [g(), g(), g()];
    };
    expect(draw(0, 0)).not.toEqual(draw(0, 1));
    expect(draw(0, 0)).not.toEqual(draw(1, 0));
    const game = replayBowlingMatch(aimed, secretWobble(SECRET_A), freshKey())!;
    for (const t of game.throws) {
      const w = wobbleRange(t.aimed.p);
      expect(Math.abs(t.released.x - t.aimed.x)).toBeLessThanOrEqual(w.x);
      expect(Math.abs(t.released.a - t.aimed.a)).toBeLessThanOrEqual(w.angle);
      expect(Math.abs(t.released.p - t.aimed.p)).toBeLessThanOrEqual(w.power);
      expect(t.released.h).toBe(t.aimed.h);
    }
  });

  it("is exactly the label stream the server reads: release:<player>:<that player's throw index>", () => {
    const game = replayBowlingMatch(aimed, secretWobble(SECRET_A), freshKey())!;
    const random = matchRandom(SECRET_A);
    const seen = [0, 0];
    for (const t of game.throws) {
      const g = random(`release:${t.player}:${seen[t.player]++}`);
      const w = wobbleRange(t.aimed.p);
      const pick = (r: number) => Math.floor(g() * (2 * r + 1)) - r;
      expect(t.released.x - t.aimed.x).toBe(pick(w.x));
      expect(t.released.a - t.aimed.a).toBe(pick(w.angle));
      expect(t.released.p - t.aimed.p).toBe(pick(w.power));
    }
  });

  it("never uses the solo seed path, and leaves solo play (no wobble source) exactly as before", () => {
    // A match game's seed field is a fixed 0: its releases are NOT the seed-0 solo releases.
    const game = replayBowlingMatch(aimed, secretWobble(SECRET_A), freshKey())!;
    expect(game.seed).toBe(0);
    let solo = newBowlingGame(2, 0);
    for (const roll of parseRolls(aimed, 42)!) if (solo.turn !== null) solo = playThrow(solo, roll)!.game;
    expect(game.throws.map((t) => t.released)).not.toEqual(solo.throws.map((t) => t.released));
    expect(solo.throws[0].released).toEqual(releaseWobble(solo.throws[0].aimed, 0, 0, 0));
    // Default = the seed's own wobble (releaseWobble), identical to passing that very source explicitly.
    const seedSource: WobbleSource = (p, i) => seededRandom(hashString(`yukon3t.games.bowling.release:${1234}:${p}:${i}`));
    let a = newBowlingGame(2, 1234);
    let b = newBowlingGame(2, 1234);
    for (const roll of parseRolls(aimed, 42)!) {
      if (a.turn === null) break;
      a = playThrow(a, roll)!.game;
      b = playThrow(b, roll, false, seedSource)!.game;
    }
    expect(a).toEqual(b);
  });

  it("pins a solo game played without a wobble source (the default path is unchanged by the match code)", () => {
    const rng = seededRandom(2026);
    let g = newBowlingGame(2, 4242);
    while (g.turn !== null) {
      const int = (lo: number, hi: number) => lo + Math.floor(rng() * (hi - lo + 1));
      g = playThrow(g, { x: int(-150, 150), a: int(-150, 150), p: int(40, 100), h: int(-3, 3) })!.game;
    }
    expect(fingerprint(g.throws)).toBe(SOLO_PIN.fingerprint);
    expect(g.counts.map((c) => c.reduce((s, n) => s + n, 0))).toEqual(SOLO_PIN.pins);
  });
});

/** FNV-1a over every throw's released ints, pins before and down, and gutter flag. */
function fingerprint(throws: readonly { released: Roll; before: number; down: number; gutter: boolean }[]): number {
  return hashString(throws.map((t) => `${formatRoll(t.released)}/${t.before}/${t.down}/${t.gutter ? 1 : 0}`).join(","));
}

/** Computed with the solo code as it was before Bowling online (HEAD a7651a4's game.ts), and again after: identical. */
const SOLO_PIN = { fingerprint: 3133229334, pins: [85, 107] };

/** Seeded match games through the server's secret wobble: the results are pinned (a physics or wobble change shows). */
const CORPUS = [
  { secret: "01".repeat(32), seed: 1 },
  { secret: "7f".repeat(32), seed: 2 },
  { secret: "c3".repeat(32), seed: 3 },
  { secret: "5e".repeat(32), seed: 4 },
];
const CORPUS_PINS: { fingerprint: number; totals: number[] }[] = [
  { fingerprint: 836022582, totals: [104, 116] },
  { fingerprint: 1256605015, totals: [112, 83] },
  { fingerprint: 4060814352, totals: [137, 109] },
  { fingerprint: 1076695303, totals: [82, 81] },
];

describe("determinism corpus", () => {
  function corpusGame(secret: string, seed: number) {
    const rng = seededRandom(seed);
    const int = (lo: number, hi: number) => lo + Math.floor(rng() * (hi - lo + 1));
    return playOut(secretWobble(secret), () => formatRoll({ x: int(-200, 200), a: int(-200, 200), p: int(30, 100), h: int(-3, 3) }));
  }

  it("plays the same games, throw for throw and pin for pin, every time (pinned)", () => {
    const results = CORPUS.map(({ secret, seed }) => {
      const { game } = corpusGame(secret, seed);
      return { fingerprint: fingerprint(game.throws), totals: bowlingMatchView(game).sheets.map((s) => s.total) };
    });
    expect(results).toEqual(CORPUS_PINS);
    // Replaying the stored aimed list from scratch (no cache) gives the very same game.
    for (const { secret, seed } of CORPUS) {
      const { moves, game } = corpusGame(secret, seed);
      expect(replayBowlingMatch(moves, secretWobble(secret), freshKey())).toEqual(game);
    }
  });

  it("gives a browser what it needs to replay each throw exactly: simulateRoll(before, released) knocks down the same pins", () => {
    for (const { secret, seed } of CORPUS) {
      const view = bowlingMatchView(corpusGame(secret, seed).game);
      for (const t of view.throws) {
        const r = simulateRoll(t.before, t.released, true);
        expect(r.down).toBe(t.down);
        expect(r.gutter).toBe(t.gutter);
        expect(r.frames!.length).toBeGreaterThan(0);
      }
      // The scoresheets follow from the throws.
      const pins = [0, 0];
      for (const t of view.throws) pins[t.player - 1] += countPins(t.down);
      expect(view.sheets.map((s) => s.counts.reduce((a, b) => a + b, 0))).toEqual(pins);
    }
  });
});

describe("the view", () => {
  it("names players as match sides (1 = the first mover), copies its data and holds nothing but the game", () => {
    const { game } = playOut(still, () => STRIKE);
    const view = bowlingMatchView(game);
    expect(Object.keys(view).sort()).toEqual(["over", "sheets", "standing", "throws", "turn"]);
    expect(Object.keys(view.throws[0]).sort()).toEqual(["aimed", "before", "down", "gutter", "player", "released"]);
    expect(view.throws.slice(0, 2).map((t) => t.player)).toEqual([1, 2]);
    expect(JSON.stringify(view)).not.toMatch(/seed|secret/i);
    view.throws[0].released.x = 9999;
    view.sheets[0].counts.push(99);
    expect(game.throws[0].released.x).not.toBe(9999);
    expect(game.counts[0]).not.toContain(99);
    const fresh = bowlingMatchView(newBowlingGame(2, 0));
    expect(fresh).toMatchObject({ throws: [], turn: 1, standing: FULL_RACK, over: false });
  });

  it("caches per key: another key (another match or secret) replays on its own", () => {
    const moves = "x0a0p90h0 x10a0p90h0";
    const a = replayBowlingMatch(moves, secretWobble(SECRET_A), "same-id:a");
    const b = replayBowlingMatch(moves, secretWobble(SECRET_B), "same-id:b");
    expect(a!.throws.map((t) => t.released)).not.toEqual(b!.throws.map((t) => t.released));
    expect(replayBowlingMatch(moves, secretWobble(SECRET_A), "same-id:a")).toBe(a);
  });
});

// ---------- Bowling online: Quick game (three throws each, alternating, every one at a full rack, pins added up) ----------

const SEVEN = "x0a0p60h0"; // 7 pins from a full rack with no wobble (physics)
const THREE = "x0a100p60h0"; // 3 pins from a full rack with no wobble

/** Plays a Quick game with tokens chosen by `pick(player, throwIndex)`; returns the moves, the players in order and the game. */
function playQuick(services: BowlingMatchServices, pick: (player: number, index: number) => string) {
  const key = freshKey();
  let moves = "";
  const order: number[] = [];
  for (let guard = 0; guard < 20; guard++) {
    const game = replayBowlingMatch(moves, services, key, "quick")!;
    if (game.turn === null) return { moves, order, game, key };
    order.push(game.turn);
    const out = playBowlingMatch(moves, pick(game.turn, game.counts[game.turn].length), services, key, "quick");
    if (!out.ok) throw new Error(out.reason);
    moves = out.moves;
  }
  throw new Error("never ended");
}

describe("Quick game: whole games", () => {
  it("knows its format only from exactly the stored 'quick' level; anything else is the full game", () => {
    expect(bowlingFormatOf(BOWLING_QUICK_LEVEL)).toBe("quick");
    for (const other of [null, undefined, "", "Quick", "QUICK", "expert", "beginner", "full", " quick"]) {
      expect(bowlingFormatOf(other), String(other)).toBe("full");
    }
    expect(BOWLING_QUICK_THROWS).toBe(3);
    expect(BOWLING_QUICK_MAX_THROWS).toBe(6);
  });

  it("a perfect quick game for both (three strikes each, A B A B A B, every throw at a full rack) is a 30-30 draw", () => {
    const { order, game, moves } = playQuick(still, () => STRIKE);
    expect(order).toEqual([0, 1, 0, 1, 0, 1]);
    expect(moves.split(" ")).toHaveLength(6);
    expect(game.throws.every((t) => t.before === FULL_RACK && t.down === FULL_RACK)).toBe(true);
    expect(game.standing).toBe(FULL_RACK);
    const view = bowlingMatchView(game, "quick");
    expect(view.sheets.map((s) => s.total)).toEqual([30, 30]);
    expect(view.sheets.map((s) => s.counts)).toEqual([
      [10, 10, 10],
      [10, 10, 10],
    ]);
    expect(view.sheets.every((s) => s.complete && s.frames.length === 0)).toBe(true);
    expect(view).toMatchObject({ over: true, turn: null, standing: FULL_RACK });
    expect(bowlingMatchOutcome(game, "quick")).toEqual({ over: true, winner: null });
  });

  it("all gutters for both: six throws, a 0-0 draw", () => {
    const { order, game } = playQuick(still, () => GUTTER);
    expect(order).toEqual([0, 1, 0, 1, 0, 1]);
    expect(game.throws.every((t) => t.gutter && t.down === 0 && t.before === FULL_RACK)).toBe(true);
    expect(bowlingMatchView(game, "quick").sheets.map((s) => s.total)).toEqual([0, 0]);
    expect(bowlingMatchOutcome(game, "quick")).toEqual({ over: true, winner: null });
  });

  it("adds up each player's pins: the higher total takes it either way round; equal totals in a different order are a draw", () => {
    const first = playQuick(still, (player) => (player === 0 ? STRIKE : SEVEN));
    expect(bowlingMatchView(first.game, "quick").sheets.map((s) => s.total)).toEqual([30, 21]);
    expect(bowlingMatchOutcome(first.game, "quick")).toEqual({ over: true, winner: 0 });
    const second = playQuick(still, (player) => (player === 1 ? STRIKE : THREE));
    expect(bowlingMatchView(second.game, "quick").sheets.map((s) => s.total)).toEqual([9, 30]);
    expect(bowlingMatchOutcome(second.game, "quick")).toEqual({ over: true, winner: 1 });
    // 10 + 7 + 3 = 20 against 3 + 7 + 10 = 20: a draw, no roll-off (the game is over after six throws).
    const order = [STRIKE, SEVEN, THREE];
    const level = playQuick(still, (player, index) => (player === 0 ? order[index] : order[2 - index]));
    expect(bowlingMatchView(level.game, "quick").sheets.map((s) => s.total)).toEqual([20, 20]);
    expect(bowlingMatchOutcome(level.game, "quick")).toEqual({ over: true, winner: null });
    expect(playBowlingMatch(level.moves, STRIKE, still, level.key, "quick")).toEqual({ ok: false, reason: "game_over" });
  });

  it("passes the turn after every throw and resets the rack, even when pins are left (no second ball, no frames)", () => {
    const key = freshKey();
    const out = playBowlingMatch("", SEVEN, still, key, "quick");
    if (!out.ok) throw new Error(out.reason);
    expect(out.game.turn).toBe(1);
    expect(out.game.standing).toBe(FULL_RACK);
    expect(countPins(out.game.throws[0].down)).toBe(7);
    // The same throw in the full game keeps the turn with the bowler for their second ball at the pins left.
    const full = playBowlingMatch("", SEVEN, still, freshKey());
    if (!full.ok) throw new Error(full.reason);
    expect(full.game.turn).toBe(0);
    expect(full.game.standing).not.toBe(FULL_RACK);
    // The cache keeps the two formats apart even under one key: the same moves are two different games.
    const quickGame = replayBowlingMatch(`${SEVEN} ${SEVEN}`, still, key, "quick")!;
    const fullGame = replayBowlingMatch(`${SEVEN} ${SEVEN}`, still, key, "full")!;
    expect(quickGame.throws.map((t) => t.player)).toEqual([0, 1]);
    expect(fullGame.throws.map((t) => t.player)).toEqual([0, 0]);
    expect(replayBowlingMatch(`${SEVEN} ${SEVEN}`, still, key)).toBe(fullGame);
  });

  it("holds at most six throws (three each) and refuses a seventh; malformed lists replay as null", () => {
    const { moves, game } = playQuick(still, () => SEVEN);
    expect(game.counts.map((c) => c.length)).toEqual([3, 3]);
    expect(replayBowlingMatch(`${moves} ${SEVEN}`, still, freshKey(), "quick")).toBeNull();
    expect(replayBowlingMatch(Array(7).fill(GUTTER).join(" "), still, freshKey(), "quick")).toBeNull();
    for (const bad of ["x0a0p50h0  x0a0p50h0", "x0a0p50h0 junk", "x01a0p50h0"]) {
      expect(replayBowlingMatch(bad, still, freshKey(), "quick"), bad).toBeNull();
    }
    for (const bad of ["", "e2e4", "x401a0p50h0", 3 as never]) {
      expect(playBowlingMatch("", bad, still, freshKey(), "quick"), String(bad)).toEqual({ ok: false, reason: "bad_token" });
    }
    expect(replayBowlingMatch("", still, freshKey(), "quick")).toMatchObject({ turn: 0, throws: [], standing: FULL_RACK });
    // Not over until both threw their three.
    const five = moves.split(" ").slice(0, 5).join(" ");
    expect(bowlingMatchOutcome(replayBowlingMatch(five, still, freshKey(), "quick")!, "quick")).toEqual({ over: false, winner: null });
  });
});

describe("Quick game: the release wobble from the match secret", () => {
  // Powers well under 100, so no wobble is clamped at the edge and every pick shows in the release.
  const aimed = ["x0a0p90h0", "x20a30p85h1", "x-40a-20p80h-1", "x60a10p88h0", "x0a-50p75h2", "x-10a0p90h0"].join(" ");
  const quick = (secret: string, moves = aimed) => replayBowlingMatch(moves, secretWobble(secret), freshKey(), "quick")!;

  it("depends on the secret, and is identical for the same secret", () => {
    expect(quick(SECRET_A).throws.map((t) => t.released)).toEqual(quick(SECRET_A).throws.map((t) => t.released));
    expect(quick(SECRET_A).throws.map((t) => t.released)).not.toEqual(quick(SECRET_B).throws.map((t) => t.released));
  });

  it("reads exactly release:<player>:<that player's throw index 0..2>, each throw at a full rack", () => {
    const game = quick(SECRET_A);
    const random = matchRandom(SECRET_A);
    expect(game.throws.map((t) => t.player)).toEqual([0, 1, 0, 1, 0, 1]);
    game.throws.forEach((t, i) => {
      const g = random(`release:${t.player}:${Math.floor(i / 2)}`);
      const w = wobbleRange(t.aimed.p);
      const pick = (r: number) => Math.floor(g() * (2 * r + 1)) - r;
      expect(t.released.x - t.aimed.x).toBe(pick(w.x));
      expect(t.released.a - t.aimed.a).toBe(pick(w.angle));
      expect(t.released.p - t.aimed.p).toBe(pick(w.power));
      expect(t.released.h).toBe(t.aimed.h);
      expect(t.before).toBe(FULL_RACK);
    });
  });
});

/** Seeded Quick games through the server's secret wobble (the same CORPUS secrets and seeds): pinned. */
const QUICK_CORPUS_PINS: { fingerprint: number; totals: number[] }[] = [
  { fingerprint: 3709836656, totals: [15, 7] },
  { fingerprint: 2104499302, totals: [12, 17] },
  { fingerprint: 233031, totals: [3, 20] },
  { fingerprint: 3787947615, totals: [15, 1] },
];

describe("Quick game: determinism corpus and the view", () => {
  function corpusQuick(secret: string, seed: number) {
    const rng = seededRandom(seed);
    const int = (lo: number, hi: number) => lo + Math.floor(rng() * (hi - lo + 1));
    return playQuick(secretWobble(secret), () => formatRoll({ x: int(-200, 200), a: int(-200, 200), p: int(30, 100), h: int(-3, 3) }));
  }

  it("plays the same quick games, throw for throw and pin for pin, every time (pinned), and replays them from scratch", () => {
    const results = CORPUS.map(({ secret, seed }) => {
      const { game } = corpusQuick(secret, seed);
      return { fingerprint: fingerprint(game.throws), totals: bowlingMatchView(game, "quick").sheets.map((s) => s.total) };
    });
    expect(results).toEqual(QUICK_CORPUS_PINS);
    for (const { secret, seed } of CORPUS) {
      const { moves, game } = corpusQuick(secret, seed);
      expect(replayBowlingMatch(moves, secretWobble(secret), freshKey(), "quick")).toEqual(game);
    }
  });

  it("gives a browser each throw to replay exactly from a full rack, and totals that follow from the throws", () => {
    for (const { secret, seed } of CORPUS) {
      const view = bowlingMatchView(corpusQuick(secret, seed).game, "quick");
      for (const t of view.throws) {
        expect(t.before).toBe(FULL_RACK);
        const r = simulateRoll(t.before, t.released, true);
        expect(r.down).toBe(t.down);
        expect(r.gutter).toBe(t.gutter);
      }
      const pins = [0, 0];
      for (const t of view.throws) pins[t.player - 1] += countPins(t.down);
      expect(view.sheets.map((s) => s.total)).toEqual(pins);
    }
  });

  it("has the full view's shape (no format, no seed) and copies its data", () => {
    const { game } = playQuick(still, () => SEVEN);
    const view = bowlingMatchView(game, "quick");
    expect(Object.keys(view).sort()).toEqual(["over", "sheets", "standing", "throws", "turn"]);
    expect(JSON.stringify(view)).not.toMatch(/seed|secret/i);
    view.sheets[0].counts.push(99);
    expect(game.counts[0]).not.toContain(99);
    // Mid-game: the total so far and who is up.
    const two = bowlingMatchView(replayBowlingMatch(`${SEVEN} ${THREE}`, still, freshKey(), "quick")!, "quick");
    expect(two).toMatchObject({ turn: 1, over: false, standing: FULL_RACK });
    expect(two.sheets.map((s) => [s.total, s.complete])).toEqual([
      [7, false],
      [3, false],
    ]);
  });
});
