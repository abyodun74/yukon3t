import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";
import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";

// Source-level guards for the Games hub:
// - the puzzle bank (solutions) never reaches a browser bundle: only the server half imports it, and only server code
//   imports that; the board components import no solver, generator or bank;
// - every action re-derives a verified member and validates before anything else, and nothing notifies anyone;
// - the progress model stores only cleared puzzle ids per person and game, cascades with the account, and its
//   migration drops nothing;
// - the wording in all nine languages has no scores, ranks, leaderboards, winners, prizes, streaks or races;
// - the board keeps its accessibility and touch contract (grid role, ltr, no tab swipe, manipulation).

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

const files = walk(path.join(ROOT, "src")).map((f) => ({
  path: path.relative(ROOT, f).replace(/\\/g, "/"),
  src: readFileSync(f, "utf8"),
}));
// Value imports only: `import type` is erased and never bundled.
const importsOf = (src: string, target: RegExp) =>
  [...src.matchAll(/^import\s+(?!type\b)[^;]*?from\s*["']([^"']+)["']/gm)].some((m) => target.test(m[1]));

describe("puzzle solutions stay on the server", () => {
  it("imports the bank only from the server half", () => {
    const importers = files.filter(({ src }) => importsOf(src, /^@\/lib\/games\/sudoku\/bank$/)).map((f) => f.path);
    expect(importers).toEqual(["src/lib/games/sudoku-data.ts"]);
  });

  it("imports the server half only from server code", () => {
    const importers = files.filter(({ src }) => importsOf(src, /^@\/lib\/games\/sudoku-data$/));
    expect(importers.map((f) => f.path).sort()).toEqual(["src/app/actions/games.ts", "src/app/games/page.tsx"]);
    for (const f of importers) expect(f.src, f.path).not.toMatch(/^\s*["']use client["']/m);
    expect(read("src/app/actions/games.ts")).toMatch(/^"use server";/);
    // games-data (Prisma) likewise.
    const dataImporters = files.filter(({ src }) => importsOf(src, /^@\/lib\/games\/games-data$/)).map((f) => f.path);
    expect(dataImporters.sort()).toEqual(["src/app/actions/games.ts", "src/app/games/page.tsx"]);
  });

  it("keeps solver, generator, techniques and bank out of every client file", () => {
    const client = files.filter(({ src }) => /^\s*["']use client["']/m.test(src));
    for (const f of client) {
      expect(importsOf(f.src, /^@\/lib\/games\/(sudoku-data|games-data|sudoku\/(bank|solver|generator|techniques|bank-rules))$/), f.path).toBe(false);
    }
  });

  it("keeps puzzle data out of the dictionaries the browser gets", () => {
    const dictionary = JSON.stringify(DICTIONARIES);
    expect(dictionary).not.toMatch(/[0-9]{81}/);
  });
});

describe("games actions", () => {
  const source = read("src/app/actions/games.ts");
  const actions = [...source.matchAll(/export async function (\w+)\(/g)].map((m) => m[1]);

  it("re-derives a verified member first and validates with Zod, in every exported action", () => {
    expect(actions.sort()).toEqual(["loadSudokuPuzzle", "submitSudokuSolution"]);
    for (const name of actions) {
      const body = source.slice(source.indexOf(`export async function ${name}(`));
      const end = body.indexOf("\n}\n");
      const fn = body.slice(0, end);
      // The signature ends with its return type's "> {"; the very next statement is the guard.
      expect(fn, name).toMatch(/\): Promise<[\s\S]*?>\s*\{\n\s*const user = await requireVerifiedUser\(\);\n/);
      expect(fn, name).toMatch(/Schema\.safeParse\(input\)/);
      expect(fn, name).toMatch(/checkRateLimit\("game(Puzzle|SolveCheck)", user\.id\)/);
    }
  });

  it("never notifies, publishes or reads a User row", () => {
    for (const file of [
      "src/app/actions/games.ts",
      "src/lib/games/games-data.ts",
      "src/lib/games/sudoku-data.ts",
      "src/app/games/page.tsx",
    ]) {
      const src = read(file);
      expect(src, file).not.toMatch(/sendPush|sendFcm|pushActivity|notification\.create|notifyBadgeChange|publishEvent/);
      expect(src, file).not.toMatch(/include:\s*\{/);
      expect(src, file).not.toMatch(/prisma\.user\./);
    }
    // The page hands the client the viewer's id only, never the row.
    expect(read("src/app/games/page.tsx")).toMatch(/viewerId=\{me\.id\}/);
    expect(read("src/app/games/page.tsx")).not.toMatch(/=\{me\}/);
  });
});

describe("progress storage", () => {
  it("stores only cleared puzzle ids per person and game", () => {
    const schema = read("prisma/schema.prisma");
    const start = schema.indexOf("model GameProgress {");
    expect(start).toBeGreaterThan(-1);
    const block = schema.slice(start, schema.indexOf("\n}", start));
    const fields = block
      .split(/\r?\n/)
      .slice(1)
      .map((line) => line.replace(/\/\/.*$/, "").trim())
      .filter((line) => line && !line.startsWith("@@"))
      .map((line) => line.split(/\s+/)[0]);
    expect(fields).toEqual(["id", "userId", "gameKey", "clearedPuzzleIds", "createdAt", "updatedAt", "user"]);
    expect(block).toMatch(/onDelete: Cascade/);
    expect(block).toMatch(/@@unique\(\[userId, gameKey\]\)/);
  });

  it("migrates additively: one table, its unique index and a cascading foreign key, nothing dropped", () => {
    const sql = read("prisma/migrations/20261211120000_game_progress/migration.sql");
    const statements = sql
      .split("\n")
      .filter((l) => !l.startsWith("--"))
      .join("\n");
    expect(statements).not.toMatch(/\bDROP\b/i);
    expect(statements).not.toMatch(/\bALTER TABLE "(?!GameProgress)/);
    expect(statements).toMatch(/CREATE TABLE "GameProgress"/);
    expect(statements).toMatch(/CREATE UNIQUE INDEX "GameProgress_userId_gameKey_key" ON "GameProgress"\("userId", "gameKey"\);/);
    expect(statements).toMatch(
      /FOREIGN KEY \("userId"\) REFERENCES "User"\("id"\) ON DELETE CASCADE ON UPDATE CASCADE;/,
    );
  });

  it("puts the progress in the account's data export with an exact select", () => {
    const profile = read("src/app/actions/profile.ts");
    expect(profile).toMatch(
      /gameProgress: \{ select: \{ gameKey: true, clearedPuzzleIds: true, createdAt: true, updatedAt: true \} \}/,
    );
  });
});

// Personal progress only: nothing ranks, scores, rewards or races anyone, in any language.
const COMPETITIVE = [
  /\bleaderboards?\b/i,
  /\brank(ed|ing|s)?\b/i,
  /\bscores?\b/i,
  /\bpoints?\b/i,
  /\bfastest\b/i,
  /\bwinners?\b/i,
  /\byou (win|won|lose|lost)\b/i,
  /\bprizes?\b/i,
  /\brewards?\b/i,
  /\bstreaks?\b/i,
  /\bbeat\b/i,
  /\b(1st|2nd|3rd|first place|second place)\b/i,
  /\bcountdown\b/i,
  /\bhurry\b/i,
  /\btimer\b/i,
  /clasificaci[oó]n|puntuaci[oó]n|\bpuntos\b|primer puesto|el más rápido|has ganado|has perdido|premio|racha/i,
  /classement|\bpoints\b|premi[eè]re place|le plus rapide|vous avez gagné|vous avez perdu|\bprix\b|\bsérie\b/i,
  /pontua[cç][aã]o|\bpontos\b|classifica[cç][aã]o|primeiro lugar|o mais rápido|você ganhou|você perdeu|prêmio|sequência/i,
  /لوحة الترتيب|ترتيب اللاعبين|النقاط|المركز الأول|الأسرع|لوحة المتصدرين|فزت|خسرت|جائزة|جوائز/,
  /rangliste|bestenliste|punktestand|\bpunkte\b|erster platz|am schnellsten|gewonnen|verloren hast|\bpreis\b|siegesserie/i,
  /classifica|punteggio|\bpunti\b|primo posto|il più veloce|hai vinto|hai perso|premio/i,
  /लीडरबोर्ड|स्कोर|रैंक|पहला स्थान|सबसे तेज़|आप जीते|आप हारे|इनाम/,
  /orodha ya washindi|alama za (mchezo|ushindi)|mshindi|wa kwanza kabisa|haraka zaidi|umeshinda|umeshindwa|zawadi/i,
];

function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (value && typeof value === "object") for (const v of Object.values(value)) strings(v, out);
  return out;
}

describe("no scores, ranks, prizes or races", () => {
  it.each(SUPPORTED_LOCALES)("words the Games hub as personal progress in %s", (locale) => {
    const d = DICTIONARIES[locale];
    const all = [...strings(d.games), d.shell.nav.games, d.shell.guest.gated.games];
    expect(all.length).toBeGreaterThan(50);
    for (const text of all) for (const pattern of COMPETITIVE) expect(text, `${locale}: ${text}`).not.toMatch(pattern);
  });

  it("names only Sudoku: no later-phase game is claimed anywhere in the wording", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const text = strings(DICTIONARIES[locale].games).join(" ");
      expect(text, locale).not.toMatch(/chess|kakuro|merge|four in a row|memory|ajedrez|échecs|xadrez|schach|scacchi|शतरंज|sataranji/i);
    }
    expect(Object.keys(DICTIONARIES.en.games.names)).toEqual(["sudoku"]);
  });
});

describe("the Sudoku board's contract", () => {
  const board = read("src/components/games/sudoku-game.tsx");

  it("is an ltr grid with one roving tab stop, labelled cells, a live region and no tab swipe", () => {
    expect(board).toMatch(/role="grid"/);
    expect(board).toMatch(/role="row"/);
    expect(board).toMatch(/role="gridcell"/);
    expect(board).toMatch(/dir="ltr"/);
    expect(board).toMatch(/tabIndex=\{i === selected \? 0 : -1\}/);
    expect(board).toMatch(/aria-label=\{cellLabel\(i\)\}/);
    expect(board).toMatch(/role="status" aria-live="polite"/);
    expect(board.match(/data-no-tab-swipe=""/g)?.length).toBeGreaterThanOrEqual(3);
    expect(read("src/app/globals.css")).toMatch(/\.sudoku-board \{[^}]*touch-action: manipulation;/);
  });

  it("gives the number pad and tools 44px targets", () => {
    const pad = board.slice(board.indexOf("aria-label={t.pad}"), board.indexOf('{status !== "solved" && ('));
    const buttons = [...pad.matchAll(/className="([^"]*)"/g)].map((m) => m[1]).filter((c) => /rounded-xl/.test(c));
    expect(buttons.length).toBeGreaterThanOrEqual(3);
    for (const c of buttons) expect(c).toMatch(/min-h-(11|12)\b/);
  });
});
