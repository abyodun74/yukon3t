import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Source-level guards for Games hub Phase 8 (Ghost Racing):
// - three.js is imported by exactly one racing file (racing-three.ts), loaded only through a dynamic import() in
//   racing-stage.tsx after a WebGL probe, so three can't reach any first-load bundle;
// - the simulation core is deterministic: no Math.random, no clock, no engine-dependent maths (no trigonometry,
//   exponentials or powers: only + - * /, Math.sqrt, trunc/floor/round and the fixed integer table), nothing from React
//   or the DOM;
// - the stage advances the simulation only by whole ticks from the accumulator and samples inputs per tick (the frame
//   rate never reaches the simulation), keeps its touch and accessibility contract, has a 2D fallback, a polite live
//   region and no polling;
// - the server checks a run with its ticket before replaying it; shared runs: every action re-derives a verified member,
//   validates and limits first, re-checks membership (or, for runs shared with connections, the accepted connection per
//   owner), never sends a notification, and the server half is server-only with exact selects; the schema and the first
//   migration are additive, and the connections migration only swaps the space CHECK (new one first, NULL-safe).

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

describe("three.js stays in Ghost Racing's lazy chunk", () => {
  it("is imported by racing-three.ts alone among the racing files", () => {
    const racing = files.filter((f) => /^src\/(components\/games\/racing-|lib\/games\/racing\/)/.test(f.path));
    const users = racing.filter((f) => staticImports(f.src).some((m) => m === "three" || m.startsWith("three/"))).map((f) => f.path);
    expect(users).toEqual(["src/components/games/racing-three.ts"]);
  });

  it("loads racing-three.ts only through a dynamic import, from the stage, after a WebGL probe", () => {
    for (const f of files) expect(staticImports(f.src), f.path).not.toContain("@/components/games/racing-three");
    const dynamic = files.filter((f) => /import\(\s*["']@\/components\/games\/racing-three["']\s*\)/.test(f.src)).map((f) => f.path);
    expect(dynamic).toEqual(["src/components/games/racing-stage.tsx"]);
    expect(read("src/components/games/racing-stage.tsx")).toMatch(/if \(!hasWebGL\(\)\) goFlat\(\);/);
  });
});

describe("the simulation core is deterministic", () => {
  const CORE = ["fixed.ts", "tracks.ts", "sim.ts", "inputs.ts", "ai.ts", "solo.ts", "runner.ts", "check.ts"].map((f) => `src/lib/games/racing/${f}`);

  it("uses no randomness, no clock and no engine-dependent maths", () => {
    for (const file of CORE) {
      const src = strip(read(file));
      expect(src, file).not.toMatch(/Math\.random|Date\.now|new Date|performance\.now|requestAnimationFrame|setTimeout|setInterval|crypto\./);
      expect(src, file).not.toMatch(/Math\.(sin|cos|tan|asin|acos|atan|atan2|hypot|exp|expm1|log|log2|log10|pow|cbrt|sinh|cosh|tanh)\b/);
      expect(src, file).not.toMatch(/\*\*/);
      for (const m of staticImports(read(file))) expect(m, file).toMatch(/^@\/lib\/games\//);
    }
  });

  it("is checked on the server by the same files the board runs", () => {
    expect(read("src/app/actions/games.ts")).toMatch(/import \{ racingClearVerdict \} from "@\/lib\/games\/racing\/solo";/);
    expect(read("src/components/games/racing-stage.tsx")).toMatch(/new RaceSession\(/);
  });
});

describe("the stage's contract", () => {
  const stage = read("src/components/games/racing-stage.tsx");
  const solo = read("src/components/games/racing-solo.tsx");
  const game = read("src/components/games/racing-game.tsx");
  const css = read("src/app/globals.css");

  it("advances the race only by whole ticks from the accumulator, sampling the controls per tick", () => {
    expect(stage).toMatch(/const clock = createTickAccumulator\(\);/);
    expect(stage).toMatch(/const ticks = clock\.frame\(now\);\s*if \(ticks > 0\) s\.advance\(ticks, \(\) => held\(\)\);/);
    expect(stage).not.toMatch(/stepCar\(/);
    expect(stage).not.toMatch(/setInterval|usePolling/);
  });

  it("takes touches on the stage only, never the tab swipe, and sits above the gift universes in the CSS", () => {
    const start = css.indexOf("/* Games hub: Ghost Racing");
    expect(start).toBeGreaterThan(-1);
    expect(start).toBeLessThan(css.indexOf("/* ---------- Gift universes"));
    const section = css.slice(start, css.indexOf("/* Games hub:", start + 10));
    expect(section).toMatch(/\.racing-stage \{[^}]*touch-action: none;/);
    expect(section).not.toMatch(/\d(cqh|cqw|cqi|cqb|cqmin|cqmax)\b|container-type|\bfilter\s*:/);
    expect(section).toMatch(/@media \(prefers-reduced-motion: no-preference\)/);
    expect(stage).toMatch(/className="racing-stage /);
    expect(stage.match(/data-no-tab-swipe=""/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("offers buttons of at least 56px, keyboard keys, a focusable application stage, a 2D fallback and a polite live region", () => {
    expect(stage.match(/className="racing-key [^"]*min-h-14/g)?.length).toBeGreaterThanOrEqual(3);
    expect(stage).toMatch(/role="application"/);
    expect(stage).toMatch(/tabIndex=\{0\}/);
    for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) expect(stage).toContain(`${key}:`);
    expect(stage).toMatch(/" ": "brake"/);
    expect(stage).toMatch(/createFlatRenderer\(canvas\.current, setup\)/);
    expect(game).toMatch(/role="status" aria-live="polite"/);
    // Reduced motion: no confetti (and the renderers drop shake and dust); no gyro anywhere.
    expect(stage).toMatch(/\{!reducedMotion &&\s*pieces\.map/);
    for (const src of [stage, solo, game, read("src/components/games/racing-three.ts")]) expect(src).not.toMatch(/deviceorientation|DeviceOrientation|devicemotion/);
  });

  it("plays only the celebration sounds, through the shared controller (mute, calls, sessions); no engine sound", () => {
    expect(stage).toMatch(/playCelebrationApplause\(/);
    expect(stage).toMatch(/playCelebrationSound\(.*, renderGroanSound\)/);
    expect(stage).not.toMatch(/new AudioContext|new Audio\(/);
  });

  it("sends a run to be checked only when it finished ahead and wasn't assisted", () => {
    expect(solo).toMatch(/if \(result\.outcome === "ahead" && !assisted\) void submit\(run, deal\);/);
    expect(solo).toMatch(/waitBeforeCheckMs\("racing", ticks, forDeal\.receivedAt, Date\.now\(\)\)/);
  });
});

describe("shared runs (actions/game-ghosts.ts)", () => {
  const actions = read("src/app/actions/game-ghosts.ts");
  const data = read("src/lib/games/ghosts-data.ts");
  const names = [...actions.matchAll(/export async function (\w+)\(/g)].map((m) => m[1]);

  it("re-derive a verified member first, validate, limit, and never notify anyone", () => {
    expect(names.sort()).toEqual(["deleteGhost", "getGhostSpaces", "listSharedGhosts", "loadGhostRace", "shareGhost"]);
    for (const name of names) {
      const body = actions.slice(actions.indexOf(`export async function ${name}(`));
      const fn = body.slice(0, body.indexOf("\n}\n"));
      expect(fn, name).toMatch(/\{\n\s*const user = await requireVerifiedUser\(\);\n/);
      expect(fn, name).toMatch(/checkRateLimit\("gameGhost(Read|Share|Manage)", user\.id\)/);
      if (name !== "getGhostSpaces") expect(fn, name).toMatch(/Schema\.safeParse\(input\)/);
    }
    for (const src of [actions, data]) {
      expect(src).not.toMatch(/sendPush|sendFcm|pushActivity|notification\.create|notifyBadgeChange|publishEvent/);
      expect(src).not.toMatch(/include:\s*\{/);
      expect(src).not.toMatch(/prisma\.user\./);
    }
  });

  it("re-check membership on every list, race and share, and check a shared run's ticket before replaying it", () => {
    const fn = (name: string) => {
      const body = actions.slice(actions.indexOf(`export async function ${name}(`));
      return body.slice(0, body.indexOf("\n}\n"));
    };
    // A Circle or Collab always needs membership; only a connections run (CONNECTION) skips it.
    expect(fn("listSharedGhosts")).toMatch(/if \(space\.kind !== "CONNECTION" && !\(await memberOfSpace\(user\.id, space\)\)\) return \{ error: "unavailable" \};/);
    expect(fn("shareGhost")).toMatch(/if \(space\.kind !== "CONNECTION" && !\(await memberOfSpace\(user\.id, space\)\)\) return \{ error: "unavailable" \};/);
    expect(fn("loadGhostRace")).toMatch(/loadGhostForRace\(user, parsed\.data\.ghostId\)/);
    // Someone else's run goes through pairPlayable for every venue (an accepted connection for CONNECTION), then the PIN.
    expect(data).toMatch(/if \(!\(await pairPlayable\(viewer, row\.userId, venue\)\)\) return \{ error: "not_found" \};\s*if \(\(await lockedPeerIds\(viewer\.id\)\)\.has\(row\.userId\)\) return \{ error: "hidden_locked" \};/);
    expect(data).toMatch(/if \(venue\.kind !== "CONNECTION" && !\(await memberOfSpace\(viewer\.id, venue\)\)\) return \{ error: "unavailable" \};/);
    const share = fn("shareGhost");
    expect(share.indexOf("checkDealTicket")).toBeGreaterThan(-1);
    expect(share.indexOf("checkDealTicket")).toBeLessThan(share.indexOf("checkRun("));
    // An assisted run is refused, and steering the board can't produce is a failed check, before anything is saved.
    expect(share).toMatch(/if \(run\.assisted\) return \{ error: "assisted" \};\s*if \(!run\.humanSteering\) return \{ error: "check_failed" \};/);
    expect(share.indexOf("checkRun(")).toBeLessThan(share.indexOf("saveGhost("));
  });

  it("offer 'Your connections' as the fixed first option in both pickers, so there is always somewhere to share and race", () => {
    expect(read("src/components/games/racing-venue.ts")).toContain('export const CONNECTIONS_KEY = "CONNECTION";');
    for (const file of ["src/components/games/racing-shared.tsx", "src/components/games/racing-share.tsx"]) {
      const src = read(file);
      expect(src, file).toContain('import { CONNECTIONS_KEY, settleVenueChoice, spaceChoiceKey, venueOfChoice } from "@/components/games/racing-venue";');
      // A Circle or Collab that has gone since falls back to "Your connections" instead of an endless "Loading…".
      expect(src, file).toMatch(/settleVenueChoice\(current, res\.spaces\)/);
      expect(src, file).toMatch(/<option value=\{CONNECTIONS_KEY\}>\{(ts|t)\.connectionsOption\}<\/option>\n\s+\{spaces\.map/);
      expect(src, file).not.toMatch(/noSpaces|spaces\.length === 0/);
    }
    const shared = read("src/components/games/racing-shared.tsx");
    expect(shared).toContain("const venue = useMemo(() => (spaces === null ? null : venueOfChoice(space, spaces)), [spaces, space]);");
    expect(shared).toContain("setSpace((current) => settleVenueChoice(current, []));");
    expect(shared).toMatch(/g\.space\.kind === "CONNECTION"\s*\? format\(ts\.mineLineConnections/);
    expect(shared).toMatch(/g\.space\.kind === "CONNECTION"\s*\? format\(ts\.deleteLabelConnections/);
    const share = read("src/components/games/racing-share.tsx");
    expect(share).toContain("const venue = spaces ? venueOfChoice(choice, spaces) : null;");
    expect(share).toContain("choice === CONNECTIONS_KEY ? t.connectionsHint : t.hint");
  });

  it("keep the server half and its importers on the server, with exact selects", () => {
    const importers = files.filter((f) => staticImports(f.src).includes("@/lib/games/ghosts-data")).map((f) => f.path);
    expect(importers.sort()).toEqual(["src/app/actions/game-ghosts.ts", "src/app/actions/profile.ts"]);
    for (const f of files.filter((x) => /^\s*["']use client["']/m.test(x.src))) {
      expect(staticImports(f.src), f.path).not.toContain("@/lib/games/ghosts-data");
    }
    expect(data).toMatch(/const OWNER_SELECT = \{/);
    expect(read("src/app/actions/profile.ts")).toMatch(/const gameGhosts = await loadGhostExport\(user\.id\);/);
  });
});

describe("the schema and migration", () => {
  it("add one model, unique per person, space and track, cascading with the account, the Circle and the Collab", () => {
    const schema = read("prisma/schema.prisma");
    const start = schema.indexOf("model GameGhost {");
    expect(start).toBeGreaterThan(-1);
    const block = schema.slice(start, schema.indexOf("\n}", start));
    expect(block).toMatch(/@@unique\(\[userId, spaceKey, trackKey\]\)/);
    expect(block.match(/onDelete: Cascade/g)).toHaveLength(3);
    expect(block).not.toMatch(/\bname\b|\brank|\bposition\b|\bplace\b/);
  });

  it("is additive (no DROP, nothing existing altered but its own table) with the one-space and bounds checks", () => {
    const sql = read("prisma/migrations/20261216120000_game_ghosts/migration.sql");
    const statements = sql
      .split("\n")
      .filter((l) => !l.startsWith("--"))
      .join("\n");
    expect(statements).not.toMatch(/\bDROP\b/i);
    expect(statements).not.toMatch(/\bALTER TABLE "(?!GameGhost)/);
    expect(statements).toMatch(/CREATE TABLE "GameGhost"/);
    expect(statements).toMatch(/CREATE UNIQUE INDEX "GameGhost_userId_spaceKey_trackKey_key"/);
    expect(statements).toMatch(/"GameGhost_one_space_check" CHECK/);
    expect(statements).toMatch(/'circle:' \|\| "circleId"/);
    expect(statements).toMatch(/"GameGhost_run_bounds_check" CHECK/);
    for (const fk of ["userId", "circleId", "collabId"]) expect(statements).toMatch(new RegExp(`FOREIGN KEY \\("${fk}"\\) REFERENCES "\\w+"\\("id"\\) ON DELETE CASCADE`));
    expect(statements).not.toMatch(/"Notification"|NotificationType/);
  });

  it("lets a run be shared with connections by swapping the space CHECK only: the NULL-safe new one first, then the old one dropped", () => {
    const sql = read("prisma/migrations/20261222120000_game_ghost_connection_space/migration.sql");
    const statements = sql
      .split("\n")
      .filter((l) => l.trim() && !l.trim().startsWith("--"))
      .join("\n");
    // Exactly two statements, both on GameGhost: ADD the new CHECK, then DROP the old one.
    const parts = statements.split(";").map((p) => p.trim()).filter(Boolean);
    expect(parts).toHaveLength(2);
    expect(parts[0]).toMatch(/^ALTER TABLE "GameGhost" ADD CONSTRAINT "GameGhost_space_check" CHECK \(/);
    expect(parts[1]).toBe(`ALTER TABLE "GameGhost" DROP CONSTRAINT "GameGhost_one_space_check"`);
    expect(statements.match(/\bDROP\b/gi)).toHaveLength(1);
    expect(statements).not.toMatch(/DROP\s+INDEX|CREATE|ALTER TYPE|ADD COLUMN|ALTER COLUMN|VALIDATE|NOT VALID/i);
    // NULL-safe: the whole expression is COALESCE(..., FALSE), so a NULL can never pass the CHECK.
    expect(parts[0]).toMatch(/CHECK \(\s*COALESCE\(\s*\("spaceKind" = 'CIRCLE'[\s\S]*,\s*FALSE\s*\)\s*\)$/);
    // The CIRCLE and COLLAB branches are the old check word for word; CONNECTION has neither id and spaceKey 'connections'.
    const old = read("prisma/migrations/20261216120000_game_ghosts/migration.sql");
    for (const branch of [
      `("spaceKind" = 'CIRCLE' AND "circleId" IS NOT NULL AND "collabId" IS NULL AND "spaceKey" = 'circle:' || "circleId")`,
      `("spaceKind" = 'COLLAB' AND "collabId" IS NOT NULL AND "circleId" IS NULL AND "spaceKey" = 'collab:' || "collabId")`,
    ]) {
      expect(old).toContain(branch);
      expect(parts[0]).toContain(branch);
    }
    expect(parts[0]).toContain(`("spaceKind" = 'CONNECTION' AND "circleId" IS NULL AND "collabId" IS NULL AND "spaceKey" = 'connections')`);
    expect(parts[0].match(/"spaceKind" = '(\w+)'/g)).toEqual([`"spaceKind" = 'CIRCLE'`, `"spaceKind" = 'COLLAB'`, `"spaceKind" = 'CONNECTION'`]);
    // The enum value comes from an earlier migration; this one is the latest GameGhost change and the code's key matches.
    const dirs = readdirSync(path.join(ROOT, "prisma/migrations")).filter((d) => /^\d{14}_/.test(d)).sort();
    expect(dirs.indexOf("20261221120000_game_match_connection_space")).toBeLessThan(dirs.indexOf("20261222120000_game_ghost_connection_space"));
    expect(read("src/lib/games/ghosts-data.ts")).toContain(`const CONNECTIONS_SPACE_KEY = "connections";`);
  });

  it("bounds a stored run by the same caps as the decoder", async () => {
    const { RACING_MAX_TICKS } = await import("@/lib/games/racing/sim");
    const { RACING_MAX_STREAM_CHARS } = await import("@/lib/games/racing/inputs");
    const sql = read("prisma/migrations/20261216120000_game_ghosts/migration.sql");
    expect(sql).toContain(`"finishTicks" <= ${RACING_MAX_TICKS}`);
    expect(sql).toContain(`BETWEEN 1 AND ${RACING_MAX_STREAM_CHARS}`);
  });
});
