// SERVER-ONLY: "The Lighthouse Ledger", the first Cipher Quest (src/lib/circle-quest.ts), with every answer and every
// clue shard. Never import this from a client component or anything a client component imports: a browser must only
// ever see the one shard its viewer holds (circle-quest-server-only.test.ts enforces the importers).
//
// Each level is data: three shards, each a list of lines. A line is a wording key (worded per language in ./text/)
// plus language-neutral values (numbers, Latin-letter codes) and, for the lantern puzzle, a few words looked up per
// language. The puzzle logic only ever depends on those values, so every language plays the same puzzle, and
// lighthouse-ledger.test.ts solves every level from its three shards alone. Answers are stored normalised
// (normalizeQuestAnswer).

export type LedgerVocab = "north" | "east" | "south" | "west" | "red" | "green" | "blue" | "white";

export type LedgerLineKey =
  | "l1Cipher"
  | "l1Key"
  | "l1Method"
  | "l1Example"
  | "l2ClockwiseAfter"
  | "l2LanternColour"
  | "l2ColourHigher"
  | "l2Opposite"
  | "l2NotWindow"
  | "l2ColourOpposite"
  | "l2SumWindows"
  | "l2ColourWindow"
  | "l3Tile"
  | "l3Rule"
  | "l3Question"
  | "l3Hint"
  | "l4Start"
  | "l4Straight"
  | "l4TurnRight"
  | "l4TurnLeft"
  | "l4Continued"
  | "l4Grid"
  | "l4Bearings"
  | "l4Question"
  | "l5TopHalf"
  | "l5BottomHalf"
  | "l5Row"
  | "l5Start"
  | "l5Moves"
  | "l5Read"
  | "l5Decode";

export type LedgerValue = string | number | { vocab: LedgerVocab };
export type LedgerLine = { line: LedgerLineKey; values?: Record<string, LedgerValue> };
export type LedgerShard = readonly LedgerLine[];
export type LedgerLevel = { answer: string; shards: readonly [LedgerShard, LedgerShard, LedgerShard] };

/** The quest's wording in one language (./text/<locale>.ts). Placeholders are `{name}`, filled from a line's values. */
export type LedgerText = {
  title: string;
  levels: readonly [LedgerLevelText, LedgerLevelText, LedgerLevelText, LedgerLevelText, LedgerLevelText];
  lines: Record<LedgerLineKey, string>;
  vocab: Record<LedgerVocab, string>;
};
export type LedgerLevelText = { title: string; story: string };

/** Letters shown one by one ("F D Q J H"), so they read as a code in every script and direction. */
const spaced = (letters: string) => letters.split("").join(" ");
const v = (vocab: LedgerVocab) => ({ vocab });

// Level 1, a keyed shift cipher: the red letters, the key word and the method are in different shards.
const LEVEL_1: LedgerLevel = {
  answer: "LUMEN",
  shards: [
    [{ line: "l1Cipher", values: { letters: spaced("FDQJH") } }],
    [{ line: "l1Key", values: { key: spaced("TIDE") } }],
    [{ line: "l1Method" }, { line: "l1Example", values: { key: "C", plain: "X", cipher: "A" } }],
  ],
};

// Level 2, a logic grid: lanterns 1-4 in the north/east/south/west windows, each with its own oil colour. The eight
// clues are split so that any two shards still leave several answers; all three leave exactly one assignment.
const LEVEL_2: LedgerLevel = {
  answer: "3142",
  shards: [
    [
      { line: "l2ClockwiseAfter", values: { a: 3, b: 1 } },
      { line: "l2LanternColour", values: { n: 4, colour: v("red") } },
      { line: "l2ColourHigher", values: { colour1: v("blue"), colour2: v("white") } },
    ],
    [
      { line: "l2Opposite", values: { a: 1, b: 2 } },
      { line: "l2NotWindow", values: { n: 4, window: v("north") } },
      { line: "l2ColourOpposite", values: { colour1: v("blue"), colour2: v("red") } },
    ],
    [
      { line: "l2SumWindows", values: { window1: v("north"), window2: v("west"), total: 5 } },
      { line: "l2ColourWindow", values: { colour: v("white"), window: v("west") } },
    ],
  ],
};

// Level 3, a 3x3 tiled floor where every row, column and long diagonal shares one total: three tiles fix it, but they
// and the rule are spread over two shards, and only the third says which tile is the answer.
const LEVEL_3: LedgerLevel = {
  answer: "12",
  shards: [
    [
      { line: "l3Tile", values: { row: 1, column: 1, number: 22 } },
      { line: "l3Tile", values: { row: 3, column: 1, number: 14 } },
    ],
    [{ line: "l3Tile", values: { row: 1, column: 2, number: 9 } }, { line: "l3Rule" }],
    [{ line: "l3Question", values: { row: 3, column: 3 } }, { line: "l3Hint" }],
  ],
};

// Level 4, a walk on an 8x8 map by compass bearings and turns: the start and first half, the second half, and the map
// and bearing conventions with what the answer is (the one square the walk stands on twice, not where it ends).
const LEVEL_4: LedgerLevel = {
  answer: "B5",
  shards: [
    [
      { line: "l4Start", values: { cell: "B2", bearing: 0 } },
      { line: "l4Straight", values: { steps: 4 } },
      { line: "l4TurnRight", values: { degrees: 135, steps: 3 } },
      { line: "l4TurnLeft", values: { degrees: 90, steps: 3 } },
    ],
    [
      { line: "l4Continued" },
      { line: "l4TurnLeft", values: { degrees: 135, steps: 5 } },
      { line: "l4TurnLeft", values: { degrees: 45, steps: 1 } },
      { line: "l4TurnLeft", values: { degrees: 90, steps: 2 } },
    ],
    [{ line: "l4Grid" }, { line: "l4Bearings" }, { line: "l4Question", values: { example: "C7" } }],
  ],
};

// Level 5, the meta puzzle: a letter grid on the same map, split in two halves, walked from level 4's square by level
// 2's digits and level 3's number, then decoded with level 1's word as the key of level 1's cipher.
const LETTER_ROWS: Record<number, string> = {
  8: "OAHTKWEP",
  7: "MZRCIUBN",
  6: "SFLYQDGV",
  5: "XEJNPROT",
  4: "LKRWAMUC",
  3: "DIVOGHSE",
  2: "TNBXFLYA",
  1: "QGUJZCMK",
};
const row = (n: number): LedgerLine => ({ line: "l5Row", values: { row: n, letters: spaced(LETTER_ROWS[n]) } });

const LEVEL_5: LedgerLevel = {
  answer: "OMEGA",
  shards: [
    [{ line: "l5TopHalf" }, row(8), row(7), row(6), row(5), { line: "l5Decode" }],
    [{ line: "l5BottomHalf" }, row(4), row(3), row(2), row(1), { line: "l5Read" }],
    [{ line: "l5Start" }, { line: "l5Moves" }],
  ],
};

export const LIGHTHOUSE_LEDGER = {
  key: "lighthouse-ledger",
  levels: [LEVEL_1, LEVEL_2, LEVEL_3, LEVEL_4, LEVEL_5],
} as const satisfies { key: string; levels: readonly LedgerLevel[] };
