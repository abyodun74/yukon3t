// The Word Tiles computer opponent (Games hub Phase 6), pure and client-safe: it plays in the browser in a solo game and
// again on the server when a claimed clear is checked (solo.ts), so it must give the same answer everywhere: every
// choice is a function of the level, the position (board, its own rack, the bag count), the deal's seed and the turn
// number. Randomness is mulberry32 seeded with FNV-1a of "yukon3t.games.wordTiles.ai:<seed>:<turn>"; effort is a fixed
// budget of dictionary edges per level (movegen.ts), never a clock. Changing anything that changes a choice = bump
// WT_BOT_VERSION (saved games of another version are dropped). Tests: bot.test.ts (determinism, legality, strength order
// in seeded batches).
//
// Levels:
// - Beginner: often plays a short, low-scoring word (one of the lowest-scoring 40% of its short moves) and now and then
//   passes or swaps tiles instead (about one turn in seven while the bag allows a swap).
// - Intermediate: one of its six highest-scoring moves, the better ones more likely.
// - Expert: the highest of points + a simple rack-leave value (what stays on its rack: blanks and a vowel/consonant
//   balance are worth keeping, duplicates and awkward high-value letters are not; near the end, tiles left are a cost);
//   with no move, it swaps the tiles that leave the best rack (or passes when it can't swap).
// The computer never needs any particular word: it picks among whatever the dictionary allows by points and balance.

import { hashString, seededRandom } from "@/lib/games/seeded";
import { generateMoves, type GeneratedMove } from "@/lib/games/word-tiles/movegen";
import { BLANK, RACK_SIZE, tileValue, type TileSet } from "@/lib/games/word-tiles/language";
import { formatMove, rackTileOf, takeFromRack, type WordTilesGame, type WordTilesMove, type WordTilesState } from "@/lib/games/word-tiles/rules";
import type { Dawg } from "@/lib/games/word-tiles/dawg";
import type { GameDifficulty } from "@/lib/games/progress";

export const WT_BOT_VERSION = 1;

export type WordTilesBotLevel = GameDifficulty;

/** Dictionary edges each level may examine to find its moves (movegen.ts): its whole effort per turn. */
export const WT_BOT_BUDGET: Readonly<Record<WordTilesBotLevel, number>> = {
  beginner: 60_000,
  intermediate: 200_000,
  expert: 400_000,
};

export function botRandom(seed: number, turn: number): () => number {
  return seededRandom(hashString(`yukon3t.games.wordTiles.ai:${seed >>> 0}:${turn}`));
}

const token = (m: GeneratedMove) => formatMove({ kind: "place", tiles: m.tiles });
const byScoreThenToken = (a: GeneratedMove, b: GeneratedMove) => b.score - a.score || (token(a) < token(b) ? -1 : 1);

/** How much keeping `rack` is worth to the Expert (a heuristic in points). */
export function leaveValue(tiles: TileSet, rack: string, bagCount: number): number {
  if (rack.length === 0) return bagCount === 0 ? 10 : 0;
  // With the bag empty, every tile kept counts against you at the end.
  if (bagCount === 0) return -2 * [...rack].reduce((s, t) => s + tileValue(tiles, t), 0);
  let value = 0;
  const seen = new Map<string, number>();
  let vowels = 0;
  let consonants = 0;
  for (const t of rack) {
    if (t === BLANK) {
      value += 8;
      continue;
    }
    const v = tileValue(tiles, t);
    value += 1.5 - 0.7 * v;
    const count = (seen.get(t) ?? 0) + 1;
    seen.set(t, count);
    if (count > 1) value -= 2.5;
    if (tiles.vowels.includes(t)) vowels++;
    else consonants++;
  }
  // Two to three vowels in six tiles is easy to play; an all-vowel or all-consonant leave is not.
  const ideal = (rack.length * 2) / 5;
  value -= 2 * Math.abs(vowels - ideal);
  if (vowels > 0 && consonants === 0 && rack.length > 2) value -= 3;
  return value;
}

function exchangeKeepingBest(tiles: TileSet, rack: string, bagCount: number): string {
  // Try every subset to keep (at most 2^7): swap the rest. At least one tile is swapped.
  let best = "";
  let bestValue = -Infinity;
  const all = [...rack];
  for (let mask = 0; mask < 1 << all.length; mask++) {
    const keep = all.filter((_, i) => mask & (1 << i)).join("");
    if (keep.length === all.length) continue;
    const swap = all.filter((_, i) => !(mask & (1 << i))).join("");
    const v = leaveValue(tiles, keep, bagCount);
    if (v > bestValue || (v === bestValue && swap < best)) {
      bestValue = v;
      best = swap;
    }
  }
  return best;
}

/** The computer's move on its turn (state.toMove), deterministic as described in the header. */
export function chooseBotMove(
  game: WordTilesGame,
  state: WordTilesState,
  dawg: Dawg,
  level: WordTilesBotLevel,
  seed: number,
): WordTilesMove {
  const rand = botRandom(seed, state.turn);
  const rack = state.racks[state.toMove];
  const canSwap = state.bag.length >= RACK_SIZE;
  if (level === "beginner") {
    const r = rand();
    if (canSwap && r < 0.09) return { kind: "exchange", tiles: [...rack].sort().slice(0, 3).join("") };
    if (r < 0.14 && state.turn > 0) return { kind: "pass" };
  }
  const { moves } = generateMoves(game, state.board, rack, dawg, WT_BOT_BUDGET[level]);
  if (moves.length === 0) {
    if (!canSwap) return { kind: "pass" };
    const swap = level === "expert" ? exchangeKeepingBest(game.tiles, rack, state.bag.length) : [...rack].sort().slice(0, 3).join("");
    return { kind: "exchange", tiles: swap };
  }
  if (level === "beginner") {
    const longest = (m: GeneratedMove) => m.tiles.length;
    const short = moves.filter((m) => longest(m) <= 3);
    const pool = (short.length > 0 ? short : moves).slice().sort((a, b) => a.score - b.score || (token(a) < token(b) ? -1 : 1));
    const span = Math.max(1, Math.ceil(pool.length * 0.4));
    return { kind: "place", tiles: pool[Math.floor(rand() * span)].tiles };
  }
  if (level === "intermediate") {
    const top = moves.slice().sort(byScoreThenToken).slice(0, 6);
    const r = rand();
    return { kind: "place", tiles: top[Math.floor(r * r * top.length)].tiles };
  }
  let best: GeneratedMove | null = null;
  let bestEquity = -Infinity;
  const bagAfter = (m: GeneratedMove) => Math.max(0, state.bag.length - m.tiles.length);
  for (const m of moves) {
    const left = takeFromRack(rack, m.tiles.map(rackTileOf)) ?? "";
    const equity = m.score + leaveValue(game.tiles, left, bagAfter(m));
    if (equity > bestEquity || (equity === bestEquity && best && token(m) < token(best))) {
      bestEquity = equity;
      best = m;
    }
  }
  return { kind: "place", tiles: best!.tiles };
}
