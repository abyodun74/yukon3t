import { describe, expect, it } from "vitest";
import { normalizeQuestAnswer } from "@/lib/circle-quest";
import {
  LIGHTHOUSE_LEDGER,
  type LedgerLine,
  type LedgerLineKey,
  type LedgerShard,
  type LedgerValue,
  type LedgerVocab,
} from "@/lib/circle-quest/lighthouse-ledger";
import { LEDGER_TEXT, renderLedgerLine } from "@/lib/circle-quest/text";
import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";

// Every level is solved here from nothing but its three shards' lines (wording key + values), the way a Circle has to:
// the solvers below never read an answer. Then: no single shard says its level's answer, no single shard (and, where
// it can be counted, no two shards) is enough, and the last level really needs the four answers before it.

const [L1, L2, L3, L4, L5] = LIGHTHOUSE_LEDGER.levels;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

const linesOf = (shards: readonly LedgerShard[]): LedgerLine[] => shards.flat();
const find = (lines: LedgerLine[], key: LedgerLineKey) => lines.filter((l) => l.line === key);
const value = (line: LedgerLine, name: string): LedgerValue => {
  const v = line.values?.[name];
  if (v === undefined) throw new Error(`${line.line} has no ${name}`);
  return v;
};
const num = (line: LedgerLine, name: string) => Number(value(line, name));
const str = (line: LedgerLine, name: string) => String(value(line, name));
const vocab = (line: LedgerLine, name: string) => (value(line, name) as { vocab: LedgerVocab }).vocab;
const letters = (spaced: string) => spaced.replace(/\s+/g, "");

// ---------- Level 1: keyed shift cipher ----------

/** Shifts each letter by its key letter's place (A = 1 … Z = 26), forward (+1) or back (-1), wrapping. */
function keyedShift(text: string, key: string, direction: 1 | -1): string {
  return [...text]
    .map((ch, i) => {
      const shift = ALPHABET.indexOf(key[i % key.length]) + 1;
      return ALPHABET[(((ALPHABET.indexOf(ch) + direction * shift) % 26) + 26) % 26];
    })
    .join("");
}

function solveLevel1(shards: readonly LedgerShard[]): string | null {
  const lines = linesOf(shards);
  const [cipher] = find(lines, "l1Cipher");
  const [key] = find(lines, "l1Key");
  const [method] = find(lines, "l1Method");
  if (!cipher || !key || !method) return null;
  const [example] = find(lines, "l1Example");
  // The worked example has to agree with the method as stated.
  if (example) expect(keyedShift(str(example, "plain"), str(example, "key"), 1)).toBe(str(example, "cipher"));
  return keyedShift(letters(str(cipher, "letters")), letters(str(key, "key")), -1);
}

// ---------- Level 2: logic grid ----------

const WINDOWS: LedgerVocab[] = ["north", "east", "south", "west"];
const COLOURS: LedgerVocab[] = ["red", "green", "blue", "white"];
type Assignment = { lantern: number[]; colour: LedgerVocab[] }; // index = window, clockwise from north

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((p) => [item, ...p]));
}

function holds(a: Assignment, line: LedgerLine): boolean {
  const at = (n: number) => a.lantern.indexOf(n);
  const colourAt = (c: LedgerVocab) => a.colour.indexOf(c);
  switch (line.line) {
    case "l2ClockwiseAfter":
      return at(num(line, "b")) === (at(num(line, "a")) + 1) % 4;
    case "l2LanternColour":
      return a.colour[at(num(line, "n"))] === vocab(line, "colour");
    case "l2ColourHigher":
      return a.lantern[colourAt(vocab(line, "colour1"))] > a.lantern[colourAt(vocab(line, "colour2"))];
    case "l2Opposite":
      return at(num(line, "b")) === (at(num(line, "a")) + 2) % 4;
    case "l2NotWindow":
      return at(num(line, "n")) !== WINDOWS.indexOf(vocab(line, "window"));
    case "l2ColourOpposite":
      return colourAt(vocab(line, "colour2")) === (colourAt(vocab(line, "colour1")) + 2) % 4;
    case "l2SumWindows":
      return (
        a.lantern[WINDOWS.indexOf(vocab(line, "window1"))] + a.lantern[WINDOWS.indexOf(vocab(line, "window2"))] ===
        num(line, "total")
      );
    case "l2ColourWindow":
      return colourAt(vocab(line, "colour")) === WINDOWS.indexOf(vocab(line, "window"));
    default:
      throw new Error(`not a lantern clue: ${line.line}`);
  }
}

/** Every distinct answer (lantern numbers north, east, south, west) the given shards allow. */
function level2Answers(shards: readonly LedgerShard[]): Set<string> {
  const clues = linesOf(shards);
  const answers = new Set<string>();
  for (const lantern of permutations([1, 2, 3, 4])) {
    for (const colour of permutations(COLOURS)) {
      if (clues.every((clue) => holds({ lantern, colour }, clue))) answers.add(lantern.join(""));
    }
  }
  return answers;
}

function fullLevel2Solutions(shards: readonly LedgerShard[]): number {
  const clues = linesOf(shards);
  let count = 0;
  for (const lantern of permutations([1, 2, 3, 4])) {
    for (const colour of permutations(COLOURS)) if (clues.every((clue) => holds({ lantern, colour }, clue))) count++;
  }
  return count;
}

// ---------- Level 3: the tiled floor (a 3x3 square with one shared total) ----------

/** Every floor of distinct whole numbers (searched in 0..60) matching the given tiles; with the rule only if stated. */
function level3Floors(shards: readonly LedgerShard[]): number[][][] {
  const lines = linesOf(shards);
  const tiles = find(lines, "l3Tile").map((l) => ({ r: num(l, "row") - 1, c: num(l, "column") - 1, n: num(l, "number") }));
  if (find(lines, "l3Rule").length === 0) return []; // without the rule there is nothing to solve with
  const floors: number[][][] = [];
  // Any such floor is e + (x, y) offsets: a=e+x, b=e-x-y, c=e+y, d=e-x+y, f=e+x-y, g=e-y, h=e+x+y, i=e-x.
  for (let e = 0; e <= 60; e++) {
    for (let x = -30; x <= 30; x++) {
      for (let y = -30; y <= 30; y++) {
        const floor = [
          [e + x, e - x - y, e + y],
          [e - x + y, e, e + x - y],
          [e - y, e + x + y, e - x],
        ];
        const flat = floor.flat();
        if (flat.some((n) => n < 0 || n > 60) || new Set(flat).size !== 9) continue;
        if (tiles.every((t) => floor[t.r][t.c] === t.n)) floors.push(floor);
      }
    }
  }
  return floors;
}

function isMagic(floor: number[][]): boolean {
  const total = floor[0][0] + floor[0][1] + floor[0][2];
  const sums = [
    ...floor.map((row) => row[0] + row[1] + row[2]),
    ...[0, 1, 2].map((c) => floor[0][c] + floor[1][c] + floor[2][c]),
    floor[0][0] + floor[1][1] + floor[2][2],
    floor[0][2] + floor[1][1] + floor[2][0],
  ];
  return sums.every((s) => s === total);
}

function solveLevel3(shards: readonly LedgerShard[]): string | null {
  const [question] = find(linesOf(shards), "l3Question");
  const floors = level3Floors(shards);
  if (!question || floors.length !== 1) return null;
  for (const floor of floors) expect(isMagic(floor)).toBe(true);
  return String(floors[0][num(question, "row") - 1][num(question, "column") - 1]);
}

// ---------- Level 4: the keeper's walk ----------

const STEP: Record<number, [number, number]> = {
  0: [0, 1],
  45: [1, 1],
  90: [1, 0],
  135: [1, -1],
  180: [0, -1],
  225: [-1, -1],
  270: [-1, 0],
  315: [-1, 1],
};
const cellName = (x: number, y: number) => `${"ABCDEFGH"[x]}${y + 1}`;

/** Every square the walk stands on, the tower's first, from the start line and the legs in shard order. */
function walk(shards: readonly LedgerShard[]): string[] {
  const lines = linesOf(shards);
  const [start] = find(lines, "l4Start");
  const startCell = str(start, "cell");
  let x = "ABCDEFGH".indexOf(startCell[0]);
  let y = Number(startCell.slice(1)) - 1;
  let heading = num(start, "bearing");
  const path = [cellName(x, y)];
  for (const line of lines) {
    let turn: number;
    if (line.line === "l4Straight") turn = 0;
    else if (line.line === "l4TurnRight") turn = num(line, "degrees");
    else if (line.line === "l4TurnLeft") turn = -num(line, "degrees");
    else continue;
    heading = (((heading + turn) % 360) + 360) % 360;
    for (let i = 0; i < num(line, "steps"); i++) {
      x += STEP[heading][0];
      y += STEP[heading][1];
      expect(x >= 0 && x < 8 && y >= 0 && y < 8, `the walk stays on the map (${x},${y})`).toBe(true);
      path.push(cellName(x, y));
    }
  }
  return path;
}

function solveLevel4(shards: readonly LedgerShard[]): string | null {
  const lines = linesOf(shards);
  if (!find(lines, "l4Start").length || !find(lines, "l4Question").length || !find(lines, "l4Bearings").length) {
    return null;
  }
  const path = walk(shards);
  const twice = [...new Set(path)].filter((cell) => path.filter((c) => c === cell).length > 1);
  return twice.length === 1 ? twice[0] : null;
}

// ---------- Level 5: the meta puzzle ----------

type Earlier = { l1: string; l2: string; l3: string; l4: string };

function solveLevel5(shards: readonly LedgerShard[], earlier: Earlier): string | null {
  const lines = linesOf(shards);
  if (!find(lines, "l5Start").length || !find(lines, "l5Moves").length || !find(lines, "l5Read").length) return null;
  if (!find(lines, "l5Decode").length) return null;
  const grid = new Map<number, string>(find(lines, "l5Row").map((l) => [num(l, "row"), letters(str(l, "letters"))]));
  if (grid.size !== 8) return null;
  let x = "ABCDEFGH".indexOf(earlier.l4[0]);
  let y = Number(earlier.l4.slice(1)) - 1;
  const moves: [number, number, number][] = [
    ...[...earlier.l2].map((d, i): [number, number, number] => [...([[0, 1], [1, 0], [0, -1], [-1, 0]][i] as [number, number]), Number(d)]),
    [0, 1, Number(earlier.l3)],
  ];
  let read = "";
  for (const [dx, dy, n] of moves) {
    x = (((x + dx * n) % 8) + 8) % 8;
    y = (((y + dy * n) % 8) + 8) % 8;
    read += grid.get(y + 1)![x];
  }
  return keyedShift(read, earlier.l1, -1);
}

// ---------- the tests ----------

const SOLVERS = [
  (s: readonly LedgerShard[]) => solveLevel1(s),
  (s: readonly LedgerShard[]) => {
    const answers = level2Answers(s);
    return answers.size === 1 ? [...answers][0] : null;
  },
  (s: readonly LedgerShard[]) => solveLevel3(s),
  (s: readonly LedgerShard[]) => solveLevel4(s),
  (s: readonly LedgerShard[]) => solveLevel5(s, { l1: L1.answer, l2: L2.answer, l3: L3.answer, l4: L4.answer }),
];

describe("The Lighthouse Ledger", () => {
  it("has five levels of three shards each, every answer stored normalised and language-neutral", () => {
    expect(LIGHTHOUSE_LEDGER.levels).toHaveLength(5);
    for (const level of LIGHTHOUSE_LEDGER.levels) {
      expect(level.shards).toHaveLength(3);
      for (const shard of level.shards) expect(shard.length).toBeGreaterThan(0);
      expect(level.answer).toMatch(/^[A-Z0-9]+$/);
      expect(normalizeQuestAnswer(level.answer)).toBe(level.answer);
    }
  });

  it.each([1, 2, 3, 4, 5])("solves level %i from its three shards to the stored answer", (n) => {
    const level = LIGHTHOUSE_LEDGER.levels[n - 1];
    expect(SOLVERS[n - 1](level.shards)).toBe(level.answer);
  });

  it.each([1, 2, 3, 4, 5])("can't solve level %i from any one shard", (n) => {
    const level = LIGHTHOUSE_LEDGER.levels[n - 1];
    for (const shard of level.shards) expect(SOLVERS[n - 1]([shard])).toBeNull();
  });

  it("can't solve level 1 without each of its shards: cipher, key and method are in different ones", () => {
    const [a, b, c] = L1.shards;
    for (const pair of [[a, b], [a, c], [b, c]]) expect(solveLevel1(pair)).toBeNull();
  });

  it("leaves level 2 open with any two shards (several answers), and exactly one assignment with all three", () => {
    const [a, b, c] = L2.shards;
    for (const pair of [[a, b], [a, c], [b, c]]) expect(level2Answers(pair).size).toBeGreaterThan(1);
    for (const one of [[a], [b], [c]]) expect(level2Answers(one).size).toBeGreaterThan(1);
    expect(fullLevel2Solutions(L2.shards)).toBe(1);
  });

  it("leaves level 3's floor open without the shard that holds the third tile and the rule, and says nothing without the question", () => {
    const [a, b, c] = L3.shards;
    expect(level3Floors([a, b]).length).toBe(1);
    expect(solveLevel3([a, b])).toBeNull(); // the whole floor, but no shard says which tile is the answer
    expect(level3Floors([b, c]).length).toBeGreaterThan(1);
    expect(solveLevel3([a, c])).toBeNull(); // no rule
  });

  it("needs every shard of level 4: the start, the second half of the walk and what the answer is", () => {
    const [a, b, c] = L4.shards;
    expect(solveLevel4([a, c])).toBeNull(); // the first half alone never comes back to a square
    expect(solveLevel4([a, b])).toBeNull();
    expect(solveLevel4([b, c])).toBeNull();
  });

  it("walks level 4 onto exactly one square twice (no more than twice), which is not where the walk ends", () => {
    const path = walk(L4.shards);
    const counts = new Map<string, number>();
    for (const cell of path) counts.set(cell, (counts.get(cell) ?? 0) + 1);
    expect([...counts].filter(([, n]) => n > 1)).toEqual([[L4.answer, 2]]);
    expect(path.at(-1)).not.toBe(L4.answer);
  });

  it("needs both halves of level 5's letter grid: the five squares it reads are in both", () => {
    const [a, b, c] = L5.shards;
    const earlier = { l1: L1.answer, l2: L2.answer, l3: L3.answer, l4: L4.answer };
    for (const pair of [[a, b], [a, c], [b, c]]) expect(solveLevel5(pair, earlier)).toBeNull();
  });

  it("makes the final level depend on every earlier answer", () => {
    const earlier = { l1: L1.answer, l2: L2.answer, l3: L3.answer, l4: L4.answer };
    expect(solveLevel5(L5.shards, earlier)).toBe(L5.answer);
    const changed: Earlier[] = [
      { ...earlier, l1: "LUMEO" },
      { ...earlier, l2: "3143" },
      { ...earlier, l3: "13" },
      { ...earlier, l4: "B6" },
    ];
    for (const wrong of changed) expect(solveLevel5(L5.shards, wrong)).not.toBe(L5.answer);
  });

  it.each(SUPPORTED_LOCALES)("never writes a level's answer in any one of its shards, in %s", (locale) => {
    const text = LEDGER_TEXT[locale];
    for (const level of LIGHTHOUSE_LEDGER.levels) {
      for (const shard of level.shards) {
        const rendered = shard.map((line) => renderLedgerLine(text, line));
        // Word by word (Latin codes and numbers stay whole tokens in every script), and each spaced letter code read
        // as one word.
        const tokens = rendered.flatMap((line) => line.split(/[^\p{L}\p{N}]+/u)).map(normalizeQuestAnswer);
        const codes = shard.flatMap((line) =>
          Object.values(line.values ?? {}).filter((v): v is string => typeof v === "string").map(letters),
        );
        for (const token of [...tokens, ...codes]) expect(token, `${locale}: ${rendered.join(" ")}`).not.toContain(level.answer);
      }
    }
  });

  it.each(SUPPORTED_LOCALES)("words every line, level and value in %s, keeping each line's placeholders", (locale) => {
    const text = LEDGER_TEXT[locale];
    const english = LEDGER_TEXT.en;
    expect(text.title.trim()).not.toBe("");
    for (const level of text.levels) {
      expect(level.title.trim()).not.toBe("");
      expect(level.story.trim()).not.toBe("");
    }
    const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    expect(Object.keys(text.lines).sort()).toEqual(Object.keys(english.lines).sort());
    for (const key of Object.keys(english.lines) as LedgerLineKey[]) {
      expect(placeholders(text.lines[key]), `${locale}.${key}`).toEqual(placeholders(english.lines[key]));
    }
    for (const level of LIGHTHOUSE_LEDGER.levels) {
      for (const line of level.shards.flat()) {
        expect(renderLedgerLine(text, line), `${locale}.${line.line}`).not.toMatch(/\{\w+\}/);
      }
    }
    // The final level's story names the Circle, like the product name everywhere else.
    expect(text.levels[4].story).toContain("Circle");
  });

  it("keeps codes and numbers in left-to-right isolates, so they read the same in Arabic", () => {
    const line = renderLedgerLine(LEDGER_TEXT.ar, L1.shards[0][0]);
    expect(line).toContain("\u2066F D Q J H\u2069");
  });
});
