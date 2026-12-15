import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Source-level guards for Games hub Phase 5 (Pool and Snooker):
// - three.js is imported by exactly one cue file (cue-three.ts), and that file only ever through a dynamic import()
//   in cue-table.tsx, so three can't reach the first-load bundle of the Games page or any other route through the cue
//   games (the gift reveal's own lazy 3D scenes are separate and unchanged);
// - the simulation, rules, computer and shot files are deterministic: no Math.random, no clock, no engine-dependent
//   trigonometry (Math.sin/cos/tan/atan2/hypot/exp/pow), and nothing in them is imported from React or the DOM;
// - the table keeps its touch and accessibility contract (touch-action none on .cue-stage only, no tab swipe, a polite
//   live region in both modes, 44px controls, keyboard aim + Enter to shoot, a 2D fallback, reduced motion never skips
//   the roll);
// - the one migration is four enum values alone (additive; no DROP).

const ROOT = process.cwd();
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "generated" || name === "node_modules") continue;
      walk(full, out);
    } else if (/\.(ts|tsx|mts)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}
const files = walk(path.join(ROOT, "src")).map((f) => ({ path: path.relative(ROOT, f).replace(/\\/g, "/"), src: readFileSync(f, "utf8") }));
const staticImports = (src: string) => [...src.matchAll(/^import\s+(?!type\b)[^;]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1]);

describe("three.js stays out of every bundle but the cue table's lazy chunk", () => {
  it("is imported by cue-three.ts alone among the cue files (and soccer-three.ts, racing-three.ts and bowling-three.ts, the shootout's, Ghost Racing's and Bowling's own lazy chunks)", () => {
    const games = files.filter((f) => /^src\/(components|lib)\/games\//.test(f.path));
    const users = games.filter((f) => staticImports(f.src).some((m) => m === "three" || m.startsWith("three/"))).map((f) => f.path);
    // Deliberately added (Phase 8): racing-three.ts, only ever loaded with a dynamic import from racing-stage.tsx
    // (src/lib/games/racing/racing-guards.test.ts). And (Phase 10) bowling-three.ts, only ever loaded with a dynamic import
    // from bowling-lane.tsx after a WebGL probe (src/lib/games/bowling/bowling-guards.test.ts).
    expect(users).toEqual(["src/components/games/bowling-three.ts", "src/components/games/cue-three.ts", "src/components/games/racing-three.ts", "src/components/games/soccer-three.ts"]);
  });

  it("loads cue-three.ts only through a dynamic import, from the cue table", () => {
    for (const f of files) expect(staticImports(f.src), f.path).not.toContain("@/components/games/cue-three");
    const dynamic = files.filter((f) => /import\(\s*["']@\/components\/games\/cue-three["']\s*\)/.test(f.src)).map((f) => f.path);
    expect(dynamic).toEqual(["src/components/games/cue-table.tsx"]);
    expect(read("src/components/games/cue-table.tsx")).toMatch(/if \(!hasWebGL\(\)\) goFlat\(\);/);
  });
});

describe("the simulation is deterministic", () => {
  const SIM = ["det-math.ts", "physics.ts", "rules.ts", "bot.ts", "shot.ts", "solo.ts", "table.ts"].map((f) => `src/lib/games/cue/${f}`);

  it("uses no randomness, no clock and no engine-dependent maths", () => {
    for (const file of SIM) {
      const src = read(file)
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      expect(src, file).not.toMatch(/Math\.random|Date\.now|new Date|performance\.now|setTimeout|setInterval/);
      expect(src, file).not.toMatch(/Math\.(sin|cos|tan|asin|acos|atan|atan2|hypot|exp|expm1|log|pow|cbrt|sinh|cosh|tanh)\b/);
      expect(src, file).not.toMatch(/\*\*/);
      for (const m of staticImports(read(file))) expect(m, file).toMatch(/^@\/lib\/games\//);
    }
  });

  it("is checked on the server by the same files the board runs", () => {
    const actions = read("src/app/actions/games.ts");
    expect(actions).toMatch(/import \{ isClearedCueGame \} from "@\/lib\/games\/cue\/solo";/);
    expect(read("src/lib/games/matches.ts")).toMatch(/from "@\/lib\/games\/cue\/rules"/);
    expect(read("src/components/games/cue-solo.tsx")).toMatch(/chooseCueBotShot\(solo\.state, deal\.difficulty as CueBotLevel, deal\.seed, solo\.steps\.length\)/);
  });
});

describe("the cue table's contract", () => {
  const table = read("src/components/games/cue-table.tsx");
  const solo = read("src/components/games/cue-solo.tsx");
  const together = read("src/components/games/cue-matches.tsx");
  const css = read("src/app/globals.css");

  it("takes touches on the table only, never the tab swipe, and sits above the gift universes in the CSS", () => {
    const start = css.indexOf("/* Games hub: Pool and Snooker");
    expect(start).toBeGreaterThan(-1);
    expect(start).toBeLessThan(css.indexOf("/* ---------- Gift universes"));
    const section = css.slice(start, css.indexOf("/* Games hub:", start + 10));
    expect(section).toMatch(/\.cue-stage \{[^}]*touch-action: none;/);
    expect(section).not.toMatch(/cq[whib]|cqmin|cqmax|animation|transition/);
    expect(table).toMatch(/className="cue-stage /);
    expect(table).toMatch(/data-no-tab-swipe=""/);
  });

  it("aims with a keyboard slider, native range inputs for strength and spin, Enter to shoot, and 44px controls", () => {
    expect(table).toMatch(/role="slider"/);
    for (const key of ["ArrowRight", "ArrowLeft", "PageUp", "PageDown"]) expect(table).toContain(`e.key === "${key}"`);
    expect(table).toMatch(/e\.key === "Enter"/);
    expect(table.match(/type="range"/g)).toHaveLength(3);
    expect(table).toMatch(/role="application"/);
    expect(table).toMatch(/min-h-11/);
    expect(table).not.toMatch(/min-h-(8|9|10)\b/);
  });

  it("falls back to the 2D canvas, announces every shot politely, always plays the roll (also under reduced motion), and has no clock", () => {
    expect(table).toMatch(/createCanvasRenderer\(canvas\.current\)/);
    for (const src of [solo, together]) {
      expect(src).toMatch(/role="status" aria-live="polite"/);
      expect(src).toMatch(/describeCueShot\(/);
      // Samsung's "Remove animations" turns prefers-reduced-motion on in the WebView: a shot is always played back.
      expect(src).not.toMatch(/matchMedia|reducedMotion/);
      expect(src).toMatch(/playCueShot\([^)]*, true\)/);
      expect(src).toMatch(/setPlayback\(\{ key: playKey\.current, frames: out\.sim\.frames/);
      expect(src).not.toMatch(/setInterval|usePolling/);
    }
    expect(together).toMatch(/useRealtimeEvent\(REALTIME_CHANNELS\.gameMatches\(viewerId\), "changed", refresh\)/);
    expect(together).toMatch(/getGameMatches\(\{ game \}\)/);
    expect(together).toMatch(/playMatchMove\(\{ matchId: before\.id, move: token, expectedMoveCount: before\.moveCount \}\)/);
    expect(read("src/components/games/games-hub.tsx")).toMatch(/pool: \(\{ viewerId, pool, openMatchId, openMatchGame \}\) =>/);
  });
});

describe("storage", () => {
  it("adds the four cue endings as enum values alone, nothing else", () => {
    const strip = (sql: string) => sql.split("\n").filter((l) => l.trim() && !l.trim().startsWith("--")).join("\n");
    expect(strip(read("prisma/migrations/20261214120000_game_match_cue_ends/migration.sql"))).toBe(
      [
        `ALTER TYPE "GameMatchEnd" ADD VALUE IF NOT EXISTS 'EIGHT_BALL';`,
        `ALTER TYPE "GameMatchEnd" ADD VALUE IF NOT EXISTS 'EIGHT_BALL_FOUL';`,
        `ALTER TYPE "GameMatchEnd" ADD VALUE IF NOT EXISTS 'FINAL_BLACK';`,
        `ALTER TYPE "GameMatchEnd" ADD VALUE IF NOT EXISTS 'FINAL_BLACK_FOUL';`,
      ].join("\n"),
    );
    const schema = read("prisma/schema.prisma");
    const ends = schema.slice(schema.indexOf("enum GameMatchEnd {"), schema.indexOf("}", schema.indexOf("enum GameMatchEnd {")));
    for (const v of ["EIGHT_BALL", "EIGHT_BALL_FOUL", "FINAL_BLACK", "FINAL_BLACK_FOUL"]) expect(ends).toMatch(new RegExp(`\\n\\s+${v}\\n`));
  });
});
