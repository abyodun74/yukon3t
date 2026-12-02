import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CIRCLE_QUEST_MIN_MEMBERS,
  normalizeQuestAnswer,
  questHasEnoughMembers,
  questShardIndex,
} from "@/lib/circle-quest";
import { LIGHTHOUSE_LEDGER } from "@/lib/circle-quest/lighthouse-ledger";
import { LEDGER_TEXT } from "@/lib/circle-quest/text";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";
import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";

const ROOT = process.cwd();
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

describe("normalizeQuestAnswer", () => {
  it("ignores case, accents, spaces and punctuation", () => {
    expect(normalizeQuestAnswer(" lu-men ")).toBe("LUMEN");
    expect(normalizeQuestAnswer("Lúmén!")).toBe("LUMEN");
    expect(normalizeQuestAnswer("b 5")).toBe("B5");
    expect(normalizeQuestAnswer("3.1.4.2")).toBe("3142");
    expect(normalizeQuestAnswer("ＯＭＥＧＡ")).toBe("OMEGA");
  });

  it("reads Arabic-Indic, Persian and Devanagari digits as 0-9", () => {
    expect(normalizeQuestAnswer("٣١٤٢")).toBe("3142");
    expect(normalizeQuestAnswer("۱۲")).toBe("12");
    expect(normalizeQuestAnswer("१२")).toBe("12");
    expect(normalizeQuestAnswer("B٥")).toBe("B5");
  });

  it("keeps nothing but A-Z and 0-9", () => {
    expect(normalizeQuestAnswer("مرحبا")).toBe("");
    expect(normalizeQuestAnswer("   ")).toBe("");
    // German sharp s capitalises as SS, as it does in any upper-case German.
    expect(normalizeQuestAnswer("straße")).toBe("STRASSE");
  });
});

describe("shards and members", () => {
  it("hands out the three shards in turn by join order", () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(questShardIndex)).toEqual([0, 1, 2, 0, 1, 2, 0]);
  });

  it("needs three active members, so every shard has a holder", () => {
    expect(CIRCLE_QUEST_MIN_MEMBERS).toBe(3);
    expect(questHasEnoughMembers(2)).toBe(false);
    expect(questHasEnoughMembers(3)).toBe(true);
  });
});

// Cooperative only: progress is the Circle's. Nothing ranks, scores or races anyone, in any language.
const COMPETITIVE = [
  /\bleaderboards?\b/i,
  /\brank(ed|ing|s)?\b/i,
  /\bscores?\b/i,
  /\bpoints?\b/i,
  /\bfastest\b/i,
  /\btop (solver|player)s?\b/i,
  /\bwinners?\b/i,
  /\b(1st|2nd|3rd|first place|second place)\b/i,
  /\bcountdown\b/i,
  /\bhurry\b/i,
  /clasificaci[oó]n|puntuaci[oó]n|\bpuntos\b|primer puesto|el más rápido/i,
  /classement|\bpoints\b|premi[eè]re place|le plus rapide/i,
  /pontua[cç][aã]o|\bpontos\b|classifica[cç][aã]o|primeiro lugar|o mais rápido/i,
  /لوحة الترتيب|ترتيب اللاعبين|النقاط|المركز الأول|الأسرع|لوحة المتصدرين/,
  /rangliste|bestenliste|punktestand|\bpunkte\b|erster platz|am schnellsten/i,
  /classifica|punteggio|\bpunti\b|primo posto|il più veloce/i,
  /लीडरबोर्ड|स्कोर|रैंक|पहला स्थान|सबसे तेज़/,
  /orodha ya washindi|alama za (mchezo|ushindi)|mshindi|wa kwanza kabisa|haraka zaidi/i,
];

function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (value && typeof value === "object") for (const v of Object.values(value)) strings(v, out);
  return out;
}

describe("no scores, ranks or races", () => {
  it.each(SUPPORTED_LOCALES)("words the quest without ranking, scoring or rushing anyone in %s", (locale) => {
    const all = [...strings(DICTIONARIES[locale].circleQuest), ...strings(LEDGER_TEXT[locale])];
    expect(all.length).toBeGreaterThan(60);
    for (const text of all) for (const pattern of COMPETITIVE) expect(text, `${locale}: ${text}`).not.toMatch(pattern);
  });

  it("stores nothing per person: the progress model has no user, score or solver field", () => {
    const schema = read("prisma/schema.prisma");
    const start = schema.indexOf("model CircleQuestProgress {");
    expect(start).toBeGreaterThan(-1);
    const fields = schema
      .slice(start, schema.indexOf("\n}", start))
      .split("\n")
      .slice(1)
      .map((line) => line.replace(/\/\/.*$/, "").trim())
      .filter((line) => line && !line.startsWith("@@"))
      .map((line) => line.split(/\s+/)[0]);
    expect(fields).toEqual(["id", "circleId", "questKey", "currentLevel", "completedAt", "createdAt", "updatedAt", "circle"]);
  });

  it("never notifies: no push, bell row or realtime signal from the quest's code", () => {
    for (const file of ["src/app/actions/circle-quest.ts", "src/lib/circle-quest-data.ts", "src/lib/circle-quest.ts"]) {
      expect(read(file), file).not.toMatch(/sendPush|sendFcm|pushActivity|notification\.create|notifyBadgeChange|publishEvent/);
    }
  });
});

// The answers and every shard live in src/lib/circle-quest/ and must never reach a browser bundle: only the server
// half and the actions import them, and no client file imports either of those (the actions file is "use server").
describe("puzzles stay on the server", () => {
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

  it("imports the puzzle modules only from the server half and each other", () => {
    const importers = files
      .filter(({ src }) => importsOf(src, /^@\/lib\/circle-quest\//))
      .map((f) => f.path)
      .filter((p) => !p.startsWith("src/lib/circle-quest/"));
    expect(importers).toEqual(["src/lib/circle-quest-data.ts"]);
  });

  it("imports the server half only from server code", () => {
    const importers = files.filter(({ src }) => importsOf(src, /^@\/lib\/circle-quest-data$/));
    expect(importers.map((f) => f.path).sort()).toEqual(["src/app/actions/circle-quest.ts", "src/app/circles/[slug]/page.tsx"]);
    for (const f of importers) expect(f.src, f.path).not.toMatch(/^\s*["']use client["']/m);
    expect(read("src/app/actions/circle-quest.ts")).toMatch(/^"use server";/);
  });

  it("keeps the puzzle wording out of the dictionaries the browser gets", () => {
    const dictionary = JSON.stringify(DICTIONARIES);
    for (const level of LIGHTHOUSE_LEDGER.levels) {
      for (const line of level.shards.flat()) {
        expect(dictionary).not.toContain(LEDGER_TEXT.en.lines[line.line]);
      }
    }
  });
});
