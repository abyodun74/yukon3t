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
//   by name since Phase 4, deliberately);
// - Phase 6 (Word Tiles) is the one deliberate carve-out from "no points": the game is decided by points, so its own
//   wording area (games.wordTiles) may say "points" and a game's totals, and nothing else may; it is still scanned for
//   ranks, leaderboards, records, prizes, streaks and races (WORD_TILES_COMPETITIVE). Its dictionary artefact is
//   imported statically only by the server half (dictionary-server.ts), which only server code imports; the browser
//   loads it with a dynamic import on the Word Tiles screen only. The match secret module is server-only too.
// - Phase 7 (Penalty Shootout) is the second deliberate carve-out: goals decide one shootout, so its own wording area
//   (games.soccer) may say "goals" / "scores" for that one shootout, scanned with the same WORD_TILES_COMPETITIVE list;
//   the rest of `games` keeps the full ban. Soccer, football and penalty words are allowed by name; real leagues,
//   competitions and brands are banned (and soccer-names.test.ts scans the invented clubs and players too).
// - Phase 8 (Ghost Racing) is the third deliberate carve-out: time decides one race, so its own wording area
//   (games.racing) may say "seconds ahead of the ghost" for that one race, scanned with RACING_COMPETITIVE (the Word Tiles
//   list plus best laps / lap records / personal bests); times are never listed, kept or compared. Nothing else may.
// - Phase 10 adds Blackjack and Bowling. Blackjack keeps the FULL ban (it is in `rest`) and is never gambling: no money,
//   chips, bets, stakes, odds or casino words in any of the nine languages, and no link to the coin store. Bowling is the
//   fourth carve-out: pins and a game's total decide one game, so its own area (games.bowling) is scanned with the Word
//   Tiles list plus "personal best" words; the person's own highest total per level is kept on their device only.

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
    // Ghost Racing's shared runs (Phase 8) are checked under a ticket too (actions/game-ghosts.ts, server-only).
    expect(ticketImporters.sort()).toEqual(["src/app/actions/game-ghosts.ts", "src/app/actions/games.ts", "src/app/games/page.tsx"]);
  });

  it("checks every Memory Pairs, Merge, solo Four in a Row and solo Chess game with its deal's ticket before replaying it", () => {
    const source = read("src/app/actions/games.ts");
    for (const name of [
      "submitMemoryGame",
      "submitMergeGame",
      "submitFourGame",
      "submitChessGame",
      "submitPoolGame",
      "submitSnookerGame",
      "submitWordTilesGame",
      "submitSoccerGame",
      "submitRacingGame",
      "submitTicTacToeGame",
      "submitJigsawGame",
      "submitBlackjackGame",
      "submitBowlingGame",
    ]) {
      const fn = source.slice(source.indexOf(`export async function ${name}(`));
      const body = fn.slice(0, fn.indexOf("\n}\n"));
      expect(body, name).toMatch(/checkDealTicket\(ticket, dealTicketSecret\(\), expected\)\) !== "ok"\) return \{ error: "check_failed" \}/);
      expect(body.indexOf("checkDealTicket"), name).toBeLessThan(
        body.search(/isCompletedMemoryGame|isClearedMergeGame|isClearedFourGame|isClearedChessGame|isClearedCueGame|isClearedWordTilesGame|isClearedSoccerGame|racingClearVerdict|isClearedTicTacToeGame|isCompletedJigsaw|isClearedBlackjackRound|isClearedBowlingGame/),
      );
    }
  });

  it("keeps solver, generator, techniques and bank out of every client file", () => {
    const client = files.filter(({ src }) => /^\s*["']use client["']/m.test(src));
    for (const f of client) {
      expect(importsOf(f.src, /^@\/lib\/games\/(sudoku-data|games-data|sudoku\/(bank|solver|generator|techniques|bank-rules))$/), f.path).toBe(false);
    }
  });

  it("loads the Word Tiles dictionary statically on the server only, and in the browser only by a dynamic import", () => {
    const artefact = /^@\/lib\/games\/word-tiles\/dictionary\/en\.generated$/;
    expect(files.filter(({ src }) => importsOf(src, artefact)).map((f) => f.path)).toEqual(["src/lib/games/word-tiles/dictionary-server.ts"]);
    const serverHalf = files.filter(({ src }) => importsOf(src, /^@\/lib\/games\/word-tiles\/dictionary-server$/)).map((f) => f.path);
    // Word Tiles group games (3-4 players) have their own server half, server-only too.
    expect(serverHalf.sort()).toEqual(["src/app/actions/games.ts", "src/lib/games/group-matches-data.ts", "src/lib/games/matches-data.ts"]);
    const secret = files.filter(({ src }) => importsOf(src, /^@\/lib\/games\/word-tiles\/match-random$/)).map((f) => f.path);
    expect(secret.sort()).toEqual([
      "src/app/actions/game-group-matches.ts",
      "src/lib/games/group-matches-data.ts",
      "src/lib/games/matches-data.ts",
    ]);
    // The neutral match randomness (Word Tiles' stream moved there unchanged; Bowling online's release wobble) is
    // server-only too: the Word Tiles wrapper, the matches' server half and the match actions alone import it.
    const neutral = files.filter(({ src }) => importsOf(src, /^@\/lib\/games\/match-random$/)).map((f) => f.path);
    expect(neutral.sort()).toEqual([
      "src/app/actions/game-matches.ts",
      "src/lib/games/matches-data.ts",
      "src/lib/games/word-tiles/match-random.ts",
    ]);
    for (const f of files.filter(({ src }) => /^\s*["']use client["']/m.test(src))) {
      expect(importsOf(f.src, /word-tiles\/(dictionary-server|dictionary\/en\.generated|match-random)$/), f.path).toBe(false);
      expect(importsOf(f.src, /^@\/lib\/games\/match-random$/), f.path).toBe(false);
    }
    expect(read("src/lib/games/word-tiles/dictionary-client.ts")).toMatch(/import\("@\/lib\/games\/word-tiles\/dictionary\/en\.generated"\)/);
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
      "loadBlackjackDeal",
      "loadBowlingDeal",
      "loadChessDeal",
      "loadFourDeal",
      "loadJigsawDeal",
      "loadMemoryDeal",
      "loadMergeDeal",
      "loadPoolDeal",
      "loadRacingDeal",
      "loadSnookerDeal",
      "loadSoccerDeal",
      "loadSudokuPuzzle",
      "loadTicTacToeDeal",
      "loadWordTilesDeal",
      "submitBlackjackGame",
      "submitBowlingGame",
      "submitChessGame",
      "submitFourGame",
      "submitJigsawGame",
      "submitMemoryGame",
      "submitMergeGame",
      "submitPoolGame",
      "submitRacingGame",
      "submitSnookerGame",
      "submitSoccerGame",
      "submitSudokuSolution",
      "submitTicTacToeGame",
      "submitWordTilesGame",
    ]);
    for (const name of actions) {
      const body = source.slice(source.indexOf(`export async function ${name}(`));
      const end = body.indexOf("\n}\n");
      const fn = body.slice(0, end);
      // The signature ends with its return type's "> {"; the very next statement is the guard.
      expect(fn, name).toMatch(/\): Promise<[\s\S]*?>\s*\{\n\s*const user = await requireVerifiedUser\(\);\n/);
      expect(fn, name).toMatch(/Schema\.safeParse\(input\)/);
      expect(fn, name).toMatch(/checkRateLimit\("game(Puzzle|SolveCheck|MemoryDeal|MemoryCheck|MergeDeal|MergeCheck|FourDeal|FourCheck|ChessDeal|ChessCheck|PoolDeal|PoolCheck|SnookerDeal|SnookerCheck|WordTilesDeal|WordTilesCheck|SoccerDeal|SoccerCheck|RacingDeal|RacingCheck|TicTacToeDeal|TicTacToeCheck|JigsawDeal|JigsawCheck|BlackjackDeal|BlackjackCheck|BowlingDeal|BowlingCheck)", user\.id\)/);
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
      "src/lib/games/word-tiles/rules.ts",
      "src/lib/games/word-tiles/movegen.ts",
      "src/lib/games/word-tiles/bot.ts",
      "src/lib/games/word-tiles/solo.ts",
      "src/lib/games/word-tiles/match.ts",
      "src/lib/games/word-tiles/dawg.ts",
      "src/lib/games/soccer/resolver.ts",
      "src/lib/games/soccer/shootout.ts",
      "src/lib/games/soccer/bot.ts",
      "src/lib/games/soccer/solo.ts",
      "src/lib/games/soccer/teams.ts",
      "src/lib/games/racing/fixed.ts",
      "src/lib/games/racing/tracks.ts",
      "src/lib/games/racing/sim.ts",
      "src/lib/games/racing/inputs.ts",
      "src/lib/games/racing/ai.ts",
      "src/lib/games/racing/solo.ts",
      "src/lib/games/racing/runner.ts",
      "src/lib/games/racing/check.ts",
      "src/lib/games/tictactoe/rules.ts",
      "src/lib/games/tictactoe/ai.ts",
      "src/lib/games/tictactoe/solo.ts",
      "src/lib/games/tictactoe/palette.ts",
      "src/lib/games/jigsaw/rules.ts",
      "src/lib/games/jigsaw/shapes.ts",
      "src/lib/games/jigsaw/picture.ts",
      "src/lib/games/jigsaw/saved.ts",
      "src/lib/games/jigsaw/palette.ts",
      "src/lib/games/blackjack/cards.ts",
      "src/lib/games/blackjack/rules.ts",
      "src/lib/games/blackjack/strategy.ts",
      "src/lib/games/blackjack/palette.ts",
      "src/lib/games/bowling/roll.ts",
      "src/lib/games/bowling/physics.ts",
      "src/lib/games/bowling/rules.ts",
      "src/lib/games/bowling/game.ts",
      "src/lib/games/bowling/bot.ts",
      "src/lib/games/bowling/solo.ts",
      "src/lib/games/bowling/match.ts",
      "src/lib/games/bowling/saved.ts",
      "src/lib/games/bowling/palette.ts",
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

// Word Tiles' own area: the same bans WITHOUT the words for points and score (the game is decided by points, inside one
// game only), plus records, best/high scores and all-time totals.
const WORD_TILES_COMPETITIVE = [
  /\bleaderboards?\b/i,
  /\brank(ed|ing|s)?\b/i,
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
  /\b(high|best|top) scores?\b|\brecords?\b|\ball[- ]time\b/i,
  /clasificaci[oó]n|primer puesto|el más rápido|has ganado|has perdido|premio|racha|récord/i,
  /classement|premi[eè]re place|le plus rapide|vous avez gagné|vous avez perdu|\bprix\b|\bsérie\b/i,
  /classifica[cç][aã]o|primeiro lugar|o mais rápido|você ganhou|você perdeu|prêmio|sequência|recorde/i,
  /لوحة الترتيب|ترتيب اللاعبين|المركز الأول|الأسرع|لوحة المتصدرين|فزت|خسرت|جائزة|جوائز/,
  /rangliste|bestenliste|erster platz|am schnellsten|gewonnen|verloren hast|\bpreis\b|siegesserie|rekord/i,
  /classifica|primo posto|il più veloce|hai vinto|hai perso|premio/i,
  /लीडरबोर्ड|रैंक|पहला स्थान|सबसे तेज़|आप जीते|आप हारे|इनाम/,
  /orodha ya washindi|mshindi|wa kwanza kabisa|haraka zaidi|umeshinda|umeshindwa|zawadi/i,
];

// Ghost Racing's own area (Phase 8): the Word Tiles list (no ranks, records, best/high scores, prizes, streaks, "you
// win") plus the racing words for kept or compared times.
const RACING_COMPETITIVE = [
  ...WORD_TILES_COMPETITIVE,
  /\bbest (laps?|times?|runs?)\b|\blap records?\b|\bpersonal bests?\b|\bpb\b|\bfastest laps?\b|\bleaderboards?\b/i,
  /mejor vuelta|mejor tiempo|meilleur tour|meilleur temps|melhor volta|melhor tempo|beste runde|bestzeit|giro più veloce|miglior tempo|tempo migliore/i,
  /أفضل لفة|أفضل وقت|सबसे अच्छा लैप|सबसे अच्छा समय|mzunguko bora|muda bora/i,
];

// Bowling's own area (Phase 10): the Word Tiles list (pins and a game's total decide one game) plus personal-best words;
// the person's own highest total is named only as "your highest total", never a best, record or high score.
const BOWLING_COMPETITIVE = [
  ...WORD_TILES_COMPETITIVE,
  /personal bests?|pb|high scores?|best games?/i,
  /mejor marca|meilleur score|record personnel|melhor marca|bestleistung|bestwert|miglior punteggio|أفضل نتيجة|सर्वश्रेष्ठ स्कोर/i,
];

// Blackjack (Phase 10) is never gambling: no money, chips, bets, stakes, odds, payouts or casinos, in any language.
const GAMBLING = [
  /bets?|betting|wagers?|chips?|stakes?|staked|cash|payouts?|casinos?|gambl|jackpots?|odds|double down|money/i,
  /apuest|fichas?|casino|dinero/i,
  /pari|parier|paris|jetons?|casino|argent|mise/i,
  /apost|fichas?|cassino|casino|dinheiro/i,
  /wett|jetons?|chips|kasino|casino|geld|einsatz/i,
  /scommess|fiches|gettoni|casinò|casino|soldi|puntata/i,
  /رهان|مراهنة|قمار|كازينو|رقائق|مال/,
  /दांव|दाँव|जुआ|कैसीनो|चिप्स|पैस/,
  /dau|kamari|kasino|chipu|pesa|beti/i,
];

function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (value && typeof value === "object") for (const v of Object.values(value)) strings(v, out);
  return out;
}

describe("no scores, ranks, prizes or races", () => {
  it.each(SUPPORTED_LOCALES)("words the Games hub as personal progress in %s", (locale) => {
    const d = DICTIONARIES[locale];
    const { wordTiles, soccer, racing, bowling, ...rest } = d.games;
    const all = [...strings(rest), d.shell.nav.games, d.shell.guest.gated.games];
    expect(all.length).toBeGreaterThan(50);
    for (const text of all) for (const pattern of COMPETITIVE) expect(text, `${locale}: ${text}`).not.toMatch(pattern);
    // The Word Tiles carve-out: points inside one game, and nothing else competitive.
    const wt = strings(wordTiles);
    expect(wt.length).toBeGreaterThan(100);
    for (const text of wt) for (const pattern of WORD_TILES_COMPETITIVE) expect(text, `${locale}: ${text}`).not.toMatch(pattern);
    // The Penalty Shootout carve-out (Phase 7): goals and "scores" inside one shootout, the same competitive bans as Word
    // Tiles otherwise (ranks, records, best/high scores, prizes, streaks, races, "you win/lost").
    const pk = strings(soccer);
    expect(pk.length).toBeGreaterThan(100);
    for (const text of pk) for (const pattern of WORD_TILES_COMPETITIVE) expect(text, `${locale}: ${text}`).not.toMatch(pattern);
    // The Ghost Racing carve-out (Phase 8): "seconds ahead of the ghost" inside one race, nothing kept or compared.
    const gr = strings(racing);
    expect(gr.length).toBeGreaterThan(80);
    for (const text of gr) for (const pattern of RACING_COMPETITIVE) expect(text, `${locale}: ${text}`).not.toMatch(pattern);
    // The Bowling carve-out (Phase 10): pins and a game's total inside one game, nothing kept across games but the
    // person's own highest total on their device, never called a best or a record.
    const bw = strings(bowling);
    expect(bw.length).toBeGreaterThan(80);
    for (const text of bw) for (const pattern of BOWLING_COMPETITIVE) expect(text, `${locale}: ${text}`).not.toMatch(pattern);
  });

  it.each(SUPPORTED_LOCALES)("never words Blackjack or Bowling as gambling in %s", (locale) => {
    const d = DICTIONARIES[locale];
    const all = [...strings(d.games.blackjack), ...strings(d.games.bowling), d.games.names.blackjack, d.games.names.bowling];
    expect(all.length).toBeGreaterThan(120);
    for (const text of all) for (const pattern of GAMBLING) expect(text, `${locale}: ${text}`).not.toMatch(pattern);
    // A card is named by its value and suit (the placeholder is {value}, never {rank}, which the full ban would catch).
    expect(d.games.blackjack.card, locale).toContain("{value}");
  });

  it.each(SUPPORTED_LOCALES)("says how one Ghost Racing race ended in seconds, and that assisted runs and shared races open nothing, in %s", (locale) => {
    const racing = DICTIONARIES[locale].games.racing;
    expect(racing.aheadResult, locale).toContain("{seconds}");
    expect(racing.behindResult, locale).toContain("{seconds}");
    expect(racing.share.hint.length, locale).toBeGreaterThan(80);
    expect(racing.a11yNote.length, locale).toBeGreaterThan(80);
    expect(Object.keys(racing.tracks), locale).toEqual(["harbour", "quarry", "lantern"]);
    // The server refuses an assisted run (racing/check.ts): its own friendly sentence, for a race and for sharing.
    for (const text of [racing.errors.assisted, racing.share.errors.assisted]) {
      expect(text.length, locale).toBeGreaterThan(40);
      if (locale !== "en") expect([DICTIONARIES.en.games.racing.errors.assisted, DICTIONARIES.en.games.racing.share.errors.assisted], locale).not.toContain(text);
    }
  });

  it.each(SUPPORTED_LOCALES)("keeps the Penalty Shootout's goal shout in %s, and its wording free of real competitions", (locale) => {
    const soccer = DICTIONARIES[locale].games.soccer;
    // A big, stretched shout in every language (GOOOOAL!, ¡GOOOOL!, TOOOOR!, BUUUUT !, ...).
    expect(soccer.goalShout, locale).toMatch(/(\p{L}|\p{M})\1\1/u);
    expect(soccer.pass.intro.length, locale).toBeGreaterThan(80);
  });

  it.each(SUPPORTED_LOCALES)("says the Word Tiles word list is English only in %s", (locale) => {
    expect(DICTIONARIES[locale].games.wordTiles.englishOnly, locale).toMatch(/ENABLE/);
    expect(DICTIONARIES[locale].games.wordTiles.howTo.length, locale).toBeGreaterThan(100);
  });

  it("names only Sudoku, Memory Pairs, Merge, Four in a Row, Chess, Pool, Snooker, Word Tiles, Penalty Shootout, Ghost Racing, Tic-Tac-Toe, Jigsaw, Blackjack and Bowling: no unbuilt game is claimed anywhere in the wording", () => {
    // Phase 3 built Four in a Row, Phase 4 Chess, Phase 5 Pool and Snooker and Phase 6 Word Tiles (all now allowed,
    // deliberately). Still not built: Kakuro and crosswords; and our word-tile game is never called by the commercial
    // game's name (or its makers'), in any language.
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
      expect(Object.keys(DICTIONARIES[locale].games.names), locale).toEqual([
        "sudoku",
        "memory",
        "merge",
        "fourInARow",
        "chess",
        "pool",
        "snooker",
        "wordTiles",
        "soccer",
        "racing",
        "ticTacToe",
        "jigsaw",
        "blackjack",
        "bowling",
      ]);
      // Blackjack and Bowling are named in every language now that they are built (Phase 10).
      expect(DICTIONARIES[locale].games.names.blackjack, locale).toMatch(/blackjack|بلاك جاك|ब्लैकजैक/i);
      expect(DICTIONARIES[locale].games.names.bowling, locale).toMatch(/bowling|bolos|boliche|بولينغ|बॉलिंग|mpira wa pini/i);
      // Tic-Tac-Toe and Jigsaw are named in every language now that they are built (Phase 9).
      expect(DICTIONARIES[locale].games.names.ticTacToe, locale).toMatch(/tic-tac-toe|tres en raya|morpion|jogo da velha|tris|إكس أو|टिक-टैक-टो|tiki-taki-tou/i);
      expect(DICTIONARIES[locale].games.names.jigsaw, locale).toMatch(/jigsaw|rompecabezas|puzzle|quebra-cabeça|أحجية الصور|जिगसॉ|fumbo la picha/i);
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
    // The Penalty Shootout is named honestly in every language (a penalty shootout, Phase 7), and soccer / football /
    // penalty words are allowed; real leagues, competitions, governing bodies, clubs and kit / ball brands are not
    // (soccer-names.test.ts scans the clubs, players and every wording more widely).
    for (const locale of SUPPORTED_LOCALES) {
      expect(DICTIONARIES[locale].games.names.soccer, locale).toMatch(/penalt|penal|pênalt|tirs au but|elfmeter|rigore|ركلات الترجيح|पेनल्टी|penalti/i);
    }
    // Ghost Racing (Phase 8) is named as ghost racing in every language; its tracks, cars and numbers are invented: no
    // real circuit, series, team, manufacturer or sponsor is named.
    for (const locale of SUPPORTED_LOCALES) {
      expect(DICTIONARIES[locale].games.names.racing, locale).toMatch(/ghost|fantasma|fantôme|geister|أشباح|घोस्ट|mzimu/i);
    }
    expect(allText).not.toMatch(/formula ?(1|one)|\bf1\b|nascar|indycar|le mans|monaco|silverstone|monza|nürburgring|suzuka|ferrari|mclaren|red bull|mercedes|mario kart|gran turismo|forza motorsport|need for speed|trackmania/i);
    expect(allText).not.toMatch(/fifa|uefa|premier league|la ?liga|bundesliga|serie a\b|ligue 1|champions league|world cup|copa am[eé]rica|adidas|\bnike\b|puma\b/i);
    // Word Tiles is our own game: never the commercial word game's names, makers or their dictionaries.
    expect(allText).not.toMatch(/hasbro|mattel|spear'?s|words with friends|wordfeud|lexulous|sowpods|\btwl\b|collins|official tournament/i);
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

describe("the Tic-Tac-Toe board's contract (Phase 9)", () => {
  const board = read("src/components/games/tic-tac-toe-board.tsx");
  const solo = read("src/components/games/tic-tac-toe-solo.tsx");
  const matches = read("src/components/games/tic-tac-toe-matches.tsx");
  const css = read("src/app/globals.css");

  it("is an ltr grid of 44px labelled squares with one roving tab stop, arrows, Home/End and no tab swipe", () => {
    expect(board).toMatch(/role="grid"/);
    expect(board).toMatch(/role="row"/);
    expect(board).toMatch(/role="gridcell"/);
    expect(board).toMatch(/dir="ltr"/);
    expect(board).toMatch(/data-no-tab-swipe=""/);
    expect(board).toMatch(/tabIndex=\{cell === focusCell \? 0 : -1\}/);
    for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]) expect(board).toContain(`e.key === "${key}"`);
    expect(board).toMatch(/className=\{`ttt-cell min-h-11 min-w-11/);
    expect(css).toMatch(/\.ttt-board \{[^}]*touch-action: manipulation;/);
  });

  it("tells X from O by shape and labels, never colour alone, and announces moves politely in both modes", () => {
    expect(board).toMatch(/t\.markX/);
    expect(board).toMatch(/t\.markO/);
    expect(board).toMatch(/t\.cellInLine/);
    expect(solo).toMatch(/role="status" aria-live="polite"/);
    expect(matches).toMatch(/role="status" aria-live="polite"/);
  });

  it("shows a solo result below the board, a line as cleared only once the server confirmed it", () => {
    expect(solo).not.toMatch(/ttt-overlay/);
    expect(solo).toMatch(/verified \? \(/);
    expect(solo).toMatch(/status === "submitting" \? \(/);
  });

  it("announces a mark in a game with someone only after the server accepted it", () => {
    const mark = matches.slice(matches.indexOf("const mark = async"), matches.indexOf("\n  };\n", matches.indexOf("const mark = async")));
    expect(mark.indexOf("await playMatchMove")).toBeGreaterThan(-1);
    expect(mark.indexOf("t.announce.you")).toBeGreaterThan(mark.indexOf("await playMatchMove"));
  });

  it("draws a mark in without overshoot, and not at all under reduced motion", () => {
    const span = css.slice(css.indexOf("/* Games hub: Tic-Tac-Toe"), css.indexOf("/* Games hub: Jigsaw"));
    expect(span).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.ttt-mark-in \{\s*animation: none;/);
    expect(span).not.toMatch(/scale\(1\.[1-9]/);
  });
});

describe("the Jigsaw board's contract (Phase 9)", () => {
  const game = read("src/components/games/jigsaw-game.tsx");
  const css = read("src/app/globals.css");
  const span = css.slice(css.indexOf("/* Games hub: Jigsaw"), css.indexOf("/* Games hub: Ghost Racing"));

  it("has a tap/keyboard path: a roving tray toolbar with pressed state, then an ltr grid of spaces, Escape lets go", () => {
    expect(game).toMatch(/role="toolbar"/);
    expect(game).toMatch(/aria-pressed=\{selected === piece\}/);
    expect(game).toMatch(/tabIndex=\{piece === trayFocus \? 0 : -1\}/);
    expect(game).toMatch(/role="grid"/);
    expect(game).toMatch(/role="gridcell"/);
    expect(game).toMatch(/tabIndex=\{slot === focusSlot \? 0 : -1\}/);
    expect(game).toMatch(/e\.key === "Escape"/);
    expect(game.match(/dir="ltr"/g)?.length).toBeGreaterThanOrEqual(2);
    expect(game.match(/data-no-tab-swipe=""/g)?.length).toBeGreaterThanOrEqual(2);
    expect(game).toMatch(/role="status" aria-live="polite"/);
  });

  it("shows its result below the board, and complete only once the server confirmed it", () => {
    expect(game).not.toMatch(/jigsaw-overlay/);
    expect(game).toMatch(/\{verified \? \(/);
    expect(game).toMatch(/status === "submitting" \? \(/);
  });

  it("has a drag path too, found by the space under the finger", () => {
    expect(game).toMatch(/onPointerDown=\{onPiecePointerDown\(piece\)\}/);
    // A finger drags only after a long press; while it drags, the pan is stopped and the page scrolls near the edges.
    expect(game).toMatch(/needsLongPress\(e\.pointerType\)/);
    expect(game).toMatch(/JIGSAW_LONG_PRESS_MS\)/);
    expect(game).toMatch(/addEventListener\("touchmove", press\.blockTouchMove, \{ passive: false \}\)/);
    expect(game).toMatch(/removeEventListener\("touchmove", press\.blockTouchMove\)/);
    expect(game).toMatch(/jigsawAutoscrollStep\(press\.lastY, window\.innerHeight\)/);
    expect(game).toMatch(/elementFromPoint\(e\.clientX, e\.clientY\)\?\.closest<HTMLElement>\("\[data-slot\]"\)/);
  });

  it("offers the number hint and edge-first toggles, counts only the person's own moves, and shows no clock", () => {
    expect(game).toMatch(/t\.showNumbers/);
    expect(game).toMatch(/t\.edgesFirst/);
    expect(game).toMatch(/t\.moves/);
    expect(game).not.toMatch(/setInterval|elapsed|stopwatch/i);
  });

  it("never turns panning off (the tray doesn't trap scrolling), keeps pieces tap-sized, and respects reduced motion", () => {
    expect(span).not.toMatch(/touch-action: none/);
    expect(span).toMatch(/\.jigsaw-tray-piece \{[^}]*touch-action: manipulation;/);
    expect(span).toMatch(/\.jigsaw-board \{[^}]*touch-action: manipulation;/);
    expect(span).toMatch(/\.jigsaw-tray-piece \{[^}]*min-height: 3\.5rem;/);
    expect(span).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*\.jigsaw-snap,[\s\S]*animation: none;/);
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

describe("the Word Tiles board's contract", () => {
  const board = read("src/components/games/word-tiles-board.tsx");
  const solo = read("src/components/games/word-tiles-solo.tsx");
  const together = read("src/components/games/word-tiles-matches.tsx");

  it("is an ltr grid of labelled squares with one roving tab stop, keys, typing, and no tab swipe", () => {
    expect(board).toMatch(/role="grid"/);
    expect(board).toMatch(/role="row"/);
    expect(board).toMatch(/role="gridcell"/);
    expect(board).toMatch(/dir="ltr"/);
    expect(board.match(/data-no-tab-swipe=""/g)?.length).toBeGreaterThanOrEqual(2);
    expect(board).toMatch(/tabIndex=\{i === focus \? 0 : -1\}/);
    expect(board).toMatch(/aria-label=\{cellLabel\(i\)\}/);
    for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "Enter", "Backspace", "Escape"]) {
      expect(board).toContain(`e.key === "${key}"`);
    }
    expect(board).toMatch(/\/\^\[a-z\]\$\/i\.test\(e\.key\)/);
  });

  it("offers tap, drag and keyboard placement, a blank chooser, recall, shuffle, swap, pass and zoom", () => {
    expect(board).toMatch(/onPointerDown=\{\(e\) => startDrag\(e, slot, null\)\}/);
    expect(board).toMatch(/elementFromPoint/);
    expect(board).toMatch(/role="dialog"/);
    for (const name of ["recall", "shuffle", "swapTiles", "pass", "setZoom"]) expect(board).toContain(name);
    // Rack and turn controls are 44px (2.75rem+) targets.
    const css = read("src/app/globals.css");
    expect(css).toMatch(/\.wt-rack-tile \{[^}]*min-height: 2\.9rem;/);
    expect(css).toMatch(/\.wt-tool,\s*\.wt-primary,\s*\.wt-blank-key \{[^}]*min-height: 2\.75rem;/);
  });

  it("announces turns in a polite live region in both modes, refreshes matches on the signal, and has no clock", () => {
    for (const src of [solo, together]) {
      expect(src).toMatch(/role="status" aria-live="polite"/);
      expect(src).toMatch(/describeTurn\(/);
      expect(src).not.toMatch(/setInterval|usePolling/);
    }
    expect(together).toMatch(/useRealtimeEvent\(REALTIME_CHANNELS\.gameMatches\(viewerId\), "changed", refresh\)/);
    expect(together).toMatch(/getGameMatches\(\{ game: "wordTiles" \}\)/);
    expect(together).toMatch(/<InvitePanel\s+game="wordTiles"/);
    expect(read("src/components/games/games-hub.tsx")).toMatch(/wordTiles: \(\{ viewerId, wordTiles, openMatchId, openMatchGame \}\) =>/);
  });
});

describe("the Blackjack table's contract (Phase 10)", () => {
  const game = read("src/components/games/blackjack-game.tsx");
  const card = read("src/components/games/blackjack-card.tsx");
  const css = read("src/app/globals.css");
  const span = css.slice(css.indexOf("/* Games hub: Blackjack"), css.indexOf("/* Games hub: Bowling"));

  it("draws cards as labelled SVG images with the suit as a symbol and a letter, and announces play politely", () => {
    expect(card).toMatch(/<svg role="img" aria-label=\{label\}/);
    expect(card).toMatch(/<svg role="img" aria-label=\{hiddenLabel\}/);
    expect(game).toMatch(/role="status" aria-live="polite"/);
    expect(game).toMatch(/format\(t\.card, \{ value: /);
    // The opening hand (or a hand naturals already ended) is announced on the first round too, not only on a new deal.
    expect(game).toMatch(/const text = openingText\(round\);\n\s*if \(!text\) return;\n\s*const timer = window\.setTimeout\(\(\) => announce\(text\), 250\);/);
    expect(game).toMatch(/const opening = openingText\(fresh\);\n\s*if \(opening\) announce\(opening\);/);
    expect(game).toMatch(/r\.hands\.length > 0 \? handStory\(r\.hands\[0\]\) : r\.current \? newHandText\(r\.current\) : null/);
  });

  it("takes H, S and D on a keyboard (never while typing) and gives every control a 44px target", () => {
    expect(game).toMatch(/const DECISION_KEYS: Record<string, BjDecision> = \{ h: "h", s: "s", d: "d" \}/);
    expect(game).toMatch(/closest\("input, select, textarea, \[contenteditable='true'\]"\)/);
    const buttons = [...game.matchAll(/<button[^>]*?className="([^"]*)"/g)].map((m) => m[1]);
    expect(buttons.length).toBeGreaterThanOrEqual(4);
    for (const c of buttons) expect(c).toMatch(/min-h-11\b/);
    expect(game).toMatch(/const actionButton = "inline-flex min-h-11 /);
    expect(game).toMatch(/data-no-tab-swipe=""/);
  });

  it("shows a round as taken only once the server confirmed it, and reads no clock to play", () => {
    expect(game).toMatch(/verified \? \(/);
    expect(game).toMatch(/status === "submitting" \? \(/);
    expect(game).not.toMatch(/setInterval|performance\.now/);
    for (const file of ["cards", "rules", "strategy", "palette"]) {
      const src = read(`src/lib/games/blackjack/${file}.ts`);
      expect(src, file).not.toMatch(/Date\.now|performance\.now|Math\.random|new Date\(/);
    }
  });

  it("slides cards in without overshoot, and not at all under reduced motion", () => {
    expect(span).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.bj-card-in \{\s*animation: none;/);
    expect(span).not.toMatch(/scale\(1\.[1-9]/);
    expect(span).not.toMatch(/touch-action: none/);
  });

  it("never links to the coin store or anything sold, in its code or its FAQ entry", () => {
    for (const file of [
      "src/components/games/blackjack-game.tsx",
      "src/components/games/blackjack-card.tsx",
      "src/lib/games/blackjack/rules.ts",
      "src/lib/i18n/en/games-blackjack.ts",
    ]) {
      expect(read(file), file).not.toMatch(/\/coins|coin-store|stripe|purchase/i);
    }
    const faq = read("src/app/faq/page.tsx");
    const entry = faq.slice(faq.indexOf('id: "play-blackjack"'), faq.indexOf('id: "play-bowling"'));
    expect(entry.length).toBeGreaterThan(200);
    expect(entry).not.toMatch(/\/coins/);
    expect(entry).toMatch(/No, never\./);
    for (const pattern of GAMBLING.slice(0, 1)) expect(entry.replace(/no money/gi, "")).not.toMatch(pattern);
  });
});

describe("the Bowling lane's contract (Phase 10)", () => {
  const lane = read("src/components/games/bowling-lane.tsx");
  const solo = read("src/components/games/bowling-solo.tsx");
  const pass = read("src/components/games/bowling-pass.tsx");
  // Bowling online (part 2): the match screen plays the server's throws on the same lane, under the same contract.
  const online = read("src/components/games/bowling-matches.tsx");
  // The online game board (one shared lane and set of controls, in every state and format).
  const board = read("src/components/games/bowling-match-board.tsx");
  const sheet = read("src/components/games/bowling-scoresheet.tsx");
  const css = read("src/app/globals.css");
  const span = css.slice(css.indexOf("/* Games hub: Bowling"), css.indexOf("/* Games hub: Tic-Tac-Toe"));

  it("can be played with the sliders and Enter alone, left to right in every language, with 44px controls", () => {
    expect(lane.match(/type="range"/g)?.length).toBe(4);
    expect(lane.match(/dir="ltr"/g)?.length).toBeGreaterThanOrEqual(3);
    expect(lane.match(/className="min-h-11 w-full"/g)?.length).toBe(4);
    expect(lane).toMatch(/e\.key === "Enter" && e\.target instanceof HTMLInputElement/);
    expect(lane).toMatch(/data-no-tab-swipe=""/);
  });

  it("lets a vertical swipe on the lane scroll the page, aims only on a sideways move or a tap, and still plays the throw (fixed camera, with sound) under reduced motion", () => {
    // pan-y: the lane covers most of a phone's width, so it must never trap the page's scroll.
    expect(span).toMatch(/\.bowling-stage \{[^}]*touch-action: pan-y;/);
    expect(span).not.toMatch(/touch-action: none/);
    expect(lane).toMatch(/Math\.abs\(e\.clientX - d\.startX\) >= 8/);
    expect(lane).toMatch(/onPointerCancel=\{onPointerCancel\}/);
    const cancel = lane.slice(lane.indexOf("const onPointerCancel"), lane.indexOf("};", lane.indexOf("const onPointerCancel")));
    expect(cancel).not.toMatch(/pick\(/);
    // Samsung's "Remove animations" turns prefers-reduced-motion on in the WebView: it must never skip the throw. The lane
    // reads it only to fix the camera; sound is not gated on it; Skip stays available.
    const renderer = read("src/components/games/bowling-renderer.ts");
    const playback = read("src/components/games/bowling-playback.ts");
    const three = read("src/components/games/bowling-three.ts");
    expect(renderer).toMatch(/matchMedia\?\.\("\(prefers-reduced-motion: reduce\)"\)/);
    for (const src of [solo, pass, online, board]) {
      expect(src).not.toMatch(/matchMedia/);
      expect(src).not.toMatch(/reducedMotion/);
    }
    expect(playback).not.toMatch(/reduced/);
    expect(lane).toMatch(/prefersReducedMotion\(\)/);
    expect(three).toMatch(/staticCamera\(camera\.aspect\)/);
    expect(read("src/components/games/bowling-sound.ts")).not.toMatch(/reduced-motion|reducedMotion/);
    for (const src of [solo, pass, online]) expect(src).toMatch(/onClick=\{skip\}/);
  });

  it("announces every throw politely in both modes and keeps an accessible ltr scoresheet", () => {
    for (const src of [solo, pass, online]) expect(src).toMatch(/role="status" aria-live="polite"/);
    expect(sheet).toMatch(/<table dir="ltr"/);
    expect(sheet).toMatch(/<caption/);
    expect(sheet).toMatch(/scope="col"/);
    expect(sheet).toMatch(/scope="row"/);
  });

  it("shows a solo game as taken only once the server confirmed it; two to four players send and keep nothing", () => {
    expect(solo).toMatch(/verified \? \(/);
    expect(solo).toMatch(/status === "submitting" \? \(/);
    expect(pass).not.toMatch(/submitBowlingGame|loadBowlingDeal|@\/app\/actions|savedGameKey|localStorage/);
    for (const src of [lane, solo, pass, online]) expect(src).not.toMatch(/setInterval|performance\.now/);
  });
});

describe("Play again (Phase B) wording", () => {
  const KEYS = ["playAgain", "playAgainYouFirst", "playAgainThemFirst", "playAgainWaiting", "playAgainInvitedYou", "playAgainStarted", "playAgainOpen"] as const;

  it.each(SUPPORTED_LOCALES)("names the other player where it should, in %s, and never words it as a rematch to settle", (locale) => {
    const tt = DICTIONARIES[locale].games.four.together;
    for (const key of KEYS) expect(tt[key].trim(), `${locale}.${key}`).not.toBe("");
    for (const key of ["playAgainThemFirst", "playAgainWaiting", "playAgainInvitedYou", "playAgainStarted"] as const) {
      expect(tt[key], `${locale}.${key}`).toContain("{name}");
    }
    for (const key of ["playAgain", "playAgainYouFirst", "playAgainOpen"] as const) expect(tt[key], `${locale}.${key}`).not.toContain("{");
    if (locale !== "en") for (const key of KEYS) expect(tt[key], `${locale}.${key}`).not.toBe(DICTIONARIES.en.games.four.together[key]);
    for (const key of KEYS) expect(tt[key], `${locale}.${key}`).not.toMatch(/rematch|revanche|revancha|rivincita|\brevan/i);
  });

  // How each language says "each time you play again" in the five intros that name who moves first.
  const AGAIN: Record<(typeof SUPPORTED_LOCALES)[number], string> = {
    en: "each time you play again",
    es: "cada vez que vuelven a jugar",
    fr: "chaque fois que vous rejouez",
    pt: "toda vez que vocês jogam de novo",
    de: "jedes Mal, wenn ihr noch mal spielt",
    it: "ogni volta che giocate ancora",
    ar: "وفي كل مرة تلعبان فيها مرة أخرى",
    hi: "हर बार फिर से खेलने पर",
    sw: "kila mnapocheza tena",
  };

  it.each(SUPPORTED_LOCALES)("no longer says the invited person always moves first, in %s: each intro says the first move switches", (locale) => {
    const g = DICTIONARIES[locale].games;
    const intros = { chess: g.chess.together.intro, pool: g.pool.together.intro, snooker: g.snooker.together.intro, wordTiles: g.wordTiles.together.intro, ticTacToe: g.ticTacToe.together.intro, bowling: g.bowling.together.intro };
    for (const [game, intro] of Object.entries(intros)) expect(intro, `${locale} ${game}`).toContain(AGAIN[locale]);
  });
});

describe("best of three (Phase D) wording", () => {
  const KEYS = [
    "lengthLabel", "singleGame", "bestOfThree", "seriesAbout", "seriesGame", "seriesTally", "seriesTallySpoken", "seriesYou", "seriesThem",
    "seriesLevel", "seriesEnded", "seriesNext", "seriesNextYouFirst", "seriesNextThemFirst", "seriesNextStarted", "seriesNextOpen", "seriesAgain",
  ] as const;

  it.each(SUPPORTED_LOCALES)("has every best-of-three string with its placeholders, in %s, never calling it a series in French", (locale) => {
    const tt = DICTIONARIES[locale].games.four.together;
    for (const key of KEYS) expect(tt[key].trim(), `${locale}.${key}`).not.toBe("");
    expect(tt.seriesGame, locale).toContain("{n}");
    for (const p of ["{you}", "{them}", "{name}"]) {
      expect(tt.seriesTally, `${locale} ${p}`).toContain(p);
      expect(tt.seriesTallySpoken, `${locale} ${p}`).toContain(p);
    }
    for (const key of ["seriesThem", "seriesNextThemFirst"] as const) expect(tt[key], `${locale}.${key}`).toContain("{name}");
    for (const key of ["lengthLabel", "singleGame", "bestOfThree", "seriesAbout", "seriesYou", "seriesLevel", "seriesEnded", "seriesNext", "seriesNextYouFirst", "seriesNextStarted", "seriesNextOpen", "seriesAgain"] as const) {
      expect(tt[key], `${locale}.${key}`).not.toContain("{");
    }
    if (locale === "fr") for (const key of KEYS) expect(tt[key], key).not.toMatch(/s[ée]rie/i);
    // French: a single game is a "partie", the whole best of three a "match", a game inside it a "manche".
    if (locale === "fr") for (const key of KEYS.filter((k) => k !== "singleGame")) expect(tt[key], key).not.toMatch(/bpartie/i);
    // Arabic names the best of three with the article ("الأفضل من ثلاث"), never the bare comparative.
    if (locale === "ar") for (const key of KEYS) if (tt[key].includes("أفضل من ثلاث")) expect(tt[key], key).toContain("الأفضل من ثلاث");
  });

  it.each(SUPPORTED_LOCALES)("says in all seven two-player intros (Bowling online included) that a game can be a best of three, in %s", (locale) => {
    const g = DICTIONARIES[locale].games;
    const label = g.four.together.bestOfThree.toLowerCase();
    const intros = { four: g.four.together.intro, chess: g.chess.together.intro, pool: g.pool.together.intro, snooker: g.snooker.together.intro, wordTiles: g.wordTiles.together.intro, ticTacToe: g.ticTacToe.together.intro, bowling: g.bowling.together.intro };
    for (const [game, intro] of Object.entries(intros)) expect(intro.toLowerCase(), `${locale} ${game}`).toContain(label);
  });
});

describe("Tic-Tac-Toe levels with someone (Phase E) wording", () => {
  const FOUR = { en: /four/i, es: /cuatro/i, fr: /quatre/i, pt: /quatro/i, de: /vier/i, it: /quattro/i, ar: /أربع/, hi: /चार/, sw: /nne/i } as const;

  it.each(SUPPORTED_LOCALES)("describes each level's board with its numbers, and names the three levels and boards in the intro, in %s", (locale) => {
    const g = DICTIONARIES[locale].games;
    const tc = g.ticTacToe.together;
    expect(tc.levelBoard, locale).toContain("{size}");
    expect(tc.levelBoard, locale).toContain("{connect}");
    for (const level of ["beginner", "intermediate", "expert"] as const) expect(tc.intro, `${locale} ${level}`).toContain(g.difficulties[level]);
    for (const board of ["3 × 3", "4 × 4", "5 × 5"]) expect(tc.intro, `${locale} ${board}`).toContain(board);
  });

  // The intro's tail says playing together never unlocks solo levels (it used to say "these games never open levels",
  // which read as a contradiction next to "at the level you choose").
  const OLD_TAIL = {
    en: "never open levels", es: "nunca desbloquean niveles", fr: "n'ouvrent jamais de niveau", pt: "nunca abrem níveis", de: "schalten nie Stufen frei",
    it: "non aprono mai livelli", ar: "ولا تفتح هذه الألعاب أي مستوى", hi: "ये गेम कभी कोई लेवल नहीं खोलते", sw: "haifungui viwango kamwe",
  } as const;
  const SOLO = { en: "solo", es: "en solitario", fr: "en solo", pt: "modo solo", de: "Solospiel", it: "in solitario", ar: "اللعب الفردي", hi: "अकेले खेलने", sw: "peke yako" } as const;

  it.each(SUPPORTED_LOCALES)("says playing together never unlocks solo levels, not that these games never open levels, in %s", (locale) => {
    const intro = DICTIONARIES[locale].games.ticTacToe.together.intro;
    expect(intro, locale).not.toContain(OLD_TAIL[locale]);
    expect(intro, locale).toContain(SOLO[locale]);
  });

  it.each(SUPPORTED_LOCALES)("words a line on any board without saying four, in %s", (locale) => {
    const tc = DICTIONARIES[locale].games.ticTacToe.together;
    for (const key of ["you", "them"] as const) expect(tc.result[key], `${locale}.${key}`).not.toMatch(FOUR[locale]);
    expect(tc.result.them, locale).toContain("{name}");
  });
});
