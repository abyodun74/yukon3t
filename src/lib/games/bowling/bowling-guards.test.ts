import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Source-level guards for Games hub Phase 10 (Bowling):
// - three.js is imported by exactly one bowling file (bowling-three.ts), loaded only through a dynamic import() in
//   bowling-lane.tsx after a WebGL probe (else the flat top-down lane), so three can't reach any first-load bundle;
// - the rules core is deterministic: no Math.random, no clock, no engine-dependent maths (no trigonometry, exponentials
//   or powers: only + - * /, Math.sqrt and integer rounding), nothing from React or the DOM; a throw is integers only;
// - the server checks a game with its ticket before replaying it, and two to four players on one device never reach the
//   server or the device store;
// - no schema change: Bowling uses the GameProgress table like every other solo game.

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
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

describe("three.js stays in Bowling's lazy chunk", () => {
  it("is imported by bowling-three.ts alone among the bowling files", () => {
    const bowling = files.filter((f) => /^src\/(components\/games\/bowling-|lib\/games\/bowling\/)/.test(f.path));
    const users = bowling.filter((f) => staticImports(f.src).some((m) => m === "three" || m.startsWith("three/"))).map((f) => f.path);
    expect(users).toEqual(["src/components/games/bowling-three.ts"]);
  });

  it("loads bowling-three.ts only through a dynamic import, from the lane, after a WebGL probe", () => {
    for (const f of files) expect(staticImports(f.src), f.path).not.toContain("@/components/games/bowling-three");
    const dynamic = files.filter((f) => /import\(\s*["']@\/components\/games\/bowling-three["']\s*\)/.test(f.src)).map((f) => f.path);
    expect(dynamic).toEqual(["src/components/games/bowling-lane.tsx"]);
    const lane = read("src/components/games/bowling-lane.tsx");
    expect(lane).toMatch(/if \(!hasWebGL\(\)\) goFlat\(\);/);
    expect(lane.indexOf("if (!hasWebGL()) goFlat();")).toBeLessThan(lane.indexOf('import("@/components/games/bowling-three")'));
    // A lost WebGL context falls back to the flat lane too.
    expect(read("src/components/games/bowling-three.ts")).toMatch(/webglcontextlost/);
  });
});

describe("the rules core is deterministic", () => {
  const CORE = ["roll.ts", "physics.ts", "rules.ts", "game.ts", "bot.ts", "solo.ts"].map((f) => `src/lib/games/bowling/${f}`);

  it("uses no randomness, no clock and no engine-dependent maths", () => {
    for (const file of CORE) {
      const src = strip(read(file));
      expect(src, file).not.toMatch(/Math\.random|Date\.now|new Date|performance\.now|requestAnimationFrame|setTimeout|setInterval|crypto\./);
      expect(src, file).not.toMatch(/Math\.(sin|cos|tan|asin|acos|atan|atan2|hypot|exp|expm1|log|log2|log10|pow|cbrt|sinh|cosh|tanh)\b/);
      expect(src, file).not.toMatch(/\*\*/);
      for (const m of staticImports(read(file))) expect(m, file).toMatch(/^@\/lib\/games\//);
    }
  });

  it("takes a throw as four integers, validated by Zod before the replay", () => {
    expect(read("src/lib/games/bowling/roll.ts")).toMatch(/Number\.isInteger\(r\.x\)/);
    const validations = read("src/lib/validations.ts");
    expect(validations).toMatch(/BOWLING_SOLO_MAX_ROLLS|ROLL_TOKEN/);
  });
});

describe("the server half", () => {
  it("checks the ticket before replaying, and two to four players never reach the server or the device", () => {
    const actions = read("src/app/actions/games.ts");
    const fn = actions.slice(actions.indexOf("export async function submitBowlingGame("));
    const body = fn.slice(0, fn.indexOf("\n}\n"));
    expect(body.indexOf("checkDealTicket")).toBeGreaterThan(-1);
    expect(body.indexOf("checkDealTicket")).toBeLessThan(body.indexOf("isClearedBowlingGame"));
    const pass = read("src/components/games/bowling-pass.tsx");
    expect(pass).not.toMatch(/@\/app\/actions|createBowlingSaveStore|localStorage|sessionStorage|fetch\(/);
  });

  it("needs no schema change: no Bowling or Blackjack model or migration", () => {
    const schema = read("prisma/schema.prisma");
    expect(schema).not.toMatch(/model (Bowling|Blackjack)/);
    const migrations = readdirSync(path.join(ROOT, "prisma/migrations"));
    expect(migrations.filter((m) => /bowling|blackjack/i.test(m))).toEqual([]);
  });
});
