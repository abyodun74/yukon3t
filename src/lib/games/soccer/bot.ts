// The computer's kicker and keeper (Penalty Shootout, Games hub Phase 7), pure and client-safe. Every choice is a
// function of the level, the deal's seed, the kick number and what the player did on EARLIER kicks only (never the
// kick being taken: the computer keeper never sees the player's aim, and the computer kicker never sees the player's
// dive), so the board and the server's replay agree. Seeded mulberry32 (FNV-1a of
// "yukon3t.games.soccer.ai:<seed>:<kickNo>"); a fixed, tiny amount of work per choice (a few loops over at most twenty
// earlier kicks), never a clock or a search. Changing any choice = bump SOCCER_BOT_VERSION (saved games of an older
// computer are dropped).
// - Beginner: a random-ish keeper (any of the six zones) and a kicker that mostly aims where two keeper zones overlap
//   and picks any power, sometimes far too hard.
// - Intermediate: biased by the player's observed tendencies: the keeper leans towards the zones the player has kicked
//   at most, the kicker aims away from the side the player has dived to most; sensible power.
// - Expert: counters patterns: the keeper weighs recent kicks more and reads "same side again" / "switching sides"
//   runs; the kicker predicts the player's dive the same way and picks the corner furthest from it, at a power that
//   rarely misses. A share of its choices stays seeded-random so it can't be farmed by a single trick.
// Tests: bot.test.ts (determinism, the strength order in seeded batches, patterns punished at Expert).

import { hashString, seededRandom } from "@/lib/games/seeded";
import {
  AIM_COLS,
  AIM_ROWS,
  AIM_X_CM,
  AIM_Y_CM,
  KEEPER_COLS,
  KEEPER_ROWS,
  KEEPER_ZONE_X_CM,
  KEEPER_ZONE_Y_CM,
  randInt,
  zoneOfCell,
  type Dive,
  type Kick,
} from "@/lib/games/soccer/resolver";
import type { GameDifficulty } from "@/lib/games/progress";

export const SOCCER_BOT_VERSION = 1;

export type SoccerBotLevel = GameDifficulty;

/** What the computer may know: the player's own earlier kicks (aims) and earlier dives, oldest first. */
export type PlayerHistory = { kicks: readonly Kick[]; dives: readonly Dive[] };

function botRandom(seed: number, kickNo: number): () => number {
  return seededRandom(hashString(`yukon3t.games.soccer.ai:${seed >>> 0}:${kickNo}`));
}

const ZONES: Dive[] = [];
for (let row = 0; row < KEEPER_ROWS; row++) for (let col = 0; col < KEEPER_COLS; col++) ZONES.push({ col, row });

/** Weights over the six zones (index row * 3 + col), from a list of zone sightings, oldest first. */
function zoneWeights(seen: readonly Dive[], recency: boolean, readRuns: boolean): number[] {
  const w = [1, 1, 1, 1, 1, 1];
  seen.forEach((z, i) => {
    w[z.row * KEEPER_COLS + z.col] += recency ? 2 + 2 * i : 3;
  });
  if (readRuns && seen.length >= 2) {
    const a = seen[seen.length - 2];
    const b = seen[seen.length - 1];
    const bonus = 3 + seen.length;
    if (a.col === b.col) {
      // Same side twice in a row: expect it again.
      w[b.row * KEEPER_COLS + b.col] += bonus;
      w[(1 - b.row) * KEEPER_COLS + b.col] += bonus >> 1;
    } else if (a.col !== 1 && b.col !== 1) {
      // Switching sides: expect the switch back.
      const next = 2 - b.col;
      w[b.row * KEEPER_COLS + next] += bonus;
      w[a.row * KEEPER_COLS + next] += bonus >> 1;
    }
  }
  return w;
}

function weightedPick(random: () => number, weights: readonly number[]): number {
  const total = weights.reduce((a, b) => a + b, 0);
  let r = randInt(random, total);
  for (let i = 0; i < weights.length; i++) {
    if (r < weights[i]) return i;
    r -= weights[i];
  }
  return weights.length - 1;
}

/** The index of the largest weight, ties broken by the seeded stream. */
function argmax(random: () => number, weights: readonly number[]): number {
  const best = Math.max(...weights);
  const ties = weights.map((w, i) => (w === best ? i : -1)).filter((i) => i >= 0);
  return ties[randInt(random, ties.length)];
}

/** The computer keeper's dive for kick number `kickNo` (the player is kicking). */
export function chooseBotDive(level: SoccerBotLevel, seed: number, kickNo: number, history: PlayerHistory): Dive {
  const random = botRandom(seed, kickNo);
  if (level === "beginner") return ZONES[randInt(random, ZONES.length)];
  const seen = history.kicks.map((k) => zoneOfCell(k.col, k.row));
  if (level === "intermediate") {
    if (randInt(random, 100) < 35) return ZONES[randInt(random, ZONES.length)];
    return ZONES[weightedPick(random, zoneWeights(seen, false, false))];
  }
  if (randInt(random, 100) < 15 || seen.length === 0) return ZONES[randInt(random, ZONES.length)];
  return ZONES[argmax(random, zoneWeights(seen, true, true))];
}

/** The computer kicker's kick for kick number `kickNo` (the player is in goal). */
export function chooseBotKick(level: SoccerBotLevel, seed: number, kickNo: number, history: PlayerHistory): Kick {
  const random = botRandom(seed, kickNo);
  if (level === "beginner") {
    // Mostly the inner columns at mid height (where two keeper zones overlap), any power up to far too hard.
    const inner = randInt(random, 100) < 60;
    const col = inner ? 2 + randInt(random, 3) : 1 + randInt(random, AIM_COLS - 2);
    const row = inner ? 1 : randInt(random, AIM_ROWS);
    return { col, row, power: 2 + randInt(random, 8), curl: 0 };
  }
  if (level === "intermediate") {
    // A low or high corner on the side the player has dived to least (dive columns: 0 left, 1 centre, 2 right).
    const sides = [0, 0, 0];
    for (const d of history.dives) sides[d.col] += 1;
    const least = sides[0] === sides[2] ? (randInt(random, 2) === 0 ? 0 : 2) : sides[0] < sides[2] ? 0 : 2;
    const side = randInt(random, 100) < 45 ? 2 * randInt(random, 2) : least;
    return {
      col: side === 0 ? 1 : AIM_COLS - 2,
      row: randInt(random, 100) < 60 ? 0 : randInt(random, AIM_ROWS),
      power: 4 + randInt(random, 3),
      curl: 0,
    };
  }
  // Expert: predict the player's dive, then the corner furthest from it, at the power that misses least there.
  const predicted =
    history.dives.length === 0 || randInt(random, 100) < 15
      ? ZONES[randInt(random, ZONES.length)]
      : ZONES[argmax(random, zoneWeights(history.dives, true, true))];
  const away = EXPERT_TARGETS.map((c) => {
    const dx = AIM_X_CM[c.col] - KEEPER_ZONE_X_CM[predicted.col];
    const dy = AIM_Y_CM[c.row] - KEEPER_ZONE_Y_CM[predicted.row];
    return dx * dx + dy * dy;
  });
  const cell = EXPERT_TARGETS[argmax(random, away)];
  return { col: cell.col, row: cell.row, power: cell.row === 0 ? 5 : 4, curl: 0 };
}

/** The Expert kicker's targets: the low corners (wide and inside) and the high corners. */
const EXPERT_TARGETS: readonly { col: number; row: number }[] = [
  { col: 0, row: 0 },
  { col: 1, row: 0 },
  { col: 1, row: 2 },
  { col: 5, row: 2 },
  { col: 5, row: 0 },
  { col: 6, row: 0 },
];
