import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { botMoveAfter, type ChessBotLevel } from "@/lib/games/chess/bot";

// The browser's chess computer runs in a static worker, public/games/chess-worker.js, generated from the TypeScript
// engine and computer by scripts/build-chess-worker.mjs (a static file because Turbopack mis-emits bundled workers).
// The server replays a solo game with the TypeScript computer, so the two must never drift: the committed file must be
// exactly a fresh build of the current sources, and running it must answer what the TypeScript computer answers.
// If this fails after a change to src/lib/games/chess/, run `node scripts/build-chess-worker.mjs` and commit the file.

const ROOT = process.cwd();
const WORKER = path.join(ROOT, "public", "games", "chess-worker.js");
const committed = () => readFileSync(WORKER, "utf8").replace(/\r\n/g, "\n");

describe("the static chess worker", () => {
  it("is exactly a fresh build of the engine and computer sources", { timeout: 60_000 }, () => {
    const fresh = execFileSync(process.execPath, [path.join(ROOT, "scripts", "build-chess-worker.mjs"), "--stdout"], {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    }).replace(/\r\n/g, "\n");
    expect(fresh.length).toBeGreaterThan(10_000);
    expect(committed() === fresh, "public/games/chess-worker.js is stale: run node scripts/build-chess-worker.mjs").toBe(true);
  });

  it("answers exactly what the TypeScript computer answers", { timeout: 60_000 }, () => {
    const replies: unknown[] = [];
    const scope: Record<string, unknown> = { postMessage: (m: unknown) => replies.push(m) };
    scope.globalThis = scope;
    scope.self = scope;
    vm.runInNewContext(committed(), scope);
    const onmessage = scope.onmessage as (event: { data: unknown }) => void;
    expect(typeof onmessage).toBe("function");
    const games: [string[], ChessBotLevel, number][] = [
      [[], "beginner", 1],
      [["e2e4", "e7e5", "g1f3"], "intermediate", 99],
      [["d2d4", "d7d5", "c2c4", "e7e6", "b1c3"], "expert", 12345],
      [["e2e4", "illegal"], "expert", 1],
    ];
    games.forEach(([moves, level, seed], id) => {
      onmessage({ data: { id, moves, level, seed } });
      expect(replies.at(-1)).toEqual({ id, move: botMoveAfter(moves, level, seed) });
    });
    expect(replies.at(-1)).toEqual({ id: 3, move: null });
  });

  it("is loaded by path, never bundled", () => {
    const client = readFileSync(path.join(ROOT, "src", "lib", "games", "chess", "bot-client.ts"), "utf8");
    expect(client).toMatch(/new Worker\(CHESS_WORKER_URL\)/);
    expect(client).toMatch(/export const CHESS_WORKER_URL = "\/games\/chess-worker\.js";/);
    expect(client).not.toMatch(/new URL\(/);
  });
});
