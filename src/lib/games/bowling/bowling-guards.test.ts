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
// - Bowling online (part 1, two people through GameMatch): the match adapter (match.ts) is as pure as the rest; its
//   release wobble comes from the match secret on the server only (matches-data.ts), and solo play passes no source.
// - Bowling online (part 2, the screen): the client files never import the match randomness or the server half, draw
//   no wobble and simulate no throw of their own; they send the aimed token and play back the server's release. The
//   game is ONE board (bowling-match-board.tsx) around the same shared BowlingLane as solo and one-device play: one
//   lane and one set of controls, never a lane, slider or Roll button of the screen's own (also rendered for real in
//   bowling-match-board.test.ts, every state and format).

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
  // match.ts (Bowling online) is core too: its wobble numbers come in from the server (matches-data.ts), never from here.
  // format.ts (Bowling online: Quick game) holds the match formats, pure like the rest.
  const CORE = ["roll.ts", "physics.ts", "rules.ts", "game.ts", "bot.ts", "solo.ts", "match.ts", "format.ts"].map((f) => `src/lib/games/bowling/${f}`);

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

describe("Bowling online (part 1): the server releases every throw", () => {
  it("keeps the match adapter free of secrets and server code: the wobble source is passed in", () => {
    const match = strip(read("src/lib/games/bowling/match.ts"));
    expect(match).not.toMatch(/node:crypto|createHmac|secretSeed|match-random|prisma|@\/app\//);
    expect(match).toMatch(/playThrow\(game!, roll, false, services\.wobble\)/);
    expect(match).toMatch(/playThrow\(before, aimed, false, services\.wobble\)/);
    // The view is built field by field: throws (aimed, released, pins), sheets, turn, standing, over; no seed.
    const view = match.slice(match.indexOf("export function bowlingMatchView("));
    expect(view).not.toMatch(/seed/);
  });

  it("builds the wobble from the match secret on the server only, one label per player and throw", () => {
    const data = read("src/lib/games/matches-data.ts");
    expect(data).toContain('if (match.gameKey === "bowling" && isMatchSecret(match.secretSeed)) {');
    expect(data).toContain("wobble: (player, index) => random(`release:${player}:${index}`),");
    expect(data).toContain("cacheKey: matchSecretCacheKey(match.id, match.secretSeed),");
    // Solo play still passes no wobble source (its seed path, unchanged).
    for (const file of ["src/lib/games/bowling/solo.ts", "src/lib/games/bowling/bot.ts"]) {
      expect(read(file), file).not.toMatch(/playThrow\([^)]*,[^)]*,[^)]*,/);
    }
  });
});

describe("Bowling online (part 2): the screen plays the server's throws and knows no secret", () => {
  const CLIENT = [
    "src/components/games/bowling-matches.tsx",
    "src/components/games/bowling-match-board.tsx",
    "src/components/games/bowling-match-view.ts",
    "src/components/games/bowling-game.tsx",
  ];

  it("never imports the match randomness or the server half, and draws no wobble of its own", () => {
    for (const file of CLIENT) {
      const src = read(file);
      for (const m of staticImports(src)) expect(m, file).not.toMatch(/match-random|matches-data|prisma|node:/);
      const code = strip(src);
      expect(code, file).not.toMatch(/secretSeed|matchRandom|matchSecret|releaseWith|releaseWobble|wobbleRange|createHmac/);
      // Nothing is guessed: no throw is simulated or played here (the lane's playback simulates the server's release).
      expect(code, file).not.toMatch(/playThrow\(|simulateRoll\(|playBowlingMatch|replayBowlingMatch/);
    }
  });

  it("sends the aimed throw as one token guarded by the move count, and plays back only what the server answered", () => {
    const online = read("src/components/games/bowling-matches.tsx");
    expect(online).toContain("playMatchMove({ matchId: view.id, move: formatRoll(aimed), expectedMoveCount: view.moveCount })");
    // One throw in flight at a time (a double tap sends nothing more).
    expect(online).toMatch(/if \(!view \|\| inFlight\.current \|\|/);
    expect(online).toContain("throwsToReplay(shown.current, next.id, next.bowling?.throws ?? [])");
    expect(online).toContain("useRealtimeEvent(REALTIME_CHANNELS.gameMatches(viewerId), \"changed\", refresh);");
    expect(read("src/components/games/bowling-playback.ts")).toContain("simulateRoll(thrown.before, thrown.released, true)");
  });

  it("renders the game as ONE board around the same shared lane and controls as solo and one-device play", () => {
    const online = read("src/components/games/bowling-matches.tsx");
    const board = read("src/components/games/bowling-match-board.tsx");
    const lane = read("src/components/games/bowling-lane.tsx");
    const LANE = "@/components/games/bowling-lane";
    // The screen renders the board once and draws nothing of the lane's itself.
    expect(online.match(/<BowlingMatchBoard\b/g)).toHaveLength(1);
    expect(staticImports(online)).toContain("@/components/games/bowling-match-board");
    for (const m of staticImports(online)) expect(m).not.toMatch(/bowling-(lane|three|flat|renderer|scoresheet|sound)$/);
    // The board, solo and one-device play all render THE lane component, from the same module, exactly once.
    for (const file of ["bowling-match-board.tsx", "bowling-solo.tsx", "bowling-pass.tsx"]) {
      const src = read(`src/components/games/${file}`);
      expect(staticImports(src), file).toContain(LANE);
      expect(src.match(/import \{ BowlingLane\b/g), file).toHaveLength(1);
      expect(src.match(/<BowlingLane\b/g), file).toHaveLength(1);
    }
    // No lane, slider, Roll button, Sound button or canvas outside the lane component.
    for (const [file, src] of [["bowling-matches.tsx", online], ["bowling-match-board.tsx", board]] as const) {
      const code = strip(src);
      expect(code, file).not.toMatch(/type="range"|<canvas|bowling-stage|controls\.|sound\.|setBowlingSoundOff|createThreeRenderer|createFlatRenderer/);
    }
    // ...and inside it, exactly one of each: one stage, one Sound button, one hint, four sliders, one Roll button.
    expect(lane.match(/className="bowling-stage /g)).toHaveLength(1);
    expect(lane.match(/\{t\.sound\.label\}/g)).toHaveLength(1);
    expect(lane.match(/\{t\.controls\.pointerHint\}/g)).toHaveLength(1);
    expect(lane.match(/type="range"/g)).toHaveLength(4);
    expect(lane.match(/\{t\.controls\.roll\}/g)).toHaveLength(1);
  });

  it("opens a bowling match link on Bowling's \"With someone\", and keeps solo and one-device play as they were", () => {
    const hub = read("src/components/games/games-hub.tsx");
    expect(hub).toContain('openMatchId={openMatchGame === "bowling" ? openMatchId : null}');
    const game = read("src/components/games/bowling-game.tsx");
    expect(game).toContain('useState<"solo" | "pass" | "together">(openMatchId ? "together" : "solo")');
    expect(game).toContain("<BowlingSolo viewerId={viewerId} initial={initial} />");
    expect(game).toContain("<BowlingPass />");
    // One-device play still never reaches the server or a match.
    expect(read("src/components/games/bowling-pass.tsx")).not.toMatch(/game-matches|BowlingMatches/);
    expect(read("src/components/games/bowling-solo.tsx")).not.toMatch(/game-matches|BowlingMatches/);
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
    // The one exception (Bowling online: Quick game): the GameMatch level CHECK widened to allow a Bowling match's
    // 'quick' format. No table, column, enum or index; solo Bowling still uses GameProgress.
    expect(migrations.filter((m) => /bowling|blackjack/i.test(m))).toEqual(["20261223120000_game_match_bowling_quick_level"]);
    const sql = strip(read("prisma/migrations/20261223120000_game_match_bowling_quick_level/migration.sql").replace(/^--.*$/gm, ""));
    expect(sql).not.toMatch(/CREATE|DROP TABLE|DROP INDEX|DROP COLUMN|ADD COLUMN|ALTER TYPE|ALTER COLUMN/i);
    expect([...sql.matchAll(/ALTER TABLE "(\w+)"/g)].map((m) => m[1])).toEqual(["GameMatch", "GameMatch"]);
  });
});

describe("Bowling online: Quick game", () => {
  it("plays a quick throw through the same server wobble and physics, at a full rack, and never touches solo play", () => {
    const match = strip(read("src/lib/games/bowling/match.ts"));
    expect(match).toContain("const released = releaseWith(aimed, wobble(player, index));");
    expect(match).toContain("const result = simulateRoll(FULL_RACK, released, false);");
    // Solo play and the one-device game never pass a format or read a match's level.
    for (const file of ["solo.ts", "bot.ts", "game.ts", "rules.ts", "physics.ts"]) {
      expect(read(`src/lib/games/bowling/${file}`), file).not.toMatch(/quick|BowlingMatchFormat|format\.ts/i);
    }
    for (const file of ["src/components/games/bowling-solo.tsx", "src/components/games/bowling-pass.tsx"]) {
      expect(read(file), file).not.toMatch(/quick|bowlingFormat/i);
    }
  });

  it("lets the screen and the invite import only the format constants, never the match adapter's physics", () => {
    for (const file of ["src/components/games/match-parts.tsx", "src/lib/validations.ts"]) {
      const imports = staticImports(read(file));
      expect(imports, file).toContain("@/lib/games/bowling/format");
      expect(imports, file).not.toContain("@/lib/games/bowling/match");
    }
    expect(staticImports(read("src/lib/games/bowling/format.ts"))).toEqual([]);
  });
});
