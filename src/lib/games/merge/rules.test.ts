import { describe, expect, it } from "vitest";
import {
  BLOCKER,
  MERGE_DIRECTIONS,
  MERGE_LEVELS,
  MERGE_MAX_MOVES,
  applyMove,
  blockerSpots,
  canMove,
  formatMoves,
  hasTarget,
  isClearedMergeGame,
  newMergeBoard,
  parseMoves,
  replayMerge,
  slide,
  spawnTile,
  tileTotal,
  type MergeBoard,
  type MergeDirection,
} from "@/lib/games/merge/rules";
import { DEALS_PER_LEVEL, dealSeed } from "@/lib/games/deals";
import { GAME_DIFFICULTIES, puzzleIdFor } from "@/lib/games/progress";
import { seededRandom } from "@/lib/games/seeded";

// Merge's rules: sliding and combining (each tile once per move, nearest pair first, blockers cut lanes), tile totals
// kept by a slide and grown only by the one new tile, no spawn after a refused move, every deal's start, and replay:
// deterministic, equal to the live game over long random play, and strict about illegal or overlong lists.

const row = (cells: number[]): MergeBoard => ({ size: cells.length, cells: [...cells, ...Array(cells.length * (cells.length - 1)).fill(0)], rng: 1 });
const firstRow = (b: { cells: number[] }, size: number) => b.cells.slice(0, size);

describe("slide and combine", () => {
  it("combines each tile at most once, nearest pair first", () => {
    expect(firstRow(slide(row([2, 2, 2, 0]), "left"), 4)).toEqual([4, 2, 0, 0]);
    expect(firstRow(slide(row([2, 2, 2, 2]), "left"), 4)).toEqual([4, 4, 0, 0]);
    expect(firstRow(slide(row([4, 4, 8, 0]), "left"), 4)).toEqual([8, 8, 0, 0]); // never 16 in one move
    expect(firstRow(slide(row([2, 2, 2, 0]), "right"), 4)).toEqual([0, 0, 2, 4]);
    expect(firstRow(slide(row([2, 0, 0, 2]), "left"), 4)).toEqual([4, 0, 0, 0]);
    expect(firstRow(slide(row([8, 4, 2, 2]), "left"), 4)).toEqual([8, 4, 4, 0]);
    expect(firstRow(slide(row([2, 4, 8, 16]), "left"), 4).every((v, i) => v === [2, 4, 8, 16][i])).toBe(true);
    expect(slide(row([2, 4, 8, 16]), "left").changed).toBe(false);
  });

  it("moves columns up and down the same way", () => {
    const b: MergeBoard = { size: 3, cells: [2, 0, 0, 2, 0, 0, 4, 0, 0], rng: 1 };
    expect(slide(b, "up").cells).toEqual([4, 0, 0, 4, 0, 0, 0, 0, 0]);
    expect(slide(b, "down").cells).toEqual([0, 0, 0, 4, 0, 0, 4, 0, 0]);
  });

  it("stops tiles at blockers and never combines across one", () => {
    const b = (cells: number[]): MergeBoard => ({ size: 5, cells: [...cells, ...Array(20).fill(0)], rng: 1 });
    expect(firstRow(slide(b([2, BLOCKER, 2, 0, 0]), "left"), 5)).toEqual([2, BLOCKER, 2, 0, 0]);
    expect(slide(b([2, BLOCKER, 2, 0, 0]), "left").changed).toBe(false);
    expect(firstRow(slide(b([0, 2, BLOCKER, 0, 2]), "left"), 5)).toEqual([2, 0, BLOCKER, 2, 0]);
    expect(firstRow(slide(b([2, 2, BLOCKER, 4, 4]), "right"), 5)).toEqual([0, 4, BLOCKER, 0, 8]);
  });

  it("reports slides and combines that match the result", () => {
    const out = slide(row([2, 2, 4, 4]), "left");
    expect(out.combines).toEqual([
      { to: 0, value: 4 },
      { to: 1, value: 8 },
    ]);
    expect(out.slides).toEqual([
      { from: 0, to: 0 },
      { from: 1, to: 0 },
      { from: 2, to: 1 },
      { from: 3, to: 1 },
    ]);
  });
});

describe("new tiles", () => {
  it("spawns only after a move that changes something, and a refused move draws nothing", () => {
    const b: MergeBoard = { size: 4, cells: [2, 4, 8, 16, ...Array(12).fill(0)], rng: 99 };
    expect(applyMove(b, "left")).toBeNull();
    expect(applyMove(b, "up")).toBeNull();
    const moved = applyMove(b, "down")!;
    expect(moved.spawned).not.toBeNull();
    expect(moved.board.rng).not.toBe(b.rng);
    expect(tileTotal(moved.board.cells)).toBe(tileTotal(b.cells) + moved.spawned!.value);
  });

  it("draws 2 about nine times in ten and 4 otherwise, always on an empty cell", () => {
    let fours = 0;
    let board: MergeBoard = { size: 4, cells: Array(16).fill(0), rng: 12345 };
    for (let i = 0; i < 4000; i++) {
      const out = spawnTile({ ...board, cells: Array(16).fill(0) });
      expect([2, 4]).toContain(out.spawned!.value);
      if (out.spawned!.value === 4) fours++;
      board = out.board;
    }
    expect(fours / 4000).toBeGreaterThan(0.08);
    expect(fours / 4000).toBeLessThan(0.12);
    const full: MergeBoard = { size: 2, cells: [2, 4, 8, 16], rng: 1 };
    expect(spawnTile(full)).toEqual({ board: full, spawned: null });
  });
});

describe("deals", () => {
  it("start every deal of every level legally: blockers in place, two small tiles, a move available", () => {
    for (const difficulty of GAME_DIFFICULTIES) {
      const level = MERGE_LEVELS[difficulty];
      for (let n = 1; n <= DEALS_PER_LEVEL; n++) {
        const seed = dealSeed("merge", puzzleIdFor(difficulty, n));
        const board = newMergeBoard(difficulty, seed);
        expect(board.cells).toHaveLength(level.size * level.size);
        const blockers = board.cells.flatMap((v, i) => (v === BLOCKER ? [i] : []));
        expect(blockers).toHaveLength(level.blockers);
        for (const i of blockers) expect(blockerSpots(level.size)).toContain(i);
        const tiles = board.cells.filter((v) => v > 0);
        expect(tiles).toHaveLength(2);
        for (const t of tiles) expect([2, 4]).toContain(t);
        expect(canMove(board)).toBe(true);
        expect(newMergeBoard(difficulty, seed)).toEqual(board);
      }
    }
  });

  it("keeps blockers off corners, off each other and off a corner's neighbours", () => {
    const size = MERGE_LEVELS.expert.size;
    const corners = [0, size - 1, size * (size - 1), size * size - 1];
    const neighbours = (i: number) => [i - size, i + size, i % size ? i - 1 : -1, i % size < size - 1 ? i + 1 : -1];
    const spots = blockerSpots(size);
    for (const s of spots) {
      expect(corners).not.toContain(s);
      for (const n of neighbours(s)) {
        expect(spots).not.toContain(n);
        for (const c of corners) expect(neighbours(c)).not.toContain(s);
      }
    }
    expect(MERGE_LEVELS.expert.blockers).toBeLessThanOrEqual(spots.length);
  });

  it("makes each level distinct: board, target or blockers", () => {
    expect(MERGE_LEVELS).toEqual({
      beginner: { size: 5, target: 512, blockers: 0 },
      intermediate: { size: 4, target: 1024, blockers: 0 },
      expert: { size: 5, target: 2048, blockers: 3 },
    });
    // The longest legal claim: every tile below the target before it first appears, each move adds at least 2.
    for (const d of GAME_DIFFICULTIES) {
      const { size, target, blockers } = MERGE_LEVELS[d];
      expect(((size * size - blockers) * (target / 2)) / 2).toBeLessThanOrEqual(MERGE_MAX_MOVES);
    }
  });
});

/** Plays `count` random moves (only real ones are recorded, as the board does), returning the moves and board. */
function randomGame(difficulty: (typeof GAME_DIFFICULTIES)[number], seed: number, count: number, pick: () => number) {
  let board = newMergeBoard(difficulty, seed);
  const moves: MergeDirection[] = [];
  let total = tileTotal(board.cells);
  for (let i = 0; i < count && canMove(board); i++) {
    const direction = MERGE_DIRECTIONS[Math.floor(pick() * 4)];
    const out = applyMove(board, direction);
    if (!out) continue;
    // A move keeps every tile's total and the new tile adds exactly its own number.
    expect(tileTotal(out.board.cells)).toBe(total + out.spawned!.value);
    // Each cell receives at most one combine, and a combine doubles what met there.
    const targets = out.combines.map((c) => c.to);
    expect(new Set(targets).size).toBe(targets.length);
    for (const c of out.combines) {
      const sources = out.slides.filter((s) => s.to === c.to).map((s) => board.cells[s.from]);
      expect(sources).toHaveLength(2);
      expect(sources[0]).toBe(sources[1]);
      expect(c.value).toBe(sources[0] * 2);
    }
    // Blockers never move.
    board.cells.forEach((v, idx) => {
      if (v === BLOCKER) expect(out.board.cells[idx]).toBe(BLOCKER);
    });
    total = tileTotal(out.board.cells);
    board = out.board;
    moves.push(direction);
  }
  return { board, moves };
}

describe("replay", () => {
  it("is deterministic and equals the live game over long random play (fuzz)", () => {
    const pick = seededRandom(2026);
    for (const difficulty of GAME_DIFFICULTIES) {
      for (let n = 1; n <= 6; n++) {
        const seed = dealSeed("merge", puzzleIdFor(difficulty, n));
        const live = randomGame(difficulty, seed, 1500, pick);
        const replay = replayMerge(difficulty, seed, live.moves);
        expect(replay.ok).toBe(true);
        if (replay.ok) expect(replay.board).toEqual(live.board);
        // Through the wire format too.
        expect(parseMoves(formatMoves(live.moves))).toEqual(live.moves);
      }
    }
  });

  it("refuses an illegal move, an unknown letter and a list over the cap", () => {
    const seed = dealSeed("merge", "b01");
    const board = newMergeBoard("beginner", seed);
    const refused = MERGE_DIRECTIONS.find((d) => !slide(board, d).changed);
    const allowed = MERGE_DIRECTIONS.find((d) => slide(board, d).changed)!;
    if (refused) expect(replayMerge("beginner", seed, [refused])).toEqual({ ok: false, reason: "illegal_move", at: 0 });
    // Repeating a move until it is refused: the refused one makes the list illegal.
    const moves: MergeDirection[] = [];
    let b = board;
    for (;;) {
      const out = applyMove(b, allowed);
      moves.push(allowed);
      if (!out) break;
      b = out.board;
    }
    expect(replayMerge("beginner", seed, moves)).toMatchObject({ ok: false, reason: "illegal_move", at: moves.length - 1 });
    expect(parseMoves("LRUDx")).toBeNull();
    expect(parseMoves("")).toEqual([]);
    expect(replayMerge("beginner", seed, Array(MERGE_MAX_MOVES + 1).fill("left"))).toMatchObject({ ok: false, reason: "too_long" });
  });

  it("accepts a cleared level only once its target appears, and finds the move that made it", () => {
    // A simple greedy player (keep the corner, prefer empty cells) on Beginner's first deals.
    const score = (cells: number[]) => cells.filter((v) => v === 0).length * 10 + (cells[0] > 0 ? Math.log2(cells[0]) * 3 : 0);
    let found = false;
    for (let n = 1; n <= 20 && !found; n++) {
      const seed = dealSeed("merge", puzzleIdFor("beginner", n));
      let board = newMergeBoard("beginner", seed);
      const moves: MergeDirection[] = [];
      while (canMove(board) && !hasTarget(board, 512) && moves.length < MERGE_MAX_MOVES) {
        const options = MERGE_DIRECTIONS.map((d) => ({ d, s: slide(board, d) })).filter((o) => o.s.changed);
        options.sort((a, b) => score(b.s.cells) - score(a.s.cells));
        const out = applyMove(board, options[0].d)!;
        moves.push(options[0].d);
        board = out.board;
      }
      if (!hasTarget(board, 512)) continue;
      found = true;
      expect(isClearedMergeGame("beginner", seed, moves)).toBe(true);
      const replay = replayMerge("beginner", seed, moves);
      expect(replay.ok && replay.reachedTargetAt).toBe(moves.length);
      // One move short: legal, but not cleared.
      expect(isClearedMergeGame("beginner", seed, moves.slice(0, -1))).toBe(false);
      // The same moves on another deal: not this game (illegal or not cleared).
      expect(isClearedMergeGame("beginner", dealSeed("merge", "b98"), moves)).toBe(false);
    }
    expect(found).toBe(true);
  });
});
