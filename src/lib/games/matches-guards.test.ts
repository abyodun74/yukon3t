import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REALTIME_CHANNELS } from "@/lib/realtime-channels";
import { HIDDEN_PEER_NOTIFICATION_TYPES } from "@/lib/hidden-chats-rules";

// Source-level guards for Games hub Phase 3 (Four in a Row, solo and shared matches) and Phase 4 (Chess on the same
// shared matches: a `game` key per match, MATCH_RULES per game, one more enum value, nothing else in the schema):
// - every match action re-derives a verified member first, validates with Zod and applies a gameMatch* limiter;
// - the server half is imported only from server code, uses exact selects and never reads a User row whole;
// - matches never touch solo progress (GameProgress) and no score / rating / record column exists;
// - the two migrations are additive (enum values alone first; a table, a column, indexes, cascading foreign keys and the
//   one-space CHECK second; the Game notifications column third; no DROP, so no HNSW index is touched);
// - notifications: both types are behind the hidden-peer filter and pushed through the shared helpers; blocks end
//   matches; the board keeps its accessibility contract.

const ROOT = process.cwd();
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "generated" || name === "node_modules") continue;
      walk(full, out);
    } else if (/\.(ts|tsx|mts)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(full);
    }
  }
  return out;
}
const files = walk(path.join(ROOT, "src")).map((f) => ({ path: path.relative(ROOT, f).replace(/\\/g, "/"), src: readFileSync(f, "utf8") }));
const importsOf = (src: string, target: RegExp) =>
  [...src.matchAll(/^import\s+(?!type\b)[^;]*?from\s*["']([^"']+)["']/gm)].some((m) => target.test(m[1]));

describe("match actions", () => {
  const source = read("src/app/actions/game-matches.ts");
  const names = [...source.matchAll(/export async function (\w+)\(/g)].map((m) => m[1]);

  it("are the expected ones", () => {
    expect(names.sort()).toEqual([
      "cancelMatchInvite",
      "getGameMatch",
      "getGameMatches",
      "getMatchSpaces",
      "inviteToMatch",
      "playMatchMove",
      "resignMatch",
      "respondToMatchInvite",
      "searchMatchOpponents",
    ]);
    expect(source).toMatch(/^"use server";/);
  });

  it("each re-derive a verified member first, validate any input with Zod, and apply a gameMatch limiter", () => {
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

  it("write every move guarded on the move count the board showed, and check the pair can still play first", () => {
    const fn = source.slice(source.indexOf("export async function playMatchMove("));
    const body = fn.slice(0, fn.indexOf("\n}\n"));
    expect(body).toMatch(
      /decideMove\(match, user\.id, parsed\.data\.move \?\? parsed\.data\.column!, parsed\.data\.expectedMoveCount, matchContext\(match\)\)/,
    );
    expect(body).toMatch(/where: \{ id: match\.id, status: "ACTIVE", moveCount: parsed\.data\.expectedMoveCount \}/);
    expect(body).toMatch(/if \(updated\.count === 0\) return \{ error: "stale" \};/);
    expect(body.indexOf("pairPlayable")).toBeLessThan(body.indexOf("updateMany"));
    expect(body.indexOf("updateMany")).toBeLessThan(body.indexOf("notifyMatchTurn"));
  });

  it("check the pair can play before an invite notifies anyone", () => {
    const fn = source.slice(source.indexOf("export async function inviteToMatch("));
    const body = fn.slice(0, fn.indexOf("\n}\n"));
    expect(body.indexOf("pairPlayable")).toBeLessThan(body.indexOf("notifyMatchInvite"));
    expect(body.indexOf('checkRateLimit("gameMatchInvitePair"')).toBeLessThan(body.indexOf("gameMatch.create"));
  });
});

describe("the server half", () => {
  it("is imported only from server code", () => {
    const importers = files.filter(({ src }) => importsOf(src, /^@\/lib\/games\/matches-data$/)).map((f) => f.path);
    // The games page reads one thing through it (matchGameKeyFor: which game a match link opens on, only for a player).
    // Ghost Racing's server half (Phase 8) reuses its membership, pair and space rules (ghosts-data.ts, server-only too).
    // Word Tiles group games (3-4 players) reuse its membership, notification and signal helpers (group-matches-data.ts
    // and its actions, both server-only).
    expect(importers.sort()).toEqual([
      "src/app/actions/blocks.ts",
      "src/app/actions/game-ghosts.ts",
      "src/app/actions/game-group-matches.ts",
      "src/app/actions/game-matches.ts",
      "src/app/games/page.tsx",
      "src/lib/games/ghosts-data.ts",
      "src/lib/games/group-matches-data.ts",
    ]);
    for (const f of files.filter(({ src }) => /^\s*["']use client["']/m.test(src))) {
      expect(importsOf(f.src, /^@\/lib\/games\/(matches-data|match-export)$/), f.path).toBe(false);
    }
  });

  it("uses exact selects, never a whole User row, and never touches solo progress", () => {
    expect(read("src/app/games/page.tsx")).not.toMatch(/^\s*["']use client["']/m);
    for (const file of ["src/lib/games/matches-data.ts", "src/app/actions/game-matches.ts", "src/lib/games/match-export.ts"]) {
      const src = read(file);
      expect(src, file).not.toMatch(/include:\s*\{/);
      expect(src, file).not.toMatch(/gameProgress|recordPuzzleCleared/);
      for (const m of src.matchAll(/prisma\.user\.findUnique\(\{[^)]*\}\)/g)) expect(m[0], file).toMatch(/select:/);
    }
    expect(read("src/lib/games/matches-data.ts")).toMatch(/const PERSON_SELECT = \{ id: true, name: true, username: true \} as const;/);
  });

  it("ends a pair's open matches when one blocks the other", () => {
    const blocks = read("src/app/actions/blocks.ts");
    expect(blocks).toMatch(/\.\.\.endGameMatchesBetween\(user\.id, targetId\),/);
  });
});

describe("storage", () => {
  const schema = read("prisma/schema.prisma");
  const block = schema.slice(schema.indexOf("model GameMatch {"), schema.indexOf("\n}", schema.indexOf("model GameMatch {")));

  it("keeps one game's state and result, nothing ranked or totalled", () => {
    const fields = block
      .split(/\r?\n/)
      .slice(1)
      .map((line) => line.replace(/\/\/.*$/, "").trim())
      .filter((line) => line && !line.startsWith("@@"))
      .map((line) => line.split(/\s+/)[0]);
    expect(fields).toEqual([
      "id", "gameKey", "spaceKind", "circleId", "collabId", "inviterId", "inviteeId", "status", "moves", "moveCount",
      "openPairKey", "winnerId", "endReason", "inviteExpiresAt", "lastMoveAt", "inviterSeenAt", "inviteeSeenAt",
      "respondedAt", "finishedAt", "createdAt", "updatedAt", "secretSeed", "isGroup", "groupSeats", "inviter", "invitee", "circle",
      "collab", "notifications", "players",
    ]);
    expect(block).not.toMatch(/score|rating|elo|streak|wins|losses|points|rank/i);
    expect(block.match(/onDelete: Cascade/g)).toHaveLength(4);
    expect(block).toMatch(/openPairKey\s+String\?\s+@unique/);
  });

  it("migrates additively: enum values alone, then the table, column, indexes, foreign keys and CHECK", () => {
    const strip = (sql: string) => sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    const enums = strip(read("prisma/migrations/20261212120000_game_match_notification_types/migration.sql")).trim();
    expect(enums.split("\n")).toEqual([
      `ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'GAME_MATCH_INVITE';`,
      `ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'GAME_MATCH_TURN';`,
    ]);
    const table = strip(read("prisma/migrations/20261212120100_game_matches/migration.sql"));
    expect(table).not.toMatch(/\bDROP\b/i);
    expect(table).not.toMatch(/ALTER TYPE/);
    expect(table).toMatch(/CREATE TABLE "GameMatch"/);
    expect(table).toMatch(/ALTER TABLE "Notification" ADD COLUMN\s+"gameMatchId" TEXT;/);
    for (const m of table.matchAll(/ALTER TABLE "(\w+)"/g)) expect(["GameMatch", "Notification"]).toContain(m[1]);
    expect(table).toMatch(/CREATE UNIQUE INDEX "GameMatch_openPairKey_key"/);
    expect(table.match(/ON DELETE CASCADE ON UPDATE CASCADE;/g)).toHaveLength(5);
    expect(table).toMatch(/CONSTRAINT "GameMatch_one_space_check" CHECK/);
  });

  it("adds Chess with one enum value alone, nothing else (Phase 4)", () => {
    const strip = (sql: string) => sql.split("\n").filter((l) => l.trim() && !l.trim().startsWith("--")).join("\n");
    expect(strip(read("prisma/migrations/20261213120000_game_match_checkmate/migration.sql"))).toBe(
      `ALTER TYPE "GameMatchEnd" ADD VALUE IF NOT EXISTS 'CHECKMATE';`,
    );
    const ends = schema.slice(schema.indexOf("enum GameMatchEnd {"), schema.indexOf("}", schema.indexOf("enum GameMatchEnd {")));
    expect(ends).toMatch(/CHECKMATE/);
  });
});

describe("Word Tiles (Phase 6): hidden information stays on the server", () => {
  it("adds one enum value alone, then one nullable column alone, both additive", () => {
    const strip = (sql: string) => sql.split("\n").filter((l) => l.trim() && !l.trim().startsWith("--")).join("\n");
    expect(strip(read("prisma/migrations/20261215120000_game_match_final_tally/migration.sql"))).toBe(
      `ALTER TYPE "GameMatchEnd" ADD VALUE IF NOT EXISTS 'FINAL_TALLY';`,
    );
    expect(strip(read("prisma/migrations/20261215120100_game_match_word_tiles_secret/migration.sql"))).toBe(
      `ALTER TABLE "GameMatch" ADD COLUMN     "secretSeed" TEXT;`,
    );
    const schema = read("prisma/schema.prisma");
    expect(schema).toMatch(/\n\s+secretSeed\s+String\?\n/);
  });

  it("never puts the secret, the stored exchange tiles or the other rack in what a browser gets", () => {
    const matches = read("src/lib/games/matches.ts");
    const build = matches.slice(matches.indexOf("export function buildMatchView("), matches.indexOf("/** The player a move at"));
    expect(build).not.toMatch(/secretSeed/);
    expect(build).toMatch(/moves: wordTiles \? wordTiles\.publicMoves : match\.moves/);
    const view = read("src/lib/games/word-tiles/match.ts");
    const fn = view.slice(view.indexOf("export function wordTilesMatchView("));
    expect(fn).toMatch(/rack: state\.racks\[wtPlayer\]/);
    // The other rack appears only as its length while playing, and only inside `final` once the game is over.
    expect(fn.slice(0, fn.indexOf("final:"))).not.toMatch(/racks\[them\](?!\.length)/);
    expect(fn).not.toMatch(/bag:|state\.bag(?!\.length)/);
    // The data export never selects the secret and shows Word Tiles turns as both players saw them.
    const exp = read("src/lib/games/match-export.ts");
    expect(exp).not.toMatch(/secretSeed: true/);
    expect(exp).toMatch(/row\.gameKey === "wordTiles" \? publicMoveList\(row\.moves\) : row\.moves/);
    // The secret is made with crypto randomness at invite time, for Word Tiles only.
    const actions = read("src/app/actions/game-matches.ts");
    expect(actions).toMatch(/\.\.\.\(game === "wordTiles" \? \{ secretSeed: newWordTilesMatchSecret\(\) \} : \{\}\)/);
    expect(read("src/lib/games/word-tiles/match-random.ts")).toMatch(/randomBytes\(32\)/);
  });
});

describe("notifications", () => {
  it("are behind the hidden-chat peer filter and opened at the match", () => {
    expect(HIDDEN_PEER_NOTIFICATION_TYPES).toEqual(expect.arrayContaining(["GAME_MATCH_INVITE", "GAME_MATCH_TURN"]));
    const href = read("src/lib/notification-href.ts");
    expect(href).toMatch(/return `\/games\?match=\$\{matchId\}`;/);
    expect(REALTIME_CHANNELS.gameMatches("u1")).toBe("game-matches:u1");
  });

  it("go through the shared push helper, never a raw send to a named person", () => {
    const data = read("src/lib/games/matches-data.ts");
    expect(data).toMatch(/pushActivityNotification\(inviteeId, "GAME_MATCH_INVITE"/);
    expect(data).toMatch(/pushActivityNotification\(recipientId, "GAME_MATCH_TURN"/);
    // The only direct sends are the neutral hidden-chat push.
    expect(data.match(/sendPushToUser\(/g)).toHaveLength(1);
    expect(data).toMatch(/sendPushToUser\(recipientId, hiddenPush\)/);
  });

  it("honour the recipient's own Game notifications switch: a column on by default, added additively, checked first", () => {
    const schema = read("prisma/schema.prisma");
    expect(schema).toMatch(/\n\s+gameNotifications\s+Boolean\s+@default\(true\)\n/);
    const strip = (sql: string) =>
      sql
        .split("\n")
        .filter((l) => l.trim() && !l.trim().startsWith("--"))
        .join("\n");
    expect(strip(read("prisma/migrations/20261212120200_game_notifications_setting/migration.sql"))).toBe(
      `ALTER TABLE "User" ADD COLUMN     "gameNotifications" BOOLEAN NOT NULL DEFAULT true;`,
    );
    const data = read("src/lib/games/matches-data.ts");
    // Both senders bail out on the switch before writing a row or sending anything (the hidden-chat push included).
    expect(data).toMatch(/notifyMatchInvite[\s\S]*?try \{\n\s+if \(!\(await wantsGameNotifications\(inviteeId\)\)\) return;/);
    expect(data).toMatch(/notifyMatchTurn[\s\S]*?try \{\n\s+if \(!\(await wantsGameNotifications\(recipientId\)\)\) return;/);
    const settings = read("src/app/settings/page.tsx");
    expect(settings).toMatch(/name="gameNotifications"\s+defaultChecked=\{user\.gameNotifications\}/);
    expect(read("src/app/actions/profile.ts")).toMatch(/gameNotifications: formData\.get\("gameNotifications"\) === "on"/);
  });
});

describe("the Four in a Row board's contract", () => {
  const board = read("src/components/games/four-board.tsx");
  const solo = read("src/components/games/four-solo.tsx");
  const together = read("src/components/games/four-matches.tsx");

  it("is an ltr grid with a toolbar of column buttons, one roving tab stop and 44px targets", () => {
    expect(board).toMatch(/role="grid"/);
    expect(board).toMatch(/role="row"/);
    expect(board).toMatch(/role="gridcell"/);
    expect(board).toMatch(/role="toolbar"/);
    expect(board).toMatch(/dir="ltr"/);
    expect(board).toMatch(/data-no-tab-swipe=""/);
    expect(board).toMatch(/tabIndex=\{column === focusColumn \? 0 : -1\}/);
    expect(board).toMatch(/e\.key === "ArrowLeft"/);
    expect(board).toMatch(/e\.key === "Home"/);
    expect(board).toMatch(/className="four-column-key [^"]*min-h-11/);
    expect(board).toMatch(/aria-label=\{cellLabel\(row, column\)\}/);
  });

  it("announces drops and results in a polite live region, in both modes", () => {
    for (const src of [solo, together]) expect(src).toMatch(/role="status" aria-live="polite"/);
    expect(solo).toMatch(/announce\(/);
    expect(together).toMatch(/t\.announce\.them/);
  });

  it("is reached from the hub and uses the realtime signal rather than polling", () => {
    expect(read("src/components/games/games-hub.tsx")).toMatch(/fourInARow: \(\{ viewerId, fourInARow, openMatchId, openMatchGame \}\) =>/);
    expect(together).toMatch(/useRealtimeEvent\(REALTIME_CHANNELS\.gameMatches\(viewerId\), "changed", refresh\)/);
    expect(together).not.toMatch(/setInterval|usePolling/);
  });
});

describe("the Chess match screen's contract", () => {
  const together = read("src/components/games/chess-matches.tsx");

  it("lists only chess matches, invites to chess, moves by UCI, and refreshes on the realtime signal", () => {
    expect(together).toMatch(/getGameMatches\(\{ game: "chess" \}\)/);
    expect(together).toMatch(/<InvitePanel\s+game="chess"/);
    expect(together).toMatch(/playMatchMove\(\{ matchId: match\.id, move: uci, expectedMoveCount: before\.moveCount \}\)/);
    expect(together).toMatch(/useRealtimeEvent\(REALTIME_CHANNELS\.gameMatches\(viewerId\), "changed", refresh\)/);
    expect(together).not.toMatch(/setInterval|usePolling/);
    expect(read("src/components/games/four-matches.tsx")).toMatch(/getGameMatches\(\{ game: "fourInARow" \}\)/);
  });
});

describe("the Tic-Tac-Toe match screen's contract (Phase 9)", () => {
  const together = read("src/components/games/tic-tac-toe-matches.tsx");

  it("lists only Tic-Tac-Toe matches, invites to it, moves by square letter, and refreshes on the realtime signal", () => {
    expect(together).toMatch(/getGameMatches\(\{ game: "ticTacToe" \}\)/);
    expect(together).toMatch(/<InvitePanel\s+game="ticTacToe"/);
    expect(together).toMatch(/playMatchMove\(\{ matchId: match\.id, move: letter, expectedMoveCount: before\.moveCount \}\)/);
    expect(together).toMatch(/useRealtimeEvent\(REALTIME_CHANNELS\.gameMatches\(viewerId\), "changed", refresh\)/);
    expect(together).not.toMatch(/setInterval|usePolling/);
    expect(together).toMatch(/variant=\{TTT_MATCH_VARIANT\}/);
  });

  it("is reached from the hub, and the invited person (X) moves first", () => {
    expect(read("src/components/games/games-hub.tsx")).toMatch(/ticTacToe: \(\{ viewerId, ticTacToe, openMatchId, openMatchGame \}\) =>/);
    expect(together).toMatch(/view\.you === 1 \? tc\.youX : format\(tc\.youO, \{ name \}\)/);
  });
});
