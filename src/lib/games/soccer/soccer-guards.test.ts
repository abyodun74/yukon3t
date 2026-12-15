import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Source-level guards for Games hub Phase 7 (Penalty Shootout):
// - three.js is imported by exactly one shootout file (soccer-three.ts), and that file only ever through a dynamic
//   import() in soccer-pitch.tsx after a WebGL probe, so three can't reach any first-load bundle;
// - the resolver, rules, computer and solo files are deterministic: no Math.random, no clock, no engine-dependent maths
//   (no trigonometry at all), and nothing in them is imported from React or the DOM;
// - the pitch keeps its touch and accessibility contract (touch-action none on .soccer-stage, no tab swipe, grids with a
//   roving tab stop and arrow keys, Enter to kick / dive, native range inputs, 44px controls, a 2D fallback, a polite
//   live region in both modes, reduced motion never skips the playback, no clock);
// - two players on one device call no server action and save nothing; no schema change (GameProgress is reused).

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

describe("three.js stays in the shootout's lazy chunk", () => {
  it("is imported by soccer-three.ts alone among the shootout files", () => {
    const shootout = files.filter((f) => /^src\/(components\/games\/soccer-|lib\/games\/soccer\/)/.test(f.path));
    const users = shootout.filter((f) => staticImports(f.src).some((m) => m === "three" || m.startsWith("three/"))).map((f) => f.path);
    expect(users).toEqual(["src/components/games/soccer-three.ts"]);
  });

  it("loads soccer-three.ts only through a dynamic import, from the pitch, after a WebGL probe", () => {
    for (const f of files) expect(staticImports(f.src), f.path).not.toContain("@/components/games/soccer-three");
    const dynamic = files.filter((f) => /import\(\s*["']@\/components\/games\/soccer-three["']\s*\)/.test(f.src)).map((f) => f.path);
    expect(dynamic).toEqual(["src/components/games/soccer-pitch.tsx"]);
    expect(read("src/components/games/soccer-pitch.tsx")).toMatch(/if \(!hasWebGL\(\)\) goFlat\(\);/);
  });
});

describe("the shootout is deterministic", () => {
  const SIM = ["resolver.ts", "shootout.ts", "bot.ts", "solo.ts", "teams.ts"].map((f) => `src/lib/games/soccer/${f}`);

  it("uses no randomness, no clock and no engine-dependent maths", () => {
    for (const file of SIM) {
      const src = strip(read(file));
      expect(src, file).not.toMatch(/Math\.random|Date\.now|new Date|performance\.now|setTimeout|setInterval|crypto\./);
      expect(src, file).not.toMatch(/Math\.(sin|cos|tan|asin|acos|atan|atan2|hypot|exp|expm1|log|pow|cbrt|sinh|cosh|tanh|sqrt)\b/);
      expect(src, file).not.toMatch(/\*\*/);
      for (const m of staticImports(read(file))) expect(m, file).toMatch(/^@\/lib\/games\//);
    }
  });

  it("is checked on the server by the same files the board runs", () => {
    expect(read("src/app/actions/games.ts")).toMatch(/import \{ isClearedSoccerGame \} from "@\/lib\/games\/soccer\/solo";/);
    expect(read("src/components/games/soccer-solo.tsx")).toMatch(/replaySoccerSolo\(deal\.difficulty, deal\.seed, \[\.\.\.tokens, token\]\)/);
  });
});

describe("the pitch's contract", () => {
  const pitch = read("src/components/games/soccer-pitch.tsx");
  const solo = read("src/components/games/soccer-solo.tsx");
  const pass = read("src/components/games/soccer-pass.tsx");
  const css = read("src/app/globals.css");

  it("takes touches on the stage only, never the tab swipe, and sits above the gift universes in the CSS", () => {
    const start = css.indexOf("/* Games hub: Penalty Shootout");
    expect(start).toBeGreaterThan(-1);
    expect(start).toBeLessThan(css.indexOf("/* ---------- Gift universes"));
    const section = css.slice(start, css.indexOf("/* Games hub:", start + 10));
    expect(section).toMatch(/\.soccer-stage \{[^}]*touch-action: none;/);
    expect(section).not.toMatch(/\d(cqh|cqw|cqi|cqb|cqmin|cqmax)\b|container-type|\bfilter\s*:/);
    expect(section).toMatch(/@media \(prefers-reduced-motion: no-preference\)/);
    expect(pitch).toMatch(/className="soccer-stage /);
    expect(pitch.match(/data-no-tab-swipe=""/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it("aims and dives through grids with a roving tab stop and arrow keys, native ranges, Enter, and 44px controls", () => {
    expect(pitch.match(/^\s+role="grid"$/gm)).toHaveLength(2);
    expect(pitch).toMatch(/role="gridcell"/);
    expect(pitch).toMatch(/tabIndex=\{on \? 0 : -1\}/);
    expect(pitch.match(/dir="ltr"/g)!.length).toBeGreaterThanOrEqual(2);
    for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "Enter"]) expect(pitch).toContain(`e.key === "${key}"`);
    expect(pitch.match(/type="range"/g)).toHaveLength(2);
    expect(pitch).toMatch(/min-h-11/);
    expect(pitch).not.toMatch(/min-h-(8|9|10)\b/);
    expect(pitch).toMatch(/createFlatRenderer\(canvas\.current\)/);
  });

  it("announces every kick politely in both modes, always plays the kick (also under reduced motion), and has no game clock", () => {
    for (const src of [solo, pass]) {
      expect(src).toMatch(/role="status" aria-live="polite"/);
      expect(src).toMatch(/describeKick\(/);
      // Samsung's "Remove animations" turns prefers-reduced-motion on in the WebView: the kick always plays.
      expect(src).not.toMatch(/matchMedia|reducedMotion/);
      expect(src).toMatch(/setPlayback\(\{ key: playKey\.current, kick: record\.kick, result: record\.result \}\)/);
      expect(src).not.toMatch(/setInterval|usePolling/);
    }
    // The goal sound plays through the celebration controller (mute, calls, sessions), also under reduced motion.
    expect(pitch).toMatch(/playCelebrationSound\(shown\.seed, renderGoalSound\)/);
    // Under reduced motion only the confetti is dropped; the renderers never read the setting.
    expect(pitch).toMatch(/!prefersReducedMotion\(\) &&/);
    for (const f of ["soccer-three", "soccer-flat", "soccer-renderer"]) expect(read(`src/components/games/${f}.ts`)).not.toMatch(/matchMedia|reducedMotion/);
    expect(pitch).toMatch(/unlockCelebrationSound\(\);\s*onKick/);
  });

  it("keeps two players on one device off the server and out of storage", () => {
    expect(pass).not.toMatch(/@\/app\/actions|localStorage|sessionStorage|fetch\(|createSoccerSaveStore/);
    expect(read("src/components/games/games-hub.tsx")).toMatch(/soccer: \(\{ viewerId, soccer \}\) => <SoccerGame viewerId=\{viewerId\} initial=\{soccer\} \/>/);
  });

  it("needs no schema change: no soccer model, no migration", () => {
    const schema = read("prisma/schema.prisma");
    expect(schema).not.toMatch(/model \w*(Soccer|Penalty)\w* \{/);
    const migrations = readdirSync(path.join(ROOT, "prisma/migrations"));
    expect(migrations.filter((m) => /soccer|penalt/i.test(m))).toEqual([]);
  });
});
