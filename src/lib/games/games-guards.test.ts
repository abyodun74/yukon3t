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
// - the boards keep their accessibility and touch contract (Sudoku and Memory Pairs: grid role, ltr, no tab swipe,
//   manipulation; Merge: a focusable ltr board, touch-action none on the board only, buttons, a live region);
// - Phase 2 (Memory Pairs, Merge) is solo only; Phase 3 adds Four in a Row and Phase 4 Chess (each solo, and
//   head-to-head matches in a shared Circle or Collab, whose own guards are in matches-guards.test.ts): only the five
//   registered games are named anywhere in the wording (Kakuro and crosswords stay unbuilt and unnamed; Chess is allowed
//   by name since Phase 4, deliberately).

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
    // The deal tickets (signed with the server secret) likewise.
    const ticketImporters = files.filter(({ src }) => importsOf(src, /^@\/lib\/games\/deal-ticket$/)).map((f) => f.path);
    expect(ticketImporters.sort()).toEqual(["src/app/actions/games.ts", "src/app/games/page.tsx"]);
  });

  it("checks every Memory Pairs, Merge, solo Four in a Row and solo Chess game with its deal's ticket before replaying it", () => {
    const source = read("src/app/actions/games.ts");
    for (const name of ["submitMemoryGame", "submitMergeGame", "submitFourGame", "submitChessGame", "submitPoolGame", "submitSnookerGame"]) {
      const fn = source.slice(source.indexOf(`export async function ${name}(`));
      const body = fn.slice(0, fn.indexOf("\n}\n"));
      expect(body, name).toMatch(/checkDealTicket\(ticket, dealTicketSecret\(\), expected\)\) !== "ok"\) return \{ error: "check_failed" \}/);
      expect(body.indexOf("checkDealTicket"), name).toBeLessThan(
        body.search(/isCompletedMemoryGame|isClearedMergeGame|isClearedFourGame|isClearedChessGame|isClearedCueGame/),
      );
    }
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
    expect(actions.sort()).toEqual([
      "loadChessDeal",
      "loadFourDeal",
      "loadMemoryDeal",
      "loadMergeDeal",
      "loadPoolDeal",
      "loadSnookerDeal",
      "loadSudokuPuzzle",
      "submitChessGame",
      "submitFourGame",
      "submitMemoryGame",
      "submitMergeGame",
      "submitPoolGame",
      "submitSnookerGame",
      "submitSudokuSolution",
    ]);
    for (const name of actions) {
      const body = source.slice(source.indexOf(`export async function ${name}(`));
      const end = body.indexOf("\n}\n");
      const fn = body.slice(0, end);
      // The signature ends with its return type's "> {"; the very next statement is the guard.
      expect(fn, name).toMatch(/\): Promise<[\s\S]*?>\s*\{\n\s*const user = await requireVerifiedUser\(\);\n/);
      expect(fn, name).toMatch(/Schema\.safeParse\(input\)/);
      expect(fn, name).toMatch(/checkRateLimit\("game(Puzzle|SolveCheck|MemoryDeal|MemoryCheck|MergeDeal|MergeCheck|FourDeal|FourCheck|ChessDeal|ChessCheck|PoolDeal|PoolCheck|SnookerDeal|SnookerCheck)", user\.id\)/);
    }
  });

  it("never notifies, publishes or reads a User row", () => {
    for (const file of [
      "src/app/actions/games.ts",
      "src/lib/games/games-data.ts",
      "src/lib/games/sudoku-data.ts",
      "src/lib/games/deals.ts",
      "src/lib/games/memory/rules.ts",
      "src/lib/games/merge/rules.ts",
      "src/lib/games/four/rules.ts",
      "src/lib/games/four/ai.ts",
      "src/lib/games/four/solo.ts",
      "src/lib/games/chess/engine.ts",
      "src/lib/games/chess/rules.ts",
      "src/lib/games/chess/bot.ts",
      "src/lib/games/chess/solo.ts",
      "src/lib/games/cue/det-math.ts",
      "src/lib/games/cue/physics.ts",
      "src/lib/games/cue/rules.ts",
      "src/lib/games/cue/bot.ts",
      "src/lib/games/cue/solo.ts",
      "src/lib/games/cue/shot.ts",
    ]) {
      const src = read(file);
      expect(src, file).not.toMatch(/sendPush|sendFcm|pushActivity|notification\.create|notifyBadgeChange|publishEvent/);
      expect(src, file).not.toMatch(/include:\s*\{/);
      expect(src, file).not.toMatch(/prisma\.user\./);
    }
    // The page hands the client the viewer's id only, never the row (it reads matches only through matches-data's
    // exact selects; matches-guards.test.ts).
    expect(read("src/app/games/page.tsx")).not.toMatch(/sendPush|sendFcm|pushActivity|notification\.create|publishEvent|prisma\.user\./);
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

  it("names only Sudoku, Memory Pairs, Merge, Four in a Row, Chess, Pool and Snooker: no unbuilt game is claimed anywhere in the wording", () => {
    // Phase 3 built Four in a Row, Phase 4 Chess and Phase 5 Pool and Snooker (all now allowed, deliberately). Still not
    // built: Kakuro, crosswords, Scrabble-style word games.
    const LATER = new RegExp(
      [
        "kakuro|كاكورو|काकुरो",
        "crossword|crucigrama|mots[- ]croisés|palavras[- ]cruzadas|kreuzworträtsel|cruciverba|الكلمات المتقاطعة|वर्ग पहेली|chemshabongo",
        "scrabble|سكرابل|स्क्रैबल",
      ].join("|"),
      "i",
    );
    for (const locale of SUPPORTED_LOCALES) {
      const text = strings(DICTIONARIES[locale].games).join(" ");
      expect(text, locale).not.toMatch(LATER);
    }
    for (const locale of SUPPORTED_LOCALES) {
      expect(Object.keys(DICTIONARIES[locale].games.names), locale).toEqual(["sudoku", "memory", "merge", "fourInARow", "chess", "pool", "snooker"]);
      // Chess is named in every language now that it is built.
      expect(DICTIONARIES[locale].games.names.chess, locale).toMatch(/chess|ajedrez|échecs|xadrez|schach|scacchi|शतरंज|sataranji|شطرنج/i);
      // Pool and Snooker are named in every language now that they are built (Phase 5).
      expect(DICTIONARIES[locale].games.names.pool, locale).toMatch(/pool|billard|bilhar|biliardo|بلياردو|पूल/i);
      expect(DICTIONARIES[locale].games.names.snooker, locale).toMatch(/snooker|snooka|سنوكر|स्नूकर/i);
    }
    // The trademarked names of the commercial game are never used for ours.
    const allText = SUPPORTED_LOCALES.map((locale) => strings(DICTIONARIES[locale].games).join(" ")).join(" ");
    expect(allText).not.toMatch(/connect four|puissance (4|quatre)|vier gewinnt|forza (4|quattro)|lig 4/i);
    // Chess is the game's own (public-domain) name; no commercial chess product or engine is named for ours either.
    expect(allText).not.toMatch(/stockfish|chess\.com|lichess|chessmaster|staunton/i);
    // Pool and Snooker are the games' own generic names; no table maker, cue brand, tour or broadcast name is used.
    expect(allText).not.toMatch(/brunswick|aramith|world snooker|\bwst\b|matchroom|mosconi|predator|riley|8 ball pool|miniclip/i);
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

describe("the Memory Pairs board's contract", () => {
  const board = read("src/components/games/memory-game.tsx");
  const css = read("src/app/globals.css");

  it("is an ltr grid with one roving tab stop, labelled cards, Enter/Space, a live region and no tab swipe", () => {
    expect(board).toMatch(/role="grid"/);
    expect(board).toMatch(/role="row"/);
    expect(board).toMatch(/role="gridcell"/);
    expect(board).toMatch(/dir="ltr"/);
    expect(board).toMatch(/tabIndex=\{i === focused \? 0 : -1\}/);
    expect(board).toMatch(/aria-label=\{cardLabel\(i\)\}/);
    expect(board).toMatch(/e\.key === "Enter" \|\| e\.key === " "/);
    expect(board).toMatch(/role="status" aria-live="polite"/);
    expect(board.match(/data-no-tab-swipe=""/g)?.length).toBeGreaterThanOrEqual(2);
    expect(css).toMatch(/\.memory-board \{[^}]*touch-action: manipulation;/);
    // Cards are at least 44px (min-h-11) and the mismatch delay comes from the rules, never a number here.
    expect(board).toMatch(/className="memory-card [^"]*min-h-11/);
    expect(board).toMatch(/MEMORY_MISMATCH_DELAY_MS\)/);
    expect(board).not.toMatch(/setTimeout\([^)]*,\s*\d{3,}\)/);
  });

  it("names cards from the dictionary, never with words on the cards", () => {
    expect(board).toMatch(/t\.icons\[deck\[i\]\]/);
    expect(read("src/components/games/memory-icons.tsx")).not.toMatch(/<text[\s>]/);
  });

  it("turns cards in the time the rules say", async () => {
    const { MEMORY_FLIP_MS } = await import("@/lib/games/memory/rules");
    const inner = css.slice(css.indexOf(".memory-card-inner {"), css.indexOf("}", css.indexOf(".memory-card-inner {")));
    expect(inner).toContain(`transition: transform ${MEMORY_FLIP_MS}ms`);
  });
});

describe("the Merge board's contract", () => {
  const board = read("src/components/games/merge-game.tsx");
  const css = read("src/app/globals.css");
  const mergeCss = css.slice(css.indexOf("/* Games hub: Merge"), css.indexOf("/* ---------- Gift universes"));

  it("is a focusable ltr board with keys, swipes, four direction buttons, a live region and a table for screen readers", () => {
    expect(board).toMatch(/role="application"/);
    expect(board).toMatch(/tabIndex=\{0\}/);
    expect(board).toMatch(/dir="ltr"/);
    expect(board).toMatch(/onKeyDown=\{onBoardKey\}/);
    expect(board).toMatch(/onPointerUp=\{onPointerUp\}/);
    expect(board).toMatch(/role="status" aria-live="polite"/);
    expect(board).toMatch(/<table className="sr-only">/);
    expect(board.match(/data-no-tab-swipe=""/g)?.length).toBeGreaterThanOrEqual(2);
    // The four direction buttons: 48px targets, one per direction.
    expect(board).toMatch(/MERGE_DIRECTIONS\.map\(\(direction\) =>/);
    expect(board).toMatch(/className=\{`merge-pad-key [^`]*min-h-12/);
  });

  it("stops page scrolling on the board only", () => {
    expect(mergeCss).toMatch(/\.merge-board \{[^}]*touch-action: none;/);
    expect(mergeCss.match(/touch-action: none/g)).toHaveLength(1);
    expect(board).not.toMatch(/touchAction: "none"/);
  });

  it("slides in the time the board says, and keeps undo local (no action for it)", async () => {
    const { MERGE_SLIDE_MS } = await import("@/lib/games/merge/palette");
    const tile = mergeCss.slice(mergeCss.indexOf(".merge-tile {"), mergeCss.indexOf("}", mergeCss.indexOf(".merge-tile {")));
    expect(tile).toContain(`transition: transform ${MERGE_SLIDE_MS}ms`);
    // A combined or new tile appears once the slide has finished.
    expect(mergeCss).toMatch(/animation: merge-combine \d+ms cubic-bezier\([^)]*\) (\d+)ms backwards/);
    expect(mergeCss.match(/animation: merge-(combine|new) \d+ms cubic-bezier\([^)]*\) (\d+)ms backwards/g)).toEqual([
      `animation: merge-combine 140ms cubic-bezier(0.22, 1, 0.36, 1) ${MERGE_SLIDE_MS}ms backwards`,
      `animation: merge-new 160ms cubic-bezier(0.22, 1, 0.36, 1) ${MERGE_SLIDE_MS}ms backwards`,
    ]);
    expect(read("src/app/actions/games.ts")).not.toMatch(/undo/i);
  });
});

describe("the Chess board's contract", () => {
  const board = read("src/components/games/chess-board.tsx");
  const solo = read("src/components/games/chess-solo.tsx");
  const together = read("src/components/games/chess-matches.tsx");

  it("is an ltr grid of labelled squares with one roving tab stop, arrows, Enter/Space, Escape and no tab swipe", () => {
    expect(board).toMatch(/role="grid"/);
    expect(board).toMatch(/role="row"/);
    expect(board).toMatch(/role="gridcell"/);
    expect(board).toMatch(/dir="ltr"/);
    expect(board).toMatch(/data-no-tab-swipe=""/);
    expect(board).toMatch(/tabIndex=\{sq === focus \? 0 : -1\}/);
    expect(board).toMatch(/aria-label=\{squareLabel\(sq\)\}/);
    for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "Escape"]) expect(board).toContain(`e.key === "${key}"`);
    expect(board).toMatch(/e\.key === "Enter" \|\| e\.key === " "/);
    expect(read("src/app/globals.css")).toMatch(/\.chess-board \{[^}]*touch-action: manipulation;/);
  });

  it("offers a promotion chooser, a typed move, 44px controls, and a live region in both modes", () => {
    expect(board).toMatch(/role="dialog"/);
    expect(board).toMatch(/onSubmit=\{submitTyped\}/);
    expect(board).toMatch(/min-h-11 w-full rounded-xl/);
    for (const src of [solo, together]) {
      expect(src).toMatch(/role="status" aria-live="polite"/);
      expect(src).toMatch(/describeMove\(/);
    }
  });

  it("has a takeback in solo only, and no clock anywhere", () => {
    expect(solo).toMatch(/takeBack/);
    // (tt.takeBack there is taking back an unanswered INVITE, not a move.)
    expect(together).not.toMatch(/\bt\.takeBack\b|const takeBack\b/);
    for (const src of [board, solo, together, read("src/lib/games/chess/bot.ts"), read("src/lib/games/chess/rules.ts")]) {
      expect(src).not.toMatch(/setInterval|performance\.now|Date\.now\(\)\s*-\s*start/);
    }
    // The computer never reads a clock: its effort is a node budget.
    expect(read("src/lib/games/chess/bot.ts")).not.toMatch(/Date\.now|performance\.now/);
  });

  it("runs the computer in the static worker by path, with the main thread only as a fallback", () => {
    const client = read("src/lib/games/chess/bot-client.ts");
    expect(client).toMatch(/new Worker\(CHESS_WORKER_URL\)/);
    expect(solo).toMatch(/createChessBotRunner\(\)/);
    expect(read("src/components/games/games-hub.tsx")).toMatch(/chess: \(\{ viewerId, chess, openMatchId, openMatchGame \}\) =>/);
  });
});
