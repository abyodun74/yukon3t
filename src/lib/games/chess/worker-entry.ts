// The entry point of the static chess worker, public/games/chess-worker.js. NOT imported by the app: Turbopack
// mis-emits bundled `new Worker(new URL(...))` workers as raw .ts assets (see "Post music" in CLAUDE.md), so the worker
// is a plain static file instead, generated from this entry and the engine/bot sources by
// `node scripts/build-chess-worker.mjs`, and chess-worker.test.ts fails if the committed file differs from a fresh
// build (so the browser's computer can never drift from the one the server replays). The page loads it with
// `new Worker("/games/chess-worker.js")` (CSP worker-src 'self'); see src/lib/games/chess/bot-client.ts.
//
// Protocol: the page posts { id, moves, level, seed } (moves = the whole game so far as UCI) and gets back
// { id, move } (UCI, or null when there is no legal move or the history isn't legal).

import { botMoveAfter, type ChessBotLevel } from "@/lib/games/chess/bot";

type Request = { id: number; moves: string[]; level: ChessBotLevel; seed: number };

const scope = globalThis as unknown as {
  onmessage: ((event: { data: Request }) => void) | null;
  postMessage: (message: unknown) => void;
};

scope.onmessage = (event) => {
  const { id, moves, level, seed } = event.data;
  let move: string | null = null;
  try {
    move = botMoveAfter(moves, level, seed);
  } catch {
    move = null;
  }
  scope.postMessage({ id, move });
};
