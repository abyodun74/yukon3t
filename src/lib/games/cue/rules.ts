// The rules of the two cue games (Games hub Phase 5), pure, deterministic and client-safe: what a shot did (physics.ts)
// turned into fouls, whose turn it is, ball in hand and how a game ends. The board, the computer opponent, the server's
// solo check and the shared-match referee all use exactly this. Both are deliberately simplified (owner decision:
// "a reasonable, documented subset"); the FAQ (play-pool, play-snooker) says the same in plain words.
//
// POOL: simplified 8-ball. Balls 1-7 are solids, 9-15 stripes (each also shows its number; stripes carry a white
// band), 8 is the black 8-ball, 0 the cue ball. The rack is a triangle on the foot spot with the 8 in the middle and
// one solid and one stripe in the back corners (the rest in a seeded order).
// - The break is taken with the cue ball in hand behind the head string. Pots on the break don't choose groups (the
//   table stays open); an 8 potted on the break comes back to the foot spot and is not a loss.
// - Fouls: the cue ball is potted (scratch); the cue ball touches no ball; it touches the wrong ball first (with groups
//   chosen: a ball of your group, or the 8 once your group is gone; on an open table: anything but the 8); or (not on
//   the break) no ball is potted and no ball touches a cushion after the first contact. No pockets are called.
// - After a foul the other player has the cue ball in hand anywhere on the table.
// - Groups: the first legal pot after the break gives the shooter the group of the first ball potted in that shot
//   (solids or stripes), the other player the other group.
// - Your turn goes on after a legal shot that pots one of your group (on an open table: any ball but the 8).
// - The 8: potting it legally once your group is gone takes the game. Potting it before your group is gone, or with a
//   foul (the same shot), gives the game to the other player.
//
// SNOOKER: six-red snooker, simplified, and with NO scoring (owner rule: no scores; see the decision note below). Balls:
// 0 the cue ball, 1-6 the reds, 7-12 the colours yellow, green, brown, blue, pink, black (each colour also shows its
// place in the clearing order 1-6, so nothing depends on colour alone).
// - The break is taken with the cue ball in hand in the D.
// - The "ball on": while reds remain, a red; after potting a red, any colour; that colour is put back on its spot and it's
//   a red again. When the reds are gone (after the colour that follows the last red), the colours in order: yellow,
//   green, brown, blue, pink, black; those stay down.
// - Fouls: the cue ball is potted; it touches no ball; it touches a ball that isn't on first; or a ball that isn't on
//   is potted (e.g. a colour when a red is on, a red or a different colour when a colour is on, more than one colour).
//   Colours potted in a foul go back on their spots (reds stay down), and the other player has the cue ball in hand in
//   the D (owner decision: every foul gives ball in hand, a simplification of the real rules).
// - Your turn goes on after a legal pot.
// - Decision note (owner: "winner per game", no scores): the frame is not scored at all. Whoever pots the final black,
//   legally, as the last ball of the clearing order takes the game ("first to clear the table"). Potting that final
//   black with a foul gives the game to the other player. No running tally is kept, shown or stored anywhere.
//
// Both: a shared match that reaches CUE_MATCH_MAX_SHOTS shots without an end is a draw; solo games have their own cap
// (solo.ts). Respotting is deterministic (spot, then the next free spot, then a millimetre walk along the table).
// Tests: rules.test.ts.

import { ballsOverlap, simulateShot, type Ball, type ShotEvents, type SimResult } from "@/lib/games/cue/physics";
import { seededRandom, shuffled } from "@/lib/games/seeded";
import type { Shot } from "@/lib/games/cue/shot";
import {
  POOL_FOOT_SPOT,
  POOL_TABLE,
  SNOOKER_COLOUR_SPOTS,
  SNOOKER_TABLE,
  insideArea,
  type CueGameKey,
  type PlacementArea,
  type Point,
  type TableSpec,
} from "@/lib/games/cue/table";

/** A shared match of either game that reaches this many shots without an end is a draw. */
export const CUE_MATCH_MAX_SHOTS = 300;

export type Side = 0 | 1;
export type PoolGroup = "solids" | "stripes";
export type SnookerPhase = "red" | "colour" | "sequence";

export type CueEnd =
  /** Pool: the 8 potted legally. Snooker: the final black potted legally. */
  | "won"
  /** Pool: the 8 potted early or with a foul. Snooker: the final black potted with a foul. The other side takes it. */
  | "lost"
  /** The shot limit. */
  | "limit";

type Common = {
  balls: Ball[];
  /** Whose shot it is: 0 breaks (solo: the player; a match: the invited person). */
  toMove: Side;
  /** The cue ball is in hand (must be placed in this area) for the next shot, or null. */
  inHand: PlacementArea | null;
  shots: number;
  over: boolean;
  /** Who took the game (null: not over, or a draw). */
  winner: Side | null;
  end: CueEnd | null;
};

export type PoolState = Common & { game: "pool"; groups: [PoolGroup, PoolGroup] | null };
export type SnookerState = Common & { game: "snooker"; phase: SnookerPhase };
export type CueState = PoolState | SnookerState;

export type CueFoul = "scratch" | "no_hit" | "wrong_first" | "no_rail" | "wrong_pot";

export type ShotSummary = {
  shooter: Side;
  firstHit: number | null;
  /** Object balls potted (not the cue ball), in order. */
  potted: number[];
  cuePotted: boolean;
  foul: CueFoul | null;
  /** Whether the shooter plays again. */
  continues: boolean;
  /** Pool: the group the shooter got with this shot. */
  groupChosen: PoolGroup | null;
  /** Balls put back on their spots (pool: an 8 on the break; snooker: colours). */
  respotted: number[];
  end: CueEnd | null;
};

export type ShotOutcome = { state: CueState; summary: ShotSummary; sim: SimResult };

export function specOf(game: CueGameKey): TableSpec {
  return game === "pool" ? POOL_TABLE : SNOOKER_TABLE;
}

// ---------- Ball identities ----------

export const POOL_EIGHT = 8;
export function poolGroupOf(id: number): PoolGroup | null {
  if (id >= 1 && id <= 7) return "solids";
  if (id >= 9 && id <= 15) return "stripes";
  return null;
}
export const SNOOKER_REDS = [1, 2, 3, 4, 5, 6] as const;
export const SNOOKER_COLOURS = [7, 8, 9, 10, 11, 12] as const;
export const SNOOKER_BLACK = 12;
export function isSnookerRed(id: number): boolean {
  return id >= 1 && id <= 6;
}
export function isSnookerColour(id: number): boolean {
  return id >= 7 && id <= 12;
}

// ---------- Racks ----------

const RACK_GAP = 0.05;

function triangle(spec: TableSpec, apex: Point, rows: number): Point[] {
  const r = spec.ballRadius + RACK_GAP;
  const dx = Math.sqrt(3) * r;
  const out: Point[] = [];
  for (let row = 0; row < rows; row++) {
    for (let j = 0; j <= row; j++) out.push({ x: apex.x + row * dx, y: apex.y + (j - row / 2) * 2 * r });
  }
  return out;
}

/** A new pool game: the rack (seeded order, 8 in the middle, a solid and a stripe in the back corners), cue ball in hand. */
export function newPoolGame(rackSeed: number): PoolState {
  const spots = triangle(POOL_TABLE, POOL_FOOT_SPOT, 5);
  const random = seededRandom(rackSeed >>> 0);
  const solids = shuffled([1, 2, 3, 4, 5, 6, 7], random);
  const stripes = shuffled([9, 10, 11, 12, 13, 14, 15], random);
  const cornerSolidFirst = random() < 0.5;
  const left = cornerSolidFirst ? solids.pop()! : stripes.pop()!;
  const right = cornerSolidFirst ? stripes.pop()! : solids.pop()!;
  const rest = shuffled([...solids, ...stripes], random);
  const order: number[] = [];
  for (let i = 0; i < 15; i++) {
    if (i === 4) order.push(POOL_EIGHT);
    else if (i === 10) order.push(left);
    else if (i === 14) order.push(right);
    else order.push(rest.shift()!);
  }
  const balls: Ball[] = [{ id: 0, x: 0, y: 0, on: false }];
  for (let i = 0; i < 15; i++) balls.push({ id: order[i], x: spots[i].x, y: spots[i].y, on: true });
  balls.sort((a, b) => a.id - b.id);
  return { game: "pool", balls, toMove: 0, inHand: "kitchen", shots: 0, over: false, winner: null, end: null, groups: null };
}

/** A new six-red snooker game: the reds in a triangle behind the pink, the colours on their spots, cue ball in hand. */
export function newSnookerGame(): SnookerState {
  const R = SNOOKER_TABLE.ballRadius;
  const pink = SNOOKER_COLOUR_SPOTS[4];
  const reds = triangle(SNOOKER_TABLE, { x: pink.x + 2 * R + 1, y: pink.y }, 3);
  const balls: Ball[] = [{ id: 0, x: 0, y: 0, on: false }];
  reds.forEach((p, i) => balls.push({ id: i + 1, x: p.x, y: p.y, on: true }));
  SNOOKER_COLOUR_SPOTS.forEach((p, i) => balls.push({ id: 7 + i, x: p.x, y: p.y, on: true }));
  return { game: "snooker", balls, toMove: 0, inHand: "d", shots: 0, over: false, winner: null, end: null, phase: "red" };
}

export function newCueGame(game: CueGameKey, rackSeed: number): CueState {
  return game === "pool" ? newPoolGame(rackSeed) : newSnookerGame();
}

// ---------- Helpers ----------

const other = (side: Side): Side => (side === 0 ? 1 : 0);

/** Whether a cue ball may be placed at (x, y) for the next shot of this state. */
export function canPlaceCueBall(state: CueState, x: number, y: number): boolean {
  if (!state.inHand) return false;
  const spec = specOf(state.game);
  return insideArea(spec, state.inHand, x, y) && !ballsOverlap(spec, state.balls, x, y, 0);
}

/** Puts a ball back on `spot`, or the first free point walking along the table from it (towards x+, then x-). */
function respotAt(spec: TableSpec, balls: Ball[], id: number, spots: readonly Point[]): void {
  const R = spec.ballRadius;
  const ball = balls.find((b) => b.id === id)!;
  const free = (p: Point) => !ballsOverlap(spec, balls, p.x, p.y, id);
  let at = spots.find(free) ?? null;
  if (!at) {
    const base = spots[0];
    for (let d = 1; !at && base.x + d <= spec.width - R; d++) if (free({ x: base.x + d, y: base.y })) at = { x: base.x + d, y: base.y };
    for (let d = 1; !at && base.x - d >= R; d++) if (free({ x: base.x - d, y: base.y })) at = { x: base.x - d, y: base.y };
  }
  const p = at ?? spots[0];
  ball.x = p.x;
  ball.y = p.y;
  ball.on = true;
}

/** The ids that are "on" (may be hit first and potted) for the side to move. */
export function ballsOn(state: CueState): number[] {
  const ids = state.balls.filter((b) => b.on && b.id !== 0).map((b) => b.id);
  if (state.game === "pool") {
    if (!state.groups) return ids.filter((id) => id !== POOL_EIGHT);
    const mine = state.groups[state.toMove];
    const group = ids.filter((id) => poolGroupOf(id) === mine);
    return group.length > 0 ? group : ids.filter((id) => id === POOL_EIGHT);
  }
  if (state.phase === "red") return ids.filter(isSnookerRed);
  if (state.phase === "colour") return ids.filter(isSnookerColour);
  const lowest = ids.filter(isSnookerColour).sort((a, b) => a - b)[0];
  return lowest === undefined ? [] : [lowest];
}

// ---------- Playing a shot ----------

/**
 * Plays one shot. Null when the shot data isn't allowed in this state: the game is over, the cue ball is in hand and
 * the shot doesn't place it validly (inside the area, not on another ball), or it isn't in hand and the shot places it.
 * The state passed in is never changed.
 */
export function playCueShot(state: CueState, shot: Shot, record = false): ShotOutcome | null {
  if (state.over) return null;
  const spec = specOf(state.game);
  let start = state.balls;
  if (state.inHand) {
    if (!shot.place || !canPlaceCueBall(state, shot.place.x, shot.place.y)) return null;
    start = state.balls.map((b) => (b.id === 0 ? { id: 0, x: shot.place!.x, y: shot.place!.y, on: true } : b));
  } else if (shot.place) return null;
  const sim = simulateShot(spec, start, shot, record);
  const result = state.game === "pool" ? afterPoolShot(state, sim.balls.map((b) => ({ ...b })), sim.events) : afterSnookerShot(state, sim.balls.map((b) => ({ ...b })), sim.events);
  return { ...result, sim };
}

function afterPoolShot(state: PoolState, balls: Ball[], ev: ShotEvents): { state: PoolState; summary: ShotSummary } {
  const shooter = state.toMove;
  const isBreak = state.shots === 0;
  const potted = ev.potted.map((p) => p.id).filter((id) => id !== 0);
  const cuePotted = ev.potted.some((p) => p.id === 0);
  const groupsBefore = state.groups;
  const myGroupBefore = groupsBefore ? groupsBefore[shooter] : null;
  const groupLeftBefore = myGroupBefore ? state.balls.some((b) => b.on && poolGroupOf(b.id) === myGroupBefore) : true;

  let foul: CueFoul | null = null;
  if (cuePotted) foul = "scratch";
  else if (ev.firstHit === null) foul = "no_hit";
  else if (!isBreak) {
    const first = ev.firstHit;
    const legalFirst = myGroupBefore ? (groupLeftBefore ? poolGroupOf(first) === myGroupBefore : first === POOL_EIGHT) : first !== POOL_EIGHT;
    if (!legalFirst) foul = "wrong_first";
    else if (potted.length === 0 && !ev.railAfterContact) foul = "no_rail";
  }

  const respotted: number[] = [];
  let end: CueEnd | null = null;
  let winner: Side | null = null;
  if (potted.includes(POOL_EIGHT)) {
    if (isBreak) {
      respotAt(POOL_TABLE, balls, POOL_EIGHT, [POOL_FOOT_SPOT]);
      respotted.push(POOL_EIGHT);
    } else if (foul || !myGroupBefore || groupLeftBefore) {
      end = "lost";
      winner = other(shooter);
    } else {
      end = "won";
      winner = shooter;
    }
  }

  let groups = groupsBefore;
  let groupChosen: PoolGroup | null = null;
  const nonEight = potted.filter((id) => id !== POOL_EIGHT);
  if (!end && !foul && !isBreak && !groups && nonEight.length > 0) {
    groupChosen = poolGroupOf(nonEight[0]);
    if (groupChosen) {
      const otherGroup: PoolGroup = groupChosen === "solids" ? "stripes" : "solids";
      groups = shooter === 0 ? [groupChosen, otherGroup] : [otherGroup, groupChosen];
    }
  }
  let continues = false;
  if (!end && !foul) {
    if (isBreak || !groups) continues = nonEight.length > 0;
    else continues = nonEight.some((id) => poolGroupOf(id) === groups![shooter]);
  }
  const shots = state.shots + 1;
  const next: PoolState = {
    game: "pool",
    balls,
    toMove: end ? shooter : continues ? shooter : other(shooter),
    inHand: end ? null : foul ? "table" : null,
    shots,
    over: end !== null,
    winner,
    end,
    groups,
  };
  if (!next.over && shots >= CUE_MATCH_MAX_SHOTS) {
    next.over = true;
    next.end = "limit";
    next.inHand = null;
  }
  return {
    state: next,
    summary: { shooter, firstHit: ev.firstHit, potted, cuePotted, foul, continues, groupChosen, respotted, end },
  };
}

function afterSnookerShot(state: SnookerState, balls: Ball[], ev: ShotEvents): { state: SnookerState; summary: ShotSummary } {
  const shooter = state.toMove;
  const on = new Set(ballsOn(state));
  const potted = ev.potted.map((p) => p.id).filter((id) => id !== 0);
  const cuePotted = ev.potted.some((p) => p.id === 0);
  const target = state.phase === "sequence" ? [...on][0] : undefined;

  let foul: CueFoul | null = null;
  if (cuePotted) foul = "scratch";
  else if (ev.firstHit === null) foul = "no_hit";
  else if (!on.has(ev.firstHit)) foul = "wrong_first";
  else if (state.phase === "red" && potted.some(isSnookerColour)) foul = "wrong_pot";
  else if (state.phase === "colour" && (potted.some(isSnookerRed) || potted.some((id) => id !== ev.firstHit) || potted.length > 1)) foul = "wrong_pot";
  else if (state.phase === "sequence" && potted.some((id) => id !== target)) foul = "wrong_pot";

  let end: CueEnd | null = null;
  let winner: Side | null = null;
  if (state.phase === "sequence" && target === SNOOKER_BLACK && potted.includes(SNOOKER_BLACK)) {
    end = foul ? "lost" : "won";
    winner = foul ? other(shooter) : shooter;
  }

  const respotted: number[] = [];
  if (!end) {
    // Colours come back: always after a foul, and while a colour follows a red (red / colour phases). In the clearing
    // order a legal pot stays down. Highest first, so the black gets its own spot first.
    const keepDown = state.phase === "sequence" && !foul;
    for (const id of [...potted].filter(isSnookerColour).sort((a, b) => b - a)) {
      if (keepDown) continue;
      const own = SNOOKER_COLOUR_SPOTS[id - 7];
      const others = SNOOKER_COLOUR_SPOTS.slice().reverse().filter((p) => p !== own);
      respotAt(SNOOKER_TABLE, balls, id, [own, ...others]);
      respotted.push(id);
    }
  }

  const continues = !end && !foul && potted.length > 0;
  const redsLeft = balls.some((b) => b.on && isSnookerRed(b.id));
  let phase: SnookerPhase;
  if (foul) phase = redsLeft ? "red" : "sequence";
  else if (continues) phase = state.phase === "red" ? "colour" : state.phase === "colour" ? (redsLeft ? "red" : "sequence") : "sequence";
  else phase = redsLeft ? "red" : "sequence";

  const shots = state.shots + 1;
  const next: SnookerState = {
    game: "snooker",
    balls,
    toMove: end ? shooter : continues ? shooter : other(shooter),
    inHand: end ? null : foul ? "d" : null,
    shots,
    over: end !== null,
    winner,
    end,
    phase,
  };
  if (!next.over && !balls.some((b) => b.on && b.id !== 0)) {
    // Defensive: nothing left to play (can't happen with the rules above: the black ends it). A draw.
    next.over = true;
    next.end = "limit";
  }
  if (!next.over && shots >= CUE_MATCH_MAX_SHOTS) {
    next.over = true;
    next.end = "limit";
    next.inHand = null;
  }
  return {
    state: next,
    summary: { shooter, firstHit: ev.firstHit, potted, cuePotted, foul, continues, groupChosen: null, respotted, end },
  };
}

/** Replays a whole stored shot list from a new game; null when any shot isn't allowed (or comes after the end). */
export function replayCue(game: CueGameKey, rackSeed: number, shots: readonly Shot[]): CueState | null {
  let state = newCueGame(game, rackSeed);
  for (const shot of shots) {
    const out = playCueShot(state, shot);
    if (!out) return null;
    state = out.state;
  }
  return state;
}
