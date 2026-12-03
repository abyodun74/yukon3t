// Runs the chess computer for the solo board (browser only). Normally off the main thread, in the static worker
// public/games/chess-worker.js (generated from bot.ts, chess-worker.test.ts keeps it identical; CSP worker-src 'self').
// If a worker can't be started, errors, or hasn't answered within WORKER_WATCHDOG_MS, the same deterministic
// computer runs on the main thread instead (after yielding once so the player's move is painted first). That fallback
// blocks the page for one search: about 50 ms on a desktop at Expert (bot.test.ts / CLAUDE.md), more on a slow phone;
// it gives exactly the same move either way, because the search is bounded by nodes, never by time. The watchdog only
// decides WHERE the move is computed, never WHICH move.

import { botMoveAfter, type ChessBotLevel } from "@/lib/games/chess/bot";

export const CHESS_WORKER_URL = "/games/chess-worker.js";

/** How long to wait for the worker before computing the move here instead. */
export const WORKER_WATCHDOG_MS = 8000;

type Pending = { moves: string[]; level: ChessBotLevel; seed: number; resolve: (move: string | null) => void; timer: number };

export type ChessBotRunner = {
  move(moves: string[], level: ChessBotLevel, seed: number): Promise<string | null>;
  dispose(): void;
};

function onMainThread(moves: string[], level: ChessBotLevel, seed: number): Promise<string | null> {
  return new Promise((resolve) => {
    window.setTimeout(() => {
      try {
        resolve(botMoveAfter(moves, level, seed));
      } catch {
        resolve(null);
      }
    }, 0);
  });
}

export function createChessBotRunner(): ChessBotRunner {
  let worker: Worker | null = null;
  let broken = false;
  let nextId = 1;
  const pending = new Map<number, Pending>();

  const fallBack = () => {
    broken = true;
    worker?.terminate();
    worker = null;
    for (const [id, p] of pending) {
      window.clearTimeout(p.timer);
      pending.delete(id);
      void onMainThread(p.moves, p.level, p.seed).then(p.resolve);
    }
  };

  const ensureWorker = (): Worker | null => {
    if (broken || typeof Worker === "undefined") return null;
    if (worker) return worker;
    try {
      worker = new Worker(CHESS_WORKER_URL);
    } catch {
      broken = true;
      return null;
    }
    worker.onmessage = (event: MessageEvent<{ id: number; move: string | null }>) => {
      const p = pending.get(event.data?.id);
      if (!p) return;
      window.clearTimeout(p.timer);
      pending.delete(event.data.id);
      p.resolve(typeof event.data.move === "string" ? event.data.move : null);
    };
    worker.onerror = () => fallBack();
    worker.onmessageerror = () => fallBack();
    return worker;
  };

  return {
    move(moves, level, seed) {
      const w = ensureWorker();
      if (!w) return onMainThread(moves, level, seed);
      return new Promise((resolve) => {
        const id = nextId++;
        const timer = window.setTimeout(() => fallBack(), WORKER_WATCHDOG_MS);
        pending.set(id, { moves, level, seed, resolve, timer });
        try {
          w.postMessage({ id, moves, level, seed });
        } catch {
          fallBack();
        }
      });
    },
    dispose() {
      for (const p of pending.values()) window.clearTimeout(p.timer);
      pending.clear();
      worker?.terminate();
      worker = null;
    },
  };
}
