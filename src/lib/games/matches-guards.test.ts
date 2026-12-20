import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REALTIME_CHANNELS } from "@/lib/realtime-channels";
import { HIDDEN_PEER_NOTIFICATION_TYPES } from "@/lib/hidden-chats-rules";
import { gameMatchInviteSchema, gameMatchMoveSchema, gameMatchOpponentsSchema, ghostListSchema, ghostShareSchema, wordTilesGroupCreateSchema } from "@/lib/validations";
import { MATCH_GAMES } from "@/lib/games/matches";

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
      "playAgain",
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

  it("play again (Phase B): a finished game with a result, one standing play-again match, the invite rules, alternating first move", () => {
    const fn = source.slice(source.indexOf("export async function playAgain("));
    const body = fn.slice(0, fn.indexOf("\n}\n"));
    const at = (needle: string) => {
      const i = body.indexOf(needle);
      expect(i, needle).toBeGreaterThan(-1);
      return i;
    };
    // The manage limiter, then the player's match (not_found / blocks / hidden_locked / lapses), then the result check.
    expect(at('checkRateLimit("gameMatchManage", user.id)')).toBeLessThan(at("playerMatch(user.id, parsed.data.matchId, now)"));
    expect(at("playerMatch(")).toBeLessThan(at('if (!playAgainAllowed(previous) || !isMatchGame(previous.gameKey)) return { error: "unavailable" };'));
    // A standing play-again match is answered before anything new is checked or written.
    expect(at("playAgainAllowed(previous)")).toBeLessThan(at("const standing = await findRematch(previous.id, now);"));
    expect(at("findRematch(previous.id, now);")).toBeLessThan(at("pairPlayable(user, otherId, space)"));
    // The same checks and limits as inviteToMatch, in its order, before the row is written.
    expect(at("pairPlayable(user, otherId, space)")).toBeLessThan(at('checkRateLimit("gameMatchInvite", user.id)'));
    expect(at('checkRateLimit("gameMatchInvite", user.id)')).toBeLessThan(at("countOpenInvitesFrom(user.id)) >= MATCH_MAX_OPEN_INVITES"));
    expect(at("MATCH_MAX_OPEN_INVITES")).toBeLessThan(at('checkRateLimit("gameMatchInvitePair", `${user.id}:${otherId}`)'));
    expect(at('checkRateLimit("gameMatchInvitePair"')).toBeLessThan(at("gameMatch.create"));
    expect(at("gameMatch.create")).toBeLessThan(at("notifyMatchInvite(matchId, { id: user.id, name: user.name }, otherId)"));
    expect(at("notifyMatchInvite(")).toBeLessThan(at("signalPlayers([user.id, otherId])"));
    // What the new row copies and sets.
    for (const line of [
      "inviterId: user.id,",
      "inviteeId: otherId,",
      "firstMoverId: playAgainFirstMover(previous),",
      "level: previous.level,",
      "rematchOfId: previous.id,",
      "isGroup: false,",
      "openPairKey,",
      '...(needsMatchSecret(game) ? { secretSeed: newMatchSecret() } : {}),',
    ]) {
      expect(body, line).toContain(line);
    }
    expect(body).not.toMatch(/secretSeed: previous/);
    // The unique-key race answers the winner's row, else already_open with the open match's id.
    expect(body).toMatch(/if \(!isUniqueConstraintError\(err\)\) throw err;\n\s+const raced = await findRematch\(previous\.id, now\);\n\s+if \(raced\) return answerRematch\(user, previous\.id, raced, now\);/);
    expect(body).toMatch(/return \{ error: "already_open", \.\.\.\(open \? \{ matchId: open\.id \} : \{\}\) \};/);
    // Accepting the other player's ask is respondToMatchInvite's accept: the pair re-checked, guarded on INVITED.
    const helper = source.slice(source.indexOf("async function answerRematch("), source.indexOf("export async function playAgain("));
    expect(helper).toMatch(/if \(rematch\.status !== "INVITED" \|\| rematch\.inviteeId !== user\.id\) return \{ error: null, matchId: rematch\.id \};/);
    expect(helper.indexOf("pairPlayable(user, rematch.inviterId, space)")).toBeLessThan(helper.indexOf("updateMany"));
    expect(helper).toContain("await endUnavailableMatch(rematch, now);");
    expect(helper).toMatch(/where: \{ id: rematch\.id, status: "INVITED" \},\n\s+data: \{ status: "ACTIVE", respondedAt: now, inviteeSeenAt: now \},/);
    expect(helper.indexOf("updateMany")).toBeLessThan(helper.indexOf("markMatchNotificationsRead(rematch.id, user.id)"));
    expect(helper).toContain("signalPlayers([rematch.inviterId, rematch.inviteeId])");
    expect(helper).not.toMatch(/checkRateLimit|notifyMatchInvite/);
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

  it("looks a list's play-again matches up in one batched query with an exact select, standing ones only", () => {
    const data = read("src/lib/games/matches-data.ts");
    const batch = data.slice(data.indexOf("export async function rematchesOf("), data.indexOf("export async function viewWithPlayAgain("));
    expect(batch).toMatch(/const ids = matches\.filter\(playAgainAllowed\)\.map\(\(m\) => m\.id\);/);
    expect(batch).toMatch(/if \(ids\.length === 0\) return out;/);
    expect(batch.match(/prisma\.gameMatch\.findMany\(/g)).toHaveLength(1);
    expect(batch).toMatch(/rematchOfId: \{ in: ids \},\n\s+isGroup: false,/);
    expect(batch).toMatch(/OR: \[\{ status: \{ in: \["ACTIVE", "FINISHED"\] \} \}, \{ status: "INVITED", inviteExpiresAt: \{ gt: now \} \}\],/);
    expect(batch).toMatch(/select: \{ id: true, rematchOfId: true, status: true, inviterId: true \},/);
    const list = data.slice(data.indexOf("export async function listMatchesFor("), data.indexOf("export async function listSpacesFor("));
    expect(list.match(/rematchesOf\(/g)).toHaveLength(1);
    expect(list).toMatch(/const \[rematches, series\] = await Promise\.all\(\[rematchesOf\(shown, now\), seriesStatesOf\(shown, now\)\]\);/);
    expect(list).toMatch(
      /for \(const match of shown\) \{\n\s+const root = seriesRootOf\(match\);\n\s+const view = viewOf\(match, userId, rematches\.get\(match\.id\) \?\? null, root === null \? null : \(series\.get\(root\) \?\? null\)\);/,
    );
    // Every single-match view goes through the one-match lookup.
    const actions = read("src/app/actions/game-matches.ts");
    expect(actions).not.toMatch(/\bviewOf\(/);
    expect(actions.match(/viewWithPlayAgain\(/g)).toHaveLength(2);
    // The view says only where the asking stands (never the other match's moves or result).
    const rules = read("src/lib/games/matches.ts");
    expect(rules).toMatch(/export type PlayAgainRow = Pick<MatchRow, "id" \| "status" \| "inviterId">;/);
    expect(rules).toMatch(/playAgain: playAgainView\(match, viewerId, rematch, series\),/);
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
      "respondedAt", "finishedAt", "createdAt", "updatedAt", "secretSeed", "isGroup", "groupSeats", "firstMoverId", "level",
      "rematchOfId", "seriesGame", "seriesId", "inviter", "invitee", "circle", "collab", "notifications", "players",
    ]);
    expect(block).not.toMatch(/score|rating|elo|streak|wins|losses|points|rank/i);
    expect(block.match(/onDelete: Cascade/g)).toHaveLength(4);
    expect(block).toMatch(/openPairKey\s+String\?\s+@unique/);
    // Play again / best of three / level / first mover: nullable, no relation (so no foreign key), and the series is
    // one game number per series, nothing counted.
    for (const field of ["firstMoverId", "level", "rematchOfId", "seriesId"]) expect(block).toMatch(new RegExp(`\\n\\s+${field}\\s+String\\?\\r?\\n`));
    expect(block).toMatch(/\n\s+seriesGame\s+Int\?\r?\n/);
    expect(block).toMatch(/@@index\(\[rematchOfId\]\)/);
    expect(block).toMatch(/@@unique\(\[seriesId, seriesGame\]\)/);
  });

  it("adds the CONNECTION venue as one enum value alone, then the columns, indexes and CHECKs additively", () => {
    const strip = (sql: string) => sql.split("\n").filter((l) => l.trim() && !l.trim().startsWith("--")).join("\n");
    expect(strip(read("prisma/migrations/20261221120000_game_match_connection_space/migration.sql"))).toBe(
      `ALTER TYPE "GameMatchSpace" ADD VALUE IF NOT EXISTS 'CONNECTION';`,
    );
    const spaces = schema.slice(schema.indexOf("enum GameMatchSpace {"), schema.indexOf("}", schema.indexOf("enum GameMatchSpace {")));
    expect(spaces.split(/\s+/).filter(Boolean)).toEqual(["enum", "GameMatchSpace", "{", "CIRCLE", "COLLAB", "CONNECTION"]);

    const sql = strip(read("prisma/migrations/20261221120100_game_match_play_again_series_level/migration.sql"));
    expect(sql).not.toMatch(/ALTER TYPE/);
    expect(sql).not.toMatch(/DROP\s+(INDEX|COLUMN|TABLE|TYPE)/i);
    // The only DROP is the old venue CHECK, and only after its replacement is in place.
    expect(sql.match(/\bDROP\b/gi)).toHaveLength(1);
    const added = sql.indexOf(`ADD CONSTRAINT "GameMatch_venue_check" CHECK`);
    const dropped = sql.indexOf(`ALTER TABLE "GameMatch" DROP CONSTRAINT "GameMatch_one_space_check";`);
    expect(added).toBeGreaterThan(-1);
    expect(dropped).toBeGreaterThan(added);
    for (const m of sql.matchAll(/ALTER TABLE "(\w+)"/g)) expect(m[1]).toBe("GameMatch");
    for (const column of ["firstMoverId", "level", "rematchOfId", "seriesId"]) expect(sql).toMatch(new RegExp(`ADD COLUMN\\s+"${column}" TEXT[,;]`));
    expect(sql).toMatch(/ADD COLUMN\s+"seriesGame" INTEGER,/);
    expect(sql.slice(0, sql.indexOf(";"))).not.toMatch(/NOT NULL|DEFAULT/);
    expect(sql).not.toMatch(/DEFAULT|FOREIGN KEY|REFERENCES/);
    expect(sql).toMatch(/CREATE INDEX "GameMatch_rematchOfId_idx" ON "GameMatch"\("rematchOfId"\);/);
    expect(sql).toMatch(/CREATE UNIQUE INDEX "GameMatch_seriesId_seriesGame_key" ON "GameMatch"\("seriesId", "seriesGame"\);/);
    // The CIRCLE and COLLAB branches are the old check word for word (group games included); CONNECTION is two-player only.
    const oldCheck = read("prisma/migrations/20261212120100_game_matches/migration.sql");
    for (const branch of [
      `("spaceKind" = 'CIRCLE' AND "circleId" IS NOT NULL AND "collabId" IS NULL)`,
      `("spaceKind" = 'COLLAB' AND "collabId" IS NOT NULL AND "circleId" IS NULL)`,
    ]) {
      expect(oldCheck).toContain(branch);
      expect(sql).toContain(branch);
    }
    expect(sql).toContain(`("spaceKind" = 'CONNECTION' AND "circleId" IS NULL AND "collabId" IS NULL AND NOT "isGroup")`);
    expect(sql).toMatch(/"GameMatch_first_mover_check" CHECK \(\s*"firstMoverId" IS NULL OR "firstMoverId" IN \("inviterId", "inviteeId"\)\s*\);/);
    expect(sql).toMatch(/"GameMatch_level_check" CHECK \(\s*"level" IS NULL OR "level" IN \('beginner', 'intermediate', 'expert'\)\s*\);/);
    expect(sql).toContain(`("seriesGame" IS NULL AND "seriesId" IS NULL)`);
    expect(sql).toContain(`(NOT "isGroup" AND "seriesGame" IS NOT NULL AND "seriesGame" = 1 AND "seriesId" IS NULL)`);
    expect(sql).toContain(`(NOT "isGroup" AND "seriesGame" IS NOT NULL AND "seriesGame" BETWEEN 2 AND 5 AND "seriesId" IS NOT NULL)`);
    // Ghost Racing reuses the enum. Its first CHECK took only a Circle or a Collab; a later migration
    // (20261222120000_game_ghost_connection_space, guarded in racing-guards.test.ts) replaces it with one that also takes
    // CONNECTION (no ids, spaceKey 'connections') for runs shared with connections.
    const ghosts = read("prisma/migrations/20261216120000_game_ghosts/migration.sql");
    const ghostCheck = ghosts.slice(ghosts.indexOf(`"GameGhost_one_space_check"`), ghosts.indexOf(");", ghosts.indexOf(`"GameGhost_one_space_check"`)));
    expect(ghostCheck.match(/"spaceKind" = '(\w+)'/g)).toEqual([`"spaceKind" = 'CIRCLE'`, `"spaceKind" = 'COLLAB'`]);
    const ghostVenue = read("prisma/migrations/20261222120000_game_ghost_connection_space/migration.sql");
    expect(ghostVenue).toMatch(/ALTER TABLE "GameGhost" DROP CONSTRAINT "GameGhost_one_space_check";/);
    expect(ghostVenue).toContain(`("spaceKind" = 'CONNECTION' AND "circleId" IS NULL AND "collabId" IS NULL AND "spaceKey" = 'connections')`);
  });

  it("takes CONNECTION (with no id) only in the two-player picker and invite and the ghost list and share, never in group games (Phase C)", () => {
    const id = "ckspace000000000000000001";
    const connection = { kind: "CONNECTION" };
    const withId = { kind: "CONNECTION", id };
    const inviteeIds = ["ckuser0000000000000000001", "ckuser0000000000000000002"];
    // The two-player invite and picker: CONNECTION alone, never with an id or anything else.
    expect(gameMatchInviteSchema.safeParse({ game: "chess", space: connection, inviteeId: id }).success).toBe(true);
    expect(gameMatchOpponentsSchema.safeParse({ space: connection }).success).toBe(true);
    expect(gameMatchOpponentsSchema.safeParse({ space: connection, query: "bo" }).success).toBe(true);
    for (const bad of [withId, { kind: "CONNECTION", circleId: id }, { kind: "connection" }, { kind: "FRIENDS" }]) {
      expect(gameMatchInviteSchema.safeParse({ game: "chess", space: bad, inviteeId: id }).success, JSON.stringify(bad)).toBe(false);
      expect(gameMatchOpponentsSchema.safeParse({ space: bad }).success, JSON.stringify(bad)).toBe(false);
    }
    // Circle and Collab exactly as before (an id is still required).
    for (const kind of ["CIRCLE", "COLLAB"]) {
      expect(gameMatchInviteSchema.safeParse({ game: "chess", space: { kind, id }, inviteeId: id }).success).toBe(true);
      expect(gameMatchInviteSchema.safeParse({ game: "chess", space: { kind }, inviteeId: id }).success).toBe(false);
      expect(gameMatchOpponentsSchema.safeParse({ space: { kind } }).success).toBe(false);
    }
    // Group games (gameMatchSpaceSchema) never take it, in either form.
    for (const space of [connection, withId]) expect(wordTilesGroupCreateSchema.safeParse({ space, inviteeIds }).success).toBe(false);
    expect(wordTilesGroupCreateSchema.safeParse({ space: { kind: "CIRCLE", id }, inviteeIds }).success).toBe(true);
    // Ghost runs shared with connections: listing and sharing take CONNECTION alone (never with an id), Circle and Collab
    // exactly as before.
    const share = { track: "harbour", inputs: "j120", dealId: "b01", ticket: "t".repeat(40) };
    expect(ghostListSchema.safeParse({ space: connection }).success).toBe(true);
    expect(ghostShareSchema.safeParse({ ...share, space: connection }).success).toBe(true);
    for (const bad of [withId, { kind: "CONNECTION", circleId: id }, { kind: "connection" }, { kind: "FRIENDS" }]) {
      expect(ghostListSchema.safeParse({ space: bad }).success, JSON.stringify(bad)).toBe(false);
      expect(ghostShareSchema.safeParse({ ...share, space: bad }).success, JSON.stringify(bad)).toBe(false);
    }
    for (const kind of ["CIRCLE", "COLLAB"]) {
      expect(ghostListSchema.safeParse({ space: { kind, id } }).success).toBe(true);
      expect(ghostShareSchema.safeParse({ ...share, space: { kind, id } }).success).toBe(true);
      expect(ghostListSchema.safeParse({ space: { kind } }).success).toBe(false);
    }
    const validations = read("src/lib/validations.ts");
    expect(validations).toContain(`const gameMatchSpaceSchema = z.object({ kind: z.enum(["CIRCLE", "COLLAB"]), id: z.string().cuid() });`);
    expect(validations).toContain(`const ghostSpaceSchema = z.object({ kind: z.enum(["CIRCLE", "COLLAB"]), id: z.string().cuid() });`);
    expect(validations).toContain(`const ghostVenueSchema = z.union([ghostSpaceSchema, z.strictObject({ kind: z.literal("CONNECTION") })]);`);
    // Only the ghost list and share take the venue (the definition plus those two uses).
    expect(validations.match(/ghostVenueSchema/g)).toHaveLength(3);
    expect(validations).toMatch(/export const ghostListSchema = z\.object\(\{ space: ghostVenueSchema,/);
    expect(validations).toMatch(/export const ghostShareSchema = z\.object\(\{\n\s+space: ghostVenueSchema,/);
    expect(validations).toMatch(/wordTilesGroupCreateSchema = z\.object\(\{\n\s+space: gameMatchSpaceSchema,/);
    expect(validations.match(/gameMatchVenueSchema/g)).toHaveLength(3);
  });

  it("treats CONNECTION as a real venue on every two-player path, keeps it off group games, and ghosts check it per owner (Phase C)", () => {
    const actions = read("src/app/actions/game-matches.ts");
    // Every re-check (accept, move, accepting a play-again, starting one) goes through the venue, never the space only.
    expect(actions).not.toMatch(/spaceOfMatch/);
    expect(actions.match(/const space = venueOfMatch\((match|rematch|previous)\);/g)).toHaveLength(4);
    const data = read("src/lib/games/matches-data.ts");
    const venue = data.slice(data.indexOf("export function venueOfMatch("), data.indexOf("export async function acceptedConnectionBetween("));
    expect(venue).toMatch(/if \(match\.spaceKind === "CONNECTION"\) return match\.circleId === null && match\.collabId === null \? \{ kind: "CONNECTION" \} : null;/);
    expect(venue).toMatch(/return spaceOfMatch\(match\);/);
    // The connection check is an ACCEPTED row either way, exact select.
    const conn = data.slice(data.indexOf("export async function acceptedConnectionBetween("), data.indexOf("/**", data.indexOf("export async function acceptedConnectionBetween(")));
    expect(conn).toMatch(/status: "ACCEPTED",\n\s+OR: \[\n\s+\{ requesterId: userId, targetId: otherId \},\n\s+\{ requesterId: otherId, targetId: userId \},\n\s+\],/);
    expect(conn).toMatch(/select: \{ id: true \},/);
    // pairPlayable keeps every other check for every venue.
    const pair = data.slice(data.indexOf("export async function pairPlayable("), data.indexOf("export async function loadMatch("));
    expect(pair).toMatch(/venue\.kind === "CONNECTION" \? acceptedConnectionBetween\(actor\.id, otherId\) : memberOfSpace\(actor\.id, venue\),/);
    expect(pair).toMatch(/isBlockedEitherWay\(actor\.id, otherId\),/);
    expect(pair).toMatch(/if \(!other \|\| other\.status !== "ACTIVE" \|\| other\.isGuestPreview \|\| !isAccountVerified\(other\)\) return false;/);
    expect(pair).toMatch(/return !isDemoContactRefused\(actor, other\) && !blocked && Boolean\(actorIn\) && Boolean\(otherIn\);/);
    // The connections picker: exact select, the same exclusions and page as the space picker.
    const list = data.slice(data.indexOf("export async function listConnectionOpponentsFor("), data.indexOf("export async function matchGameKeyFor("));
    expect(list).toMatch(/getBlockedEitherWayIds\(viewer\.id\), lockedPeerIds\(viewer\.id\)/);
    expect(list).toMatch(/new Set<string>\(\[viewer\.id, \.\.\.blocked, \.\.\.locked\]\)/);
    for (const needle of ['status: "ACTIVE",', "isGuestPreview: false,", "isAppReviewDemo: viewer.isAppReviewDemo,", "take: MATCH_OPPONENT_PAGE,", "select: PERSON_SELECT,"]) {
      expect(list, needle).toContain(needle);
    }
    expect(list).toContain('{ sentConnections: { some: { targetId: viewer.id, status: "ACCEPTED" } } },');
    expect(list).toContain('{ receivedConnections: { some: { requesterId: viewer.id, status: "ACCEPTED" } } },');
    // Group games keep the Circle-or-Collab-only space.
    expect(read("src/lib/games/group-matches-data.ts")).toMatch(/const space = spaceOfMatch\(row\);/);
    expect(read("src/lib/games/group-matches-data.ts")).not.toMatch(/venueOfMatch|MatchVenue|CONNECTION/);
    expect(read("src/app/actions/game-group-matches.ts")).not.toMatch(/CONNECTION/);
    // Ghost runs shared with connections: the same accepted-connection query shape as the picker, and pairPlayable
    // (accepted connection + every other check) for racing someone else's run.
    const ghostData = read("src/lib/games/ghosts-data.ts");
    expect(ghostData).not.toMatch(/venueOfMatch/);
    expect(ghostData).toContain('{ sentConnections: { some: { targetId: viewer.id, status: "ACCEPTED" } } },');
    expect(ghostData).toContain('{ receivedConnections: { some: { requesterId: viewer.id, status: "ACCEPTED" } } },');
    expect(ghostData).toMatch(/pairPlayable\(viewer, row\.userId, venue\)/);
  });

  it("writes the invitee as the first mover on every new invite (today's order), and reads null as the invitee", () => {
    const actions = read("src/app/actions/game-matches.ts");
    const fn = actions.slice(actions.indexOf("export async function inviteToMatch("));
    expect(fn.slice(0, fn.indexOf("\n}\n"))).toMatch(/\n\s+inviteeId,\n\s+firstMoverId: inviteeId,\n/);
    const rules = read("src/lib/games/matches.ts");
    expect(rules).toMatch(/return match\.firstMoverId === match\.inviterId \? match\.inviterId : match\.inviteeId;/);
    expect(read("src/lib/games/matches-data.ts")).toMatch(/\n\s+inviteeId: true,\n\s+firstMoverId: true,\n/);
    // The export derives the reader's side from the first mover, never from who invited.
    const exp = read("src/lib/games/match-export.ts");
    expect(exp).toMatch(/const youFirst = firstMoverOf\(row\) === userId;/);
    expect(exp).not.toMatch(/youInvited \?\s*"(black|white|O|X|second|first)"|!youInvited/);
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
    // The secret is made with crypto randomness whenever a match is created, for Word Tiles and Bowling only (Bowling
    // online: its release wobble), a new one each time (the invite, Play again and Next game).
    const actions = read("src/app/actions/game-matches.ts");
    expect(actions.match(/\.\.\.\(needsMatchSecret\(game\) \? \{ secretSeed: newMatchSecret\(\) \} : \{\}\)/g)).toHaveLength(3);
    expect(actions.match(/prisma\.gameMatch\.create\(/g)).toHaveLength(3);
    expect(actions).not.toMatch(/game === "wordTiles"/);
    expect(read("src/lib/games/matches.ts")).toContain('return game === "wordTiles" || game === "bowling";');
    expect(read("src/lib/games/match-random.ts")).toMatch(/randomBytes\(32\)/);
    expect(read("src/lib/games/word-tiles/match-random.ts")).toMatch(/return newMatchSecret\(\);/);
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
    // A turn notice's push goes through the shared helper too, with the notice's own line (under its own title when it
    // names nobody).
    expect(data).toMatch(/pushActivityNotificationWithBody\(recipientId, "GAME_MATCH_TURN", actor\.name, \(locale\) => noticePushLine\(notice, "GAME_MATCH_TURN", locale\), url\)/);
    expect(data).toMatch(
      /pushTitledActivityNotification\(recipientId, "GAME_MATCH_TURN", \(locale\) => noticePushTitle\(notice, locale\)!, \(locale\) => noticePushLine\(notice, "GAME_MATCH_TURN", locale\), url\)/,
    );
    // The only direct sends are the neutral hidden-chat push.
    expect(data.match(/sendPushToUser\(/g)).toHaveLength(1);
    expect(data).toMatch(/sendPushToUser\(recipientId, hiddenPush\)/);
  });

  it("word every turn as a notice on the same GAME_MATCH_TURN row (messageData): the game's move or finish, or a variant", () => {
    const data = read("src/lib/games/matches-data.ts");
    const turn = data.slice(data.indexOf("export async function notifyMatchTurn("), data.indexOf("export async function notifyMatchStarted("));
    expect(turn).toContain("  notice?: Notice,\n) {");
    expect(turn).toContain("const messageData = notice ? encodeNotice(notice) : null;");
    // Both the bump and the create write it, so a later move replaces an earlier variant.
    expect(turn).toContain("data: { createdAt: now, actorId: actor.id, messageData }");
    expect(turn).toContain('data: { recipientId, actorId: actor.id, type: "GAME_MATCH_TURN", gameMatchId: matchId, messageData },');
    // No English prose: a build that doesn't know the kind shows the type's usual sentence.
    expect(turn).not.toMatch(/\bmessage:/);
    // The switch first, then the hidden-chat peer's neutral push, before any row is touched.
    expect(turn.indexOf("wantsGameNotifications(recipientId)")).toBeLessThan(turn.indexOf("getHiddenPeerIds(recipientId)"));
    expect(turn.indexOf("getHiddenPeerIds(recipientId)")).toBeLessThan(turn.indexOf("prisma.notification.findFirst("));

    const actions = read("src/app/actions/game-matches.ts");
    const inviterFirst = actions.slice(actions.indexOf("async function notifyInviterFirst("), actions.indexOf("async function freshView("));
    expect(inviterFirst).toMatch(/notifyMatchTurn\([^;]*kind: "game_accepted_you_first"/);
    const next = actions.slice(actions.indexOf("async function startNextSeriesGame("), actions.indexOf("export async function playAgain("));
    expect(next).toMatch(/if \(firstMoverId === otherId\) \{\n[^}]*await notifyMatchTurn\([^;]*\{ kind: "game_next_you_first" \}\);/);
    // The other two-player callers are a move (worded for its game and, on the last move, how it ended: matchMoveNotice)
    // and a resignation (matchResignedNotice, sent only after the guarded ACTIVE -> FINISHED write won).
    const calls = [...actions.matchAll(/await notifyMatchTurn\(([^;]*)\);/g)].map((m) => m[1].replace(/\s+/g, " ").trim());
    expect(calls).toHaveLength(4);
    expect(calls.filter((args) => !/kind: "game_/.test(args))).toEqual([
      // The match's level goes with it: a throw in a Bowling Quick game has its own sentence (Bowling online: Quick game).
      "match.id, { id: user.id, name: user.name }, otherId, otherSeenAt, now, matchMoveNotice(match.gameKey, user.id, otherId, decision.finished, match.level),",
      "match.id, { id: user.id, name: user.name }, otherId, otherSeenAt, now, notice",
    ]);
    const resign = actions.slice(actions.indexOf("export async function resignMatch("), actions.indexOf("type StandingRematch"));
    expect(resign.indexOf("if (updated.count === 0) return { error: \"stale\" };")).toBeLessThan(resign.indexOf("await notifyMatchTurn("));
    expect(resign).toContain("const notice = matchResignedNotice(match.gameKey);");

    const group = read("src/lib/games/group-matches-data.ts");
    const groupCalls = [...group.matchAll(/await notifyMatchTurn\(([^;]*)\);/g)].map((m) => m[1]);
    expect(groupCalls).toEqual(["row.id, actor, next.userId, next.seenAt, now, groupTurnNotice(row.gameKey, actorLeft, leftSeats.length > 0)"]);
    expect(group).toContain('if (seatsLeft) return { kind: "game_player_left_your_turn" };');
    expect(group).toContain("const actorLeft = actorSeat !== undefined && actorSeat !== null && leftSeats.includes(actorSeat);");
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

describe("the Play again button (Phase B)", () => {
  const parts = read("src/components/games/match-parts.tsx");
  const panel = parts.slice(parts.indexOf("export function PlayAgainPanel("));

  it("is one shared component with 48px targets, a polite status line and calm errors", () => {
    expect(panel).toMatch(/if \(!offer\) return null;/);
    expect(panel).toMatch(/await playAgain\(\{ matchId: view\.id \}\)/);
    expect(panel).toMatch(/role="status" aria-live="polite"/);
    expect(panel).toMatch(/role="alert" className="text-sm text-danger"/);
    const classes = [...panel.matchAll(/<button\b[\s\S]*?className=\{(\w+)\}/g)].map((m) => m[1]);
    expect(classes.length).toBe(4);
    for (const c of classes) expect(c).toMatch(/^playAgain(Primary|Secondary)$/);
    expect(parts).toMatch(/const playAgainPrimary =\n\s+"inline-flex min-h-12 /);
    expect(parts).toMatch(/const playAgainSecondary =\n\s+"inline-flex min-h-12 /);
    for (const state of ["available", "invitedByYou", "invitedYou", "started"]) expect(panel).toContain(`offer.state === "${state}"`);
  });

  it("sits under the result on all five match screens, opening games the screen's own way", () => {
    for (const file of ["four", "chess", "cue", "word-tiles", "tic-tac-toe"]) {
      const src = read(`src/components/games/${file}-matches.tsx`);
      expect(src.match(/<PlayAgainPanel key=\{`play-again-\$\{view\.id\}`\} view=\{view\} name=\{name\} onOpen=\{open\} errorText=\{errorText\} \/>/g), file).toHaveLength(1);
      expect(src, file).toMatch(/const open = \(id: string\) => \{/);
    }
  });
});

describe("the connections option in the invite picker (Phase C)", () => {
  const parts = read("src/components/games/match-parts.tsx");
  const panel = parts.slice(parts.indexOf("export function InvitePanel("), parts.indexOf("const playAgainPrimary"));

  it("is the fixed first option beside the unchanged Circles and Collabs, with a calm empty state", () => {
    expect(panel).toMatch(/<option value="">\{tt\.chooseVenue\}<\/option>\n\s+<option value=\{CONNECTIONS_KEY\}>\{tt\.connectionsOption\}<\/option>\n\s+\{spaces\.map/);
    expect(panel).toContain("void getMatchSpaces().then(");
    expect(panel).toContain('if (chosen === CONNECTIONS_KEY) return { kind: "CONNECTION" } as const;');
    expect(panel).toContain("searchMatchOpponents({ space: venue, query: query.trim() || undefined })");
    // Bowling online: Quick game adds the format (Bowling only) and a Quick game's single-game length to the same call.
    expect(panel).toContain(
      'inviteToMatch({\n        game,\n        space: venue,\n        inviteeId: person.id,\n        bestOf: quick ? 1 : bestOf,\n        ...(game === "ticTacToe" ? { level } : {}),\n        ...(game === "bowling" ? { format: bowlingFormat } : {}),\n      })',
    );
    expect(panel).toContain('venue.kind === "CONNECTION" && !query.trim() ? tt.noConnections : tt.noPeople');
    // getMatchSpaces itself is unchanged (the group Word Tiles panel lists only Circles and Collabs; Ghost Racing has its
    // own fixed "Your connections" option in front of getGhostSpaces' Circles and Collabs).
    expect(read("src/app/actions/game-matches.ts")).toMatch(/return \{ error: null, spaces: await listSpacesFor\(user\.id\) \};/);
  });

  it("names a match between connections with the translated label on all five screens, and gives its header its own phrase", () => {
    expect(parts).toMatch(/return space\.kind === "CONNECTION" \? tt\.spaceConnections : space\.name;/);
    expect(parts).toMatch(/return space\.kind === "CONNECTION" \? tt\.betweenConnections : format\(tt\.inSpace, \{ space: space\.name \}\);/);
    for (const file of ["four", "chess", "cue", "word-tiles", "tic-tac-toe"]) {
      const src = read(`src/components/games/${file}-matches.tsx`);
      // The header line: "In <Circle or Collab>" exactly as before, never "In Connections".
      expect(src.match(/\{venueHeader\(view\.space, tt\)\}/g)!.length, file).toBe(1);
      expect(src, file).not.toMatch(/format\(tt\.inSpace,/);
      expect(src.match(/venueName\((view|m)\.space, tt\)/g)!.length, file).toBe(4);
      expect(src, file).not.toMatch(/\b(view|m)\.space\.name\b/);
    }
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
    // Every move carries the level the board shows (Phase E: a 3 x 3 or 4 x 4 match refuses a move without it).
    expect(together).toContain("playMatchMove({ matchId: match.id, move: letter, expectedMoveCount: before.moveCount, level: before.level ?? undefined })");
    expect(together).toMatch(/useRealtimeEvent\(REALTIME_CHANNELS\.gameMatches\(viewerId\), "changed", refresh\)/);
    expect(together).not.toMatch(/setInterval|usePolling/);
    // The board, its line and its announcements come from the match's level (Phase E), never a fixed board.
    expect(together).toMatch(/variant=\{variant\}/);
    expect(together).toContain("const variant = tttVariantOf(view?.level);");
    expect(together).not.toMatch(/TTT_MATCH_VARIANT/);
  });

  it("is reached from the hub, and the invited person (X) moves first", () => {
    expect(read("src/components/games/games-hub.tsx")).toMatch(/ticTacToe: \(\{ viewerId, ticTacToe, openMatchId, openMatchGame \}\) =>/);
    expect(together).toMatch(/view\.you === 1 \? tc\.youX : format\(tc\.youO, \{ name \}\)/);
  });
});

describe("best of three (Phase D)", () => {
  const actions = read("src/app/actions/game-matches.ts");
  const data = read("src/lib/games/matches-data.ts");
  const parts = read("src/components/games/match-parts.tsx");
  const cuid = "ckinvitee00000000000000001";
  const circle = { kind: "CIRCLE", id: "ckspace000000000000000001" };

  it("takes bestOf 1 or 3 on the two-player invite only (1 when left out), never on group games", () => {
    expect(gameMatchInviteSchema.parse({ game: "fourInARow", space: circle, inviteeId: cuid }).bestOf).toBe(1);
    expect(gameMatchInviteSchema.parse({ game: "chess", space: circle, inviteeId: cuid, bestOf: 3 }).bestOf).toBe(3);
    expect(gameMatchInviteSchema.parse({ game: "chess", space: { kind: "CONNECTION" }, inviteeId: cuid, bestOf: 3 }).bestOf).toBe(3);
    for (const bestOf of [0, 2, 4, 5, "3", null, 3.5]) {
      expect(gameMatchInviteSchema.safeParse({ game: "fourInARow", space: circle, inviteeId: cuid, bestOf }).success, String(bestOf)).toBe(false);
    }
    const group = wordTilesGroupCreateSchema.parse({ space: circle, inviteeIds: [cuid, "ckinvitee00000000000000002"], bestOf: 3 });
    expect(group).not.toHaveProperty("bestOf");
    // Group games never write or read a series.
    for (const file of ["src/app/actions/game-group-matches.ts", "src/lib/games/group-matches-data.ts"]) {
      expect(read(file), file).not.toMatch(/seriesGame|seriesId|bestOf/);
    }
  });

  it("writes seriesGame 1 only for bestOf 3, and a single game's invite exactly as before", () => {
    const invite = actions.slice(actions.indexOf("export async function inviteToMatch("), actions.indexOf("export async function respondToMatchInvite("));
    expect(invite).toContain("...(bestOf === SERIES_BEST_OF ? { seriesGame: 1 } : {}),");
    expect(invite).not.toMatch(/seriesId/);
  });

  it("starts the Next game ACTIVE through the series rules, race-safe, with no invite limiters", () => {
    const play = actions.slice(actions.indexOf("export async function playAgain("));
    const body = play.slice(0, play.indexOf("\n}\n"));
    // Every Phase B check first (finished with a result, a standing next game answered, the venue re-checked), then the series.
    const order = [
      'checkRateLimit("gameMatchManage", user.id)',
      "playerMatch(user.id, parsed.data.matchId, now)",
      "playAgainAllowed(previous)",
      "findRematch(previous.id, now)",
      "pairPlayable(user, otherId, space)",
      "seriesStateOf(previous, now)",
      "if (series && !series.over) return startNextSeriesGame(user, previous, series, otherId, space, now);",
      'checkRateLimit("gameMatchInvite", user.id)',
      "countOpenInvitesFrom(user.id)",
      'checkRateLimit("gameMatchInvitePair"',
      "...(series ? { seriesGame: 1 } : {}),",
    ];
    const at = order.map((s) => body.indexOf(s));
    for (const [i, pos] of at.entries()) expect(pos, order[i]).toBeGreaterThan(-1);
    expect([...at].sort((x, y) => x - y)).toEqual(at);

    const next = actions.slice(actions.indexOf("async function startNextSeriesGame("), actions.indexOf("export async function playAgain("));
    expect(next).toContain("const seriesGame = nextSeriesGame(series, previous);");
    expect(next).toContain('if (seriesGame === null || !isMatchGame(previous.gameKey)) return { error: "unavailable" };');
    expect(next).toContain("const firstMoverId = seriesNextFirstMover(previous);");
    for (const field of [
      "rematchOfId: previous.id,",
      "seriesId: series.rootId,",
      "seriesGame,",
      "isGroup: false,",
      'status: "ACTIVE",',
      "openPairKey,",
      "level: previous.level,",
      '...(needsMatchSecret(game) ? { secretSeed: newMatchSecret() } : {}),',
    ]) {
      expect(next, field).toContain(field);
    }
    expect(next).toMatch(/if \(!isUniqueConstraintError\(err\)\) throw err;\n\s+const raced = await findRematch\(previous\.id, now\);/);
    expect(next).toMatch(/if \(firstMoverId === otherId\) \{\n[^}]*await notifyMatchTurn\(/);
    expect(next).toContain("await signalPlayers([user.id, otherId]);");
    expect(next).not.toMatch(/checkRateLimit|countOpenInvitesFrom|notifyMatchInvite/);
  });

  it("works out every list's series in one batched query with an exact select, beside the play-again lookup", () => {
    const batch = data.slice(data.indexOf("export async function seriesStatesOf("), data.indexOf("export async function seriesStateOf("));
    expect(batch.match(/prisma\.gameMatch\.findMany\(/g)).toHaveLength(1);
    expect(batch).toContain("where: { isGroup: false, OR: [{ id: { in: roots } }, { seriesId: { in: roots } }] },");
    expect(batch).toContain("select: SERIES_GAME_SELECT,");
    expect(batch).toContain("if (roots.length === 0) return out;");
    expect(data).toMatch(
      /const SERIES_GAME_SELECT = \{\n\s+id: true,\n\s+inviterId: true,\n\s+inviteeId: true,\n\s+firstMoverId: true,\n\s+status: true,\n\s+winnerId: true,\n\s+endReason: true,\n\s+finishedAt: true,\n\s+seriesGame: true,\n\s+seriesId: true,\n\} as const satisfies Prisma\.GameMatchSelect;/,
    );
    expect(data).toContain("const [rematches, series] = await Promise.all([rematchesOf(shown, now), seriesStatesOf(shown, now)]);");
    expect(data).toContain("Promise.all([rematchesOf([match], now), seriesStateOf(match, now)])");
    // The view is still built by the pure buildMatchView, the series passed in.
    expect(read("src/lib/games/matches.ts")).toMatch(/series: series \? seriesViewOf\(series, match, viewerId\) : null,/);
  });

  it("offers Single game / Best of three in the invite picker, as one radio group", () => {
    const panel = parts.slice(parts.indexOf("export function InvitePanel("), parts.indexOf("const playAgainPrimary"));
    expect(panel).toContain("const [bestOf, setBestOf] = useState<BestOf>(1);");
    expect(panel).toMatch(/<fieldset[\s\S]*?<legend[^>]*>\{tt\.lengthLabel\}<\/legend>/);
    expect(panel).toContain('name="match-length"');
    expect(panel).toContain("checked={bestOf === length}");
    expect(panel).toContain("{length === 1 ? tt.singleGame : tt.bestOfThree}");
    expect(panel).toMatch(/min-h-11[^"]*has-\[:focus-visible\]:ring-2/);
  });

  it("shows the series on all five match screens and in list rows, in a polite live region", () => {
    const bar = parts.slice(parts.indexOf("export function SeriesBar("), parts.indexOf("type BestOf"));
    expect(bar).toContain('<div role="status" aria-live="polite"');
    expect(bar).toMatch(/<span className="sr-only">\{format\(tt\.seriesTallySpoken, \{ you: series\.you, them: series\.them, name \}\)\}<\/span>/);
    expect(bar).toContain('aria-hidden="true"');
    for (const key of ["seriesYou", "seriesThem", "seriesLevel", "seriesEnded", "seriesAbout", "bestOfThree", "seriesGame"]) expect(bar, key).toContain(`tt.${key}`);
    expect(parts).toMatch(/<SeriesBar view=\{m\} name=\{m\.opponent\.name \?\? m\.opponent\.username \?\? ui\.unknownName\} compact \/>/);
    for (const file of ["four", "chess", "cue", "word-tiles", "tic-tac-toe"]) {
      const src = read(`src/components/games/${file}-matches.tsx`);
      expect(src.match(/<SeriesBar view=\{view\} name=\{name\} \/>/g), file).toHaveLength(1);
    }
    // The Play again panel names Next game / another best of three by the offer's kind.
    const panel = parts.slice(parts.indexOf("export function PlayAgainPanel("));
    expect(panel).toContain('const nextGame = offer.kind === "game";');
    expect(panel).toContain('const askLabel = nextGame ? tt.seriesNext : offer.kind === "series" ? tt.seriesAgain : tt.playAgain;');
  });
});

describe("Tic-Tac-Toe levels with someone (Phase E)", () => {
  const actions = read("src/app/actions/game-matches.ts");
  const parts = read("src/components/games/match-parts.tsx");
  const ttt = read("src/components/games/tic-tac-toe-matches.tsx");
  const cuid = "ckinvitee00000000000000001";
  const circle = { kind: "CIRCLE", id: "ckspace000000000000000001" };
  const LEVELS = ["beginner", "intermediate", "expert"] as const;

  it("takes a level on a Tic-Tac-Toe invite only (none when left out), refuses it for every other game, for group games and any other value", () => {
    for (const level of LEVELS) {
      expect(gameMatchInviteSchema.parse({ game: "ticTacToe", space: circle, inviteeId: cuid, level }).level).toBe(level);
      expect(gameMatchInviteSchema.parse({ game: "ticTacToe", space: { kind: "CONNECTION" }, inviteeId: cuid, level, bestOf: 3 }).level).toBe(level);
      for (const game of MATCH_GAMES.filter((g) => g !== "ticTacToe")) {
        expect(gameMatchInviteSchema.safeParse({ game, space: circle, inviteeId: cuid, level }).success, `${game} ${level}`).toBe(false);
      }
      expect(wordTilesGroupCreateSchema.safeParse({ space: circle, inviteeIds: [cuid, "ckinvitee00000000000000002"], level }).success, level).toBe(false);
    }
    expect(gameMatchInviteSchema.parse({ game: "ticTacToe", space: circle, inviteeId: cuid })).not.toHaveProperty("level");
    for (const game of MATCH_GAMES) expect(gameMatchInviteSchema.safeParse({ game, space: circle, inviteeId: cuid }).success, game).toBe(true);
    for (const bad of ["Expert", "EXPERT", "master", "", " beginner", 1, 3, null, true, {}]) {
      expect(gameMatchInviteSchema.safeParse({ game: "ticTacToe", space: circle, inviteeId: cuid, level: bad }).success, JSON.stringify(bad)).toBe(false);
    }
    expect(wordTilesGroupCreateSchema.safeParse({ space: circle, inviteeIds: [cuid, "ckinvitee00000000000000002"] }).success).toBe(true);
  });

  it("takes the board's level on a move, optional, and only one of the three", () => {
    const base = { matchId: "cmatch000001", move: "a", expectedMoveCount: 0 };
    expect(gameMatchMoveSchema.parse(base)).not.toHaveProperty("level");
    for (const level of LEVELS) expect(gameMatchMoveSchema.parse({ ...base, level }).level).toBe(level);
    for (const bad of ["Expert", "", 2, null]) expect(gameMatchMoveSchema.safeParse({ ...base, level: bad }).success, JSON.stringify(bad)).toBe(false);
  });

  it("writes the level only when one was sent, and checks a move's level before deciding or writing anything", () => {
    const invite = actions.slice(actions.indexOf("export async function inviteToMatch("), actions.indexOf("export async function respondToMatchInvite("));
    expect(invite).toContain("const { game, space, inviteeId, bestOf, level } = parsed.data;");
    expect(invite).toContain("...(level ? { level } : {}),");
    const move = actions.slice(actions.indexOf("export async function playMatchMove("), actions.indexOf("export async function resignMatch("));
    const guard = move.indexOf('if (moveLevelStale(match, parsed.data.level)) return { error: "stale" };');
    expect(guard).toBeGreaterThan(move.indexOf("const found = await playerMatch("));
    expect(guard).toBeLessThan(move.indexOf("decideMove("));
    expect(guard).toBeLessThan(move.indexOf("prisma.gameMatch.updateMany"));
    expect(guard).toBeLessThan(move.indexOf("notifyMatchTurn("));
    expect(guard).toBeLessThan(move.indexOf("signalPlayers("));
    // The guard only bites where the board differs from the 5 x 5 one an old tab draws (Expert and no level never).
    const matchesSrc = read("src/lib/games/matches.ts");
    const fn = matchesSrc.slice(matchesSrc.indexOf("export function moveLevelStale("), matchesSrc.indexOf("/** Whether to push"));
    expect(fn).toContain("const board = tttVariantOf(match.level);");
    expect(fn).toContain("if (board.size === TTT_MATCH_VARIANT.size && board.connect === TTT_MATCH_VARIANT.connect) return false;");
    // Play again and a Next game copy the level (no picker on them).
    for (const fn of ["async function startNextSeriesGame(", "export async function playAgain("]) {
      const at = actions.indexOf(fn);
      expect(at, fn).toBeGreaterThan(-1);
      expect(actions.slice(at, actions.indexOf("\n}\n", at)), fn).toContain("level: previous.level,");
    }
  });

  it("offers the level picker on the Tic-Tac-Toe invite only, as a calm radio group of 44px choices, Expert by default", () => {
    expect(parts).toContain('const [level, setLevel] = useState<GameDifficulty>("expert");');
    expect(parts).toContain('{game === "ticTacToe" && (');
    expect(parts).toContain("<legend className=\"mb-1.5 text-sm font-medium\">{words.levelLabel}</legend>");
    const picker = parts.slice(parts.indexOf('{game === "ticTacToe" && ('), parts.indexOf("{spaces === null ?"));
    expect(picker).toContain('type="radio"');
    expect(picker).toContain('name="match-level"');
    expect(picker).toContain("min-h-11");
    expect(picker).toContain("has-[:focus-visible]:ring-2");
    expect(picker).toContain("{words.difficulties[option]}");
    expect(picker).toContain("TTT_VARIANTS[option].size");
    // The other match screens never send a level, and only the Tic-Tac-Toe screen reads one.
    for (const file of ["four-matches.tsx", "chess-matches.tsx", "cue-matches.tsx", "word-tiles-matches.tsx"]) {
      expect(read(`src/components/games/${file}`), file).not.toMatch(/\blevel\b/);
    }
    expect(ttt).toContain("const variant = tttVariantOf(view?.level);");
    expect(ttt).toContain("squareOf(cells[last], variant)");
  });

  it("never touches solo progress: matches only read the level names, never GameProgress or the unlock rules", () => {
    for (const file of ["src/lib/games/matches.ts", "src/components/games/match-parts.tsx", "src/components/games/tic-tac-toe-matches.tsx", "src/app/actions/game-matches.ts"]) {
      const src = read(file);
      expect(src, file).not.toMatch(/gameProgress|GameProgressView|recordPuzzleCleared|celebrateGameUnlock|lockReason|isDifficultyUnlocked|unlockedDifficulties/);
      for (const m of src.matchAll(/^import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+"@\/lib\/games\/progress";/gm)) {
        const names = m[1].split(",").map((n) => n.trim().replace(/^type\s+/, "")).filter(Boolean);
        for (const name of names) expect(["GAME_DIFFICULTIES", "GameDifficulty"], `${file} ${name}`).toContain(name);
      }
    }
  });
});

describe("Bowling online: Quick game (invite schema and storage)", () => {
  const cuid = "ckinvitee00000000000000001";
  const circle = { kind: "CIRCLE", id: "ckspace000000000000000001" };
  const strip = (sql: string) => sql.split("\n").filter((l) => l.trim() && !l.trim().startsWith("--")).join("\n");

  it("takes a format on a Bowling invite only, refuses quick with best of three, and leaves every other invite as it was", () => {
    expect(gameMatchInviteSchema.parse({ game: "bowling", space: circle, inviteeId: cuid, format: "quick" })).toMatchObject({ format: "quick", bestOf: 1 });
    expect(gameMatchInviteSchema.parse({ game: "bowling", space: circle, inviteeId: cuid, format: "quick", bestOf: 1 }).format).toBe("quick");
    expect(gameMatchInviteSchema.safeParse({ game: "bowling", space: circle, inviteeId: cuid, format: "quick", bestOf: 3 }).success).toBe(false);
    expect(gameMatchInviteSchema.parse({ game: "bowling", space: circle, inviteeId: cuid, format: "full", bestOf: 3 })).toMatchObject({ format: "full", bestOf: 3 });
    expect(gameMatchInviteSchema.parse({ game: "bowling", space: circle, inviteeId: cuid })).not.toHaveProperty("format");
    for (const bad of ["Quick", "fast", "", null, 1, true]) {
      expect(gameMatchInviteSchema.safeParse({ game: "bowling", space: circle, inviteeId: cuid, format: bad }).success, JSON.stringify(bad)).toBe(false);
    }
    for (const game of MATCH_GAMES.filter((g) => g !== "bowling")) {
      for (const format of ["quick", "full"]) {
        expect(gameMatchInviteSchema.safeParse({ game, space: circle, inviteeId: cuid, format }).success, `${game} ${format}`).toBe(false);
      }
    }
    // A Bowling level is still refused (the format is its own field), and a quick format never reaches a group game.
    expect(gameMatchInviteSchema.safeParse({ game: "bowling", space: circle, inviteeId: cuid, level: "expert" }).success).toBe(false);
    expect(gameMatchInviteSchema.safeParse({ game: "bowling", space: circle, inviteeId: cuid, level: "quick" }).success).toBe(false);
    expect(wordTilesGroupCreateSchema.safeParse({ space: circle, inviteeIds: [cuid, "ckinvitee00000000000000002"], format: "quick" }).success).toBe(true);
    expect(wordTilesGroupCreateSchema.parse({ space: circle, inviteeIds: [cuid, "ckinvitee00000000000000002"], format: "quick" })).not.toHaveProperty("format");
  });

  it("stores a quick invite as the level constant only (full writes nothing new) and widens the level CHECK in its own migration", () => {
    const actions = read("src/app/actions/game-matches.ts");
    const invite = actions.slice(actions.indexOf("export async function inviteToMatch("), actions.indexOf("export async function respondToMatchInvite("));
    expect(invite).toContain('const quick = parsed.data.format === "quick";');
    expect(invite).toContain("...(quick ? { level: BOWLING_QUICK_LEVEL } : {}),");
    const sql = strip(read("prisma/migrations/20261223120000_game_match_bowling_quick_level/migration.sql"));
    expect(sql.indexOf('ADD CONSTRAINT "GameMatch_level_format_check"')).toBeLessThan(sql.indexOf('DROP CONSTRAINT "GameMatch_level_check"'));
    expect(sql).toMatch(/"level" IS NULL\s+OR "level" IN \('beginner', 'intermediate', 'expert'\)\s+OR \(/);
    expect(sql).toMatch(/"level" = 'quick'\s+AND "gameKey" = 'bowling'\s+AND NOT "isGroup"\s+AND "seriesGame" IS NULL\s+AND "seriesId" IS NULL/);
    expect(read("src/lib/games/bowling/format.ts")).toContain('export const BOWLING_QUICK_LEVEL = "quick";');
  });

  it("puts the format picker on the Bowling invite only, and hides the best-of-three choice for a quick game", () => {
    const parts = read("src/components/games/match-parts.tsx");
    expect(parts).toContain('const quick = game === "bowling" && bowlingFormat === "quick";');
    expect(parts).toContain('{game === "bowling" && (');
    expect(parts).toContain('name="match-format"');
    expect(parts).toContain("{!quick && (");
    for (const file of ["four-matches.tsx", "chess-matches.tsx", "cue-matches.tsx", "word-tiles-matches.tsx", "tic-tac-toe-matches.tsx"]) {
      expect(read(`src/components/games/${file}`), file).not.toMatch(/bowlingFormat|\bformat: /);
    }
  });
});
