import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  LIT_CLUES_PER_FACET,
  LIT_LEVELS,
  LIT_ROUNDS,
  drawGameConcepts,
  litFacetFor,
  litNextLevel,
  litPairKey,
  normalizeLitAnswer,
  withFinished,
} from "@/lib/lost-in-translation";
import { LIT_CONCEPTS } from "@/lib/lost-in-translation/concepts";
import { LIT_TEXT } from "@/lib/lost-in-translation/text";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";
import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";

const ROOT = process.cwd();
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

describe("normalizeLitAnswer", () => {
  it("ignores case, accents, spaces, hyphens, apostrophes and a leading article", () => {
    expect(normalizeLitAnswer(" The Umbrella ")).toBe("umbrella");
    expect(normalizeLitAnswer("l'ombrello")).toBe("ombrello");
    expect(normalizeLitAnswer("Guarda-chuva")).toBe(normalizeLitAnswer("guarda chuva"));
    expect(normalizeLitAnswer("Schlüssel")).toBe("schlussel");
    expect(normalizeLitAnswer("Müßiggang")).toBe("mussiggang");
    expect(normalizeLitAnswer("la Clé!")).toBe("cle");
    expect(normalizeLitAnswer("hoy en día")).toBe("hoyendia");
  });

  it("keeps a lone word that looks like an article", () => {
    expect(normalizeLitAnswer("a")).toBe("a");
    expect(normalizeLitAnswer("ora")).toBe("ora");
  });

  it("reads Arabic without short vowels, with alef and teh marbuta forms unified and the article dropped", () => {
    expect(normalizeLitAnswer("المِظَلَّة")).toBe(normalizeLitAnswer("مظلة"));
    expect(normalizeLitAnswer("أمل")).toBe(normalizeLitAnswer("امل"));
    expect(normalizeLitAnswer("الصبر")).toBe(normalizeLitAnswer("صبر"));
    // Too short to drop the article from: "الآن" (now) must not become "أن" (that).
    expect(normalizeLitAnswer("الآن")).not.toBe(normalizeLitAnswer("أن"));
  });

  it("reads Devanagari with and without nukta, chandrabindu as anusvara, and keeps the vowel signs", () => {
    expect(normalizeLitAnswer("राज़")).toBe(normalizeLitAnswer("राज"));
    expect(normalizeLitAnswer("महँगा")).toBe(normalizeLitAnswer("महंगा"));
    expect(normalizeLitAnswer("छाता")).not.toBe(normalizeLitAnswer("छत"));
  });
});

describe("pairs, facets and levels", () => {
  it("stores a pair under its lower id first, whoever asks", () => {
    expect(litPairKey("b", "a")).toEqual({ userAId: "a", userBId: "b" });
    expect(litPairKey("a", "b")).toEqual({ userAId: "a", userBId: "b" });
  });

  it("gives the two players different facets every round, alternating", () => {
    for (let round = 1; round <= LIT_ROUNDS; round++) {
      expect(litFacetFor(true, round)).not.toBe(litFacetFor(false, round));
    }
    expect([1, 2, 3].map((r) => litFacetFor(true, r))).toEqual(["a", "b", "a"]);
  });

  it("moves up one level per finished game and stays on the last", () => {
    expect(litNextLevel(1)).toBe(2);
    expect(litNextLevel(LIT_LEVELS)).toBe(LIT_LEVELS);
  });
});

describe("drawGameConcepts", () => {
  const level = ["a", "b", "c", "d"];
  const first = () => 0;

  it("draws three concepts the pair hasn't finished, leaving the finished list alone", () => {
    const drawn = drawGameConcepts(level, ["a", "x"], first);
    expect(drawn.conceptKeys).toHaveLength(3);
    expect(drawn.conceptKeys).not.toContain("a");
    expect(new Set(drawn.conceptKeys).size).toBe(3);
    expect(drawn.finishedKeys).toEqual(["a", "x"]);
  });

  it("starts the level's pool over once fewer than three are fresh, never repeating within a game", () => {
    const drawn = drawGameConcepts(level, ["a", "b", "c", "x"], first);
    expect(drawn.conceptKeys[0]).toBe("d");
    expect(new Set(drawn.conceptKeys).size).toBe(3);
    // Only this level's keys are forgotten; another level's stay.
    expect(drawn.finishedKeys).toEqual(["x"]);
  });

  it("records a finished concept once", () => {
    expect(withFinished(["a"], "b")).toEqual(["a", "b"]);
    expect(withFinished(["a"], "a")).toEqual(["a"]);
  });
});

// Words of the clue, normalised the way answers are.
function clueWords(clue: string): string[] {
  return clue
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)
    .map(normalizeLitAnswer)
    .filter(Boolean);
}

describe("the concepts", () => {
  it("has at least four concepts per level, twenty in all, with unique keys", () => {
    expect(LIT_CONCEPTS.length).toBeGreaterThanOrEqual(20);
    for (let level = 1; level <= LIT_LEVELS; level++) {
      expect(LIT_CONCEPTS.filter((c) => c.level === level).length, `level ${level}`).toBeGreaterThanOrEqual(4);
    }
    expect(new Set(LIT_CONCEPTS.map((c) => c.key)).size).toBe(LIT_CONCEPTS.length);
  });

  it.each(SUPPORTED_LOCALES)("gives every concept answers and two different facets of three clues in %s", (locale) => {
    expect(Object.keys(LIT_TEXT[locale]).sort()).toEqual(LIT_CONCEPTS.map((c) => c.key).sort());
    for (const { key } of LIT_CONCEPTS) {
      const text = LIT_TEXT[locale][key];
      expect(text.answers.length, key).toBeGreaterThan(0);
      for (const answer of text.answers) expect(normalizeLitAnswer(answer), `${key}: ${answer}`).not.toBe("");
      expect(text.a, key).toHaveLength(LIT_CLUES_PER_FACET);
      expect(text.b, key).toHaveLength(LIT_CLUES_PER_FACET);
      for (const clue of [...text.a, ...text.b]) expect(clue.trim(), key).not.toBe("");
      expect(new Set([...text.a, ...text.b]).size, key).toBe(LIT_CLUES_PER_FACET * 2);
    }
  });

  it("never names a concept's answer, in any language, in one of its clues", () => {
    const named: string[] = [];
    for (const { key } of LIT_CONCEPTS) {
      const answers = new Set(SUPPORTED_LOCALES.flatMap((l) => LIT_TEXT[l][key].answers.map(normalizeLitAnswer)));
      for (const locale of SUPPORTED_LOCALES) {
        for (const clue of [...LIT_TEXT[locale][key].a, ...LIT_TEXT[locale][key].b]) {
          const words = clueWords(clue);
          const joined = words.join("");
          for (const answer of answers) {
            // A clue word that is the answer, or starts with a longer one (an inflection such as "rainy").
            if (words.some((w) => w === answer || (answer.length >= 5 && w.startsWith(answer)))) {
              named.push(`${locale} ${key}: "${clue}" names "${answer}"`);
            }
            // A multi-word answer ("hoy en día", "kwa sasa") spelled out across the clue's words.
            if (answer.length >= 6 && joined.includes(answer)) named.push(`${locale} ${key}: "${clue}" spells "${answer}"`);
          }
        }
      }
    }
    expect(named).toEqual([]);
  });

  it("accepts each word for one concept only", () => {
    const owner = new Map<string, string>();
    for (const { key } of LIT_CONCEPTS) {
      for (const locale of SUPPORTED_LOCALES) {
        for (const answer of LIT_TEXT[locale][key].answers.map(normalizeLitAnswer)) {
          const seen = owner.get(answer);
          expect(seen === undefined || seen === key, `"${answer}" answers both ${seen} and ${key}`).toBe(true);
          owner.set(answer, key);
        }
      }
    }
  });
});

// Cooperative only: progress belongs to the pair. Nothing ranks, scores or races anyone, in any language.
const COMPETITIVE = [
  /\bleaderboards?\b/i,
  /\brank(ed|ing|s)?\b/i,
  /\bscores?\b/i,
  /\bpoints?\b/i,
  /\bfastest\b/i,
  /\bwinners?\b/i,
  /\byou (win|lose|lost)\b/i,
  /\b(1st|2nd|3rd|first place|second place)\b/i,
  /\bcountdown\b/i,
  /\bhurry\b/i,
  /\bstreaks?\b/i,
  /clasificaci[oó]n|puntuaci[oó]n|\bpuntos\b|primer puesto|el más rápido|has ganado|has perdido/i,
  /classement|\bpoints\b|premi[eè]re place|le plus rapide|tu as gagné|tu as perdu/i,
  /pontua[cç][aã]o|\bpontos\b|classifica[cç][aã]o|primeiro lugar|o mais rápido|você ganhou|você perdeu/i,
  /لوحة الترتيب|ترتيب اللاعبين|النقاط|المركز الأول|الأسرع|لوحة المتصدرين|فزت|خسرت/,
  /rangliste|bestenliste|punktestand|\bpunkte\b|erster platz|am schnellsten|gewonnen|verloren hast/i,
  /classifica|punteggio|\bpunti\b|primo posto|il più veloce|hai vinto|hai perso/i,
  /लीडरबोर्ड|स्कोर|रैंक|पहला स्थान|सबसे तेज़|आप जीते|आप हारे/,
  /orodha ya washindi|alama za (mchezo|ushindi)|mshindi|wa kwanza kabisa|haraka zaidi|umeshinda|umeshindwa/i,
];

function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (value && typeof value === "object") for (const v of Object.values(value)) strings(v, out);
  return out;
}

/** A Prisma model's field names, in order. */
function modelFields(schema: string, model: string): string[] {
  const start = schema.indexOf(`model ${model} {`);
  expect(start, model).toBeGreaterThan(-1);
  return schema
    .slice(start, schema.indexOf("\n}", start))
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.replace(/\/\/.*$/, "").trim())
    .filter((line) => line && !line.startsWith("@@"))
    .map((line) => line.split(/\s+/)[0]);
}

describe("no scores, ranks or races", () => {
  it.each(SUPPORTED_LOCALES)("words the game without ranking, scoring or rushing anyone in %s", (locale) => {
    const clues = Object.values(LIT_TEXT[locale]).flatMap((c) => [...c.a, ...c.b]);
    const all = [...strings(DICTIONARIES[locale].lostInTranslation), ...clues];
    expect(all.length).toBeGreaterThan(150);
    for (const text of all) for (const pattern of COMPETITIVE) expect(text, `${locale}: ${text}`).not.toMatch(pattern);
  });

  it("stores only shared pair progress: no answers, attempts, solver or per-person field", () => {
    const schema = read("prisma/schema.prisma");
    expect(modelFields(schema, "LostInTranslationPair")).toEqual([
      "id",
      "userAId",
      "userBId",
      "level",
      "finishedConceptKeys",
      "createdAt",
      "updatedAt",
      "userA",
      "userB",
      "games",
    ]);
    expect(modelFields(schema, "LostInTranslationGame")).toEqual([
      "id",
      "pairId",
      "messageId",
      "openPairId",
      "level",
      "round",
      "conceptKeys",
      "status",
      "createdAt",
      "updatedAt",
      "endedAt",
      "pair",
      "message",
    ]);
  });

  it("notifies only through the card message: no push, bell row or badge of its own", () => {
    const files = ["src/app/actions/lost-in-translation.ts", "src/lib/lost-in-translation-data.ts", "src/lib/lost-in-translation.ts"];
    for (const file of files) {
      expect(read(file), file).not.toMatch(/sendPush|sendFcm|pushActivity|notification\.create|notifyBadgeChange/);
    }
    // One afterMessageSent: the card message's own, when a game starts.
    expect(read("src/app/actions/lost-in-translation.ts").match(/await afterMessageSent\(/g)).toHaveLength(1);
  });
});

// The answers and every clue live in src/lib/lost-in-translation/ and must never reach a browser bundle: only the
// server half imports them, and only server code imports that.
describe("concepts stay on the server", () => {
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

  it("imports the concept modules only from the server half and each other", () => {
    const importers = files
      .filter(({ src }) => importsOf(src, /^@\/lib\/lost-in-translation\//))
      .map((f) => f.path)
      .filter((p) => !p.startsWith("src/lib/lost-in-translation/"));
    expect(importers).toEqual(["src/lib/lost-in-translation-data.ts"]);
  });

  it("imports the server half only from server code", () => {
    const importers = files.filter(({ src }) => importsOf(src, /^@\/lib\/lost-in-translation-data$/));
    expect(importers.map((f) => f.path).sort()).toEqual([
      "src/app/actions/blocks.ts",
      "src/app/actions/lost-in-translation.ts",
      "src/app/messages/[id]/page.tsx",
    ]);
    for (const f of importers) expect(f.src, f.path).not.toMatch(/^\s*["']use client["']/m);
    expect(read("src/app/actions/lost-in-translation.ts")).toMatch(/^"use server";/);
  });

  it("keeps the clues and answers out of the dictionaries the browser gets", () => {
    const dictionary = JSON.stringify(DICTIONARIES);
    for (const locale of SUPPORTED_LOCALES) {
      for (const concept of Object.values(LIT_TEXT[locale])) {
        for (const clue of [...concept.a, ...concept.b]) expect(dictionary, clue).not.toContain(clue);
      }
    }
  });
});
