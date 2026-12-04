import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Source-level guards for Word Tiles group games (3-4 players): the actions follow the match actions' shape (verified
// member first, Zod, a gameMatch* limiter), the server half is server-only and never reads a User row whole, the
// two-player paths skip group games, the migration is additive (no DROP, no ALTER TYPE, a new table and two columns),
// views never carry the secret or another rack, blocks end group games, account deletion hands a hosted game over, and
// the screen keeps its accessibility contract (live region, players list, confirmation, realtime signal, no polling).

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
const importsOf = (src: string, target: RegExp) =>
  [...src.matchAll(/^import\s+(?!type\b)[^;]*?from\s*["']([^"']+)["']/gm)].some((m) => target.test(m[1]));

describe("group game actions", () => {
  const source = read("src/app/actions/game-group-matches.ts");
  const names = [...source.matchAll(/export async function (\w+)\(/g)].map((m) => m[1]);

  it("are the expected ones, each re-deriving a verified member first, validating with Zod, then a gameMatch limiter", () => {
    expect(names.sort()).toEqual([
      "cancelWordTilesGroup",
      "createWordTilesGroup",
      "getWordTilesGroup",
      "getWordTilesGroups",
      "leaveWordTilesGroup",
      "playWordTilesGroupTurn",
      "respondToWordTilesGroup",
      "startWordTilesGroup",
    ]);
    expect(source).toMatch(/^"use server";/);
    for (const name of names) {
      const body = source.slice(source.indexOf(`export async function ${name}(`));
      const fn = body.slice(0, body.indexOf("\n}\n"));
      expect(fn, name).toMatch(/\): Promise<[\s\S]*?>\s*\{\n\s*const user = await requireVerifiedUser\(\);\n/);
      expect(fn, name).toMatch(/checkRateLimit\("gameMatch(Invite|Move|Manage|Read)", user\.id\)/);
      if (/\(input:/.test(fn)) {
        expect(fn, name).toMatch(/Schema\.safeParse\(input\)/);
        expect(fn.indexOf("safeParse"), name).toBeLessThan(fn.indexOf("checkRateLimit"));
      }
    }
  });

  it("checks the whole group before an invite notifies anyone, and every turn before it is written", () => {
    const create = source.slice(source.indexOf("export async function createWordTilesGroup("));
    expect(create.indexOf("groupProblems")).toBeLessThan(create.indexOf("notifyMatchInvite"));
    expect(create.indexOf('checkRateLimit("gameMatchInvitePair"')).toBeLessThan(create.indexOf("gameMatch.create"));
    expect(create).toMatch(/secretSeed: newWordTilesMatchSecret\(\)/);
    const turn = source.slice(source.indexOf("export async function playWordTilesGroupTurn("));
    expect(turn.indexOf("recheckGroup")).toBeLessThan(turn.indexOf("appendGroupTokens"));
    expect(turn).toMatch(/state\.toMove !== me\.seat\) return \{ error: "not_your_turn" \}/);
    // A leave token never comes from a browser.
    expect(read("src/lib/validations.ts")).toMatch(/wordTilesGroupMoveSchema = z\.object\(\{[\s\S]*?\.regex\(WT_MOVE_TOKEN\)/);
  });
});

describe("the group server half", () => {
  it("is imported only from server code", () => {
    const importers = files.filter(({ src }) => importsOf(src, /^@\/lib\/games\/group-matches-data$/)).map((f) => f.path);
    expect(importers.sort()).toEqual([
      "src/app/actions/blocks.ts",
      "src/app/actions/game-group-matches.ts",
      "src/app/actions/password-auth.ts",
      "src/app/actions/profile.ts",
    ]);
    for (const f of files.filter(({ src }) => /^\s*["']use client["']/m.test(src))) {
      expect(importsOf(f.src, /^@\/lib\/games\/group-matches-data$/), f.path).toBe(false);
    }
  });

  it("uses exact selects (a person is an id, a name and a username) and guards writes", () => {
    const src = read("src/lib/games/group-matches-data.ts");
    expect(src).not.toMatch(/include:\s*\{/);
    expect(src).toMatch(/const PERSON_SELECT = \{ id: true, name: true, username: true \} as const;/);
    for (const m of src.matchAll(/prisma\.user\.findUnique\(\{[\s\S]*?\}\)/g)) expect(m[0]).toMatch(/select:/);
    expect(src).toMatch(/where: \{ id: row\.id, status: "ACTIVE", moveCount: row\.moveCount \}/);
    expect(src).toMatch(/where: \{ id: matchId, status: "INVITED", isGroup: true \}, data: \{ updatedAt: now \}/);
  });

  it("never puts the secret or another rack in a view, and never selects the secret for the export", () => {
    const data = read("src/lib/games/group-matches-data.ts");
    const view = data.slice(data.indexOf("export function groupViewOf("), data.indexOf("export async function groupAccess("));
    expect(view).not.toMatch(/secretSeed/);
    expect(view).toMatch(/groupGameView\(state!, row\.moves, me\.seat\)/);
    const pure = read("src/lib/games/word-tiles/group-match.ts");
    const fn = pure.slice(pure.indexOf("export function groupGameView("), pure.indexOf("export type GroupPersonView"));
    expect(fn).toMatch(/rack: seat === null \? "" : state\.racks\[seat\]/);
    expect(fn.slice(0, fn.indexOf("final:"))).not.toMatch(/racks\.slice|racks\.join|racks:/);
    expect(fn).not.toMatch(/bag:|state\.bag(?!\.length)/);
    const exp = read("src/lib/games/match-export.ts");
    const group = exp.slice(exp.indexOf("export async function loadGroupMatchExport("));
    expect(group).not.toMatch(/secretSeed/);
    expect(group).toMatch(/moves: publicGroupMoveList\(row\.moves\)/);
  });

  it("keeps the two-player paths off group games", () => {
    const data = read("src/lib/games/matches-data.ts");
    expect(data).toMatch(/return row && row\.isGroup !== true \? row : null;/);
    expect(data.match(/isGroup: false/g)!.length).toBeGreaterThanOrEqual(4);
    expect(read("src/lib/games/match-export.ts")).toMatch(/isGroup: false,\n\s+OR:/);
  });

  it("ends group games on a block, and hands a hosted game over before an account is deleted", () => {
    expect(read("src/app/actions/blocks.ts")).toMatch(/\.\.\.endGroupMatchesBetween\(user\.id, targetId\),/);
    for (const file of ["src/app/actions/profile.ts", "src/app/actions/password-auth.ts"]) {
      const src = read(file);
      const at = src.indexOf("await handOverGroupGamesBeforeAccountDeletion(user.id);");
      expect(at, file).toBeGreaterThan(0);
      expect(at, file).toBeLessThan(src.indexOf("await prisma.user.delete({ where: { id: user.id } });", at));
    }
  });
});

describe("storage", () => {
  it("adds the two game-started notification types alone, additively (IF NOT EXISTS)", () => {
    const strip = (sql: string) => sql.split("\n").filter((l) => l.trim() && !l.trim().startsWith("--")).join("\n");
    expect(strip(read("prisma/migrations/20261217110000_game_match_started_types/migration.sql"))).toBe(
      [
        `ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'GAME_MATCH_STARTED';`,
        `ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'GAME_MATCH_STARTED_YOU_FIRST';`,
      ].join("\n"),
    );
    // Sent through the shared helper (Game notifications switch first, hidden-peer neutral push), never a raw send.
    const data = read("src/lib/games/matches-data.ts");
    expect(data).toMatch(/notifyMatchStarted[\s\S]*?try \{\n\s+if \(!\(await wantsGameNotifications\(recipientId\)\)\) return;/);
    expect(data).toMatch(/pushActivityNotification\(recipientId, type, actor\.name, gameMatchHref\(matchId\)\)/);
  });

  it("adds one table and two columns additively: no DROP, no ALTER TYPE, cascading keys, CHECKs", () => {
    const strip = (sql: string) => sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    const sql = strip(read("prisma/migrations/20261217120000_word_tiles_group_games/migration.sql"));
    expect(sql).not.toMatch(/\bDROP\b/i);
    expect(sql).not.toMatch(/ALTER TYPE/);
    expect(sql).toMatch(/CREATE TYPE "GameMatchPlayerStatus" AS ENUM \('INVITED', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'OUT'\);/);
    expect(sql).toMatch(/ADD COLUMN\s+"groupSeats" INTEGER,/);
    expect(sql).toMatch(/ADD COLUMN\s+"isGroup" BOOLEAN NOT NULL DEFAULT false;/);
    expect(sql).toMatch(/CREATE TABLE "GameMatchPlayer"/);
    expect(sql).toMatch(/CREATE UNIQUE INDEX "GameMatchPlayer_matchId_userId_key"/);
    expect(sql).toMatch(/CREATE UNIQUE INDEX "GameMatchPlayer_matchId_seat_key"/);
    expect(sql.match(/ON DELETE CASCADE ON UPDATE CASCADE;/g)).toHaveLength(2);
    for (const m of sql.matchAll(/ALTER TABLE "(\w+)"/g)) expect(["GameMatch", "GameMatchPlayer"]).toContain(m[1]);
    const schema = read("prisma/schema.prisma");
    const block = schema.slice(schema.indexOf("model GameMatchPlayer {"), schema.indexOf("\n}", schema.indexOf("model GameMatchPlayer {")));
    expect(block).not.toMatch(/score|rating|elo|streak|wins|losses|points|rank|rack/i);
  });
});

describe("the group screen's contract", () => {
  const screen = read("src/components/games/word-tiles-group.tsx");
  it("announces turns in a polite live region, lists players with 44px rows, confirms leaving, and uses the realtime signal", () => {
    expect(screen).toMatch(/role="status" aria-live="polite"/);
    expect(screen).toMatch(/listed\.slice\(0, 4\)/);
    expect(screen).toMatch(/className=\{`flex min-h-11 /);
    expect(screen).toMatch(/g\.leaveConfirm/);
    expect(screen).toMatch(/useRealtimeEvent\(REALTIME_CHANNELS\.gameMatches\(viewerId\), "changed", refresh\)/);
    expect(screen).not.toMatch(/setInterval|usePolling/);
    // Whose turn is said in words, not by colour alone.
    expect(screen).toMatch(/g\.playingNow/);
  });
});
