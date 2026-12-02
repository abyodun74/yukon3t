// Cipher Quest: a Circle's members solve a chain of puzzles together over days. Each level has three clue shards and
// every member sees exactly one (questShardIndex), so nobody can solve a level alone; the shards have to be shared by
// talking in the Circle. Progress is shared per Circle (CircleQuestProgress), any member may answer, and a correct
// answer moves the whole Circle on. Nothing per person is stored or shown: no scores, no standings, no record of who
// solved a level.
//
// Pure and client-safe: the rules and the browser's view. The puzzles themselves (answers, every shard) live in the
// server-only src/lib/circle-quest/ modules, read by src/lib/circle-quest-data.ts and actions/circle-quest.ts only
// (circle-quest-server-only.test.ts enforces it).

/** A quest can start only with this many active members, so every one of the three shards has a holder. */
export const CIRCLE_QUEST_MIN_MEMBERS = 3;
/** Clue shards per level. */
export const CIRCLE_QUEST_SHARDS = 3;
/** Longest answer accepted as typed (before normalising). */
export const CIRCLE_QUEST_ANSWER_MAX = 64;

/**
 * Which shard (0-based) a member holds: their rank among the Circle's active members, ordered by when they joined and
 * then by user id, modulo the number of shards.
 */
export function questShardIndex(rank: number): number {
  return ((rank % CIRCLE_QUEST_SHARDS) + CIRCLE_QUEST_SHARDS) % CIRCLE_QUEST_SHARDS;
}

/** Whether a quest can be played (or started) with this many active members. Below it, a started quest is paused. */
export function questHasEnoughMembers(activeMembers: number): boolean {
  return activeMembers >= CIRCLE_QUEST_MIN_MEMBERS;
}

// Digits typed on Arabic or Devanagari keyboards count as the same digits.
const NATIVE_DIGIT_ZEROS = [0x0660, 0x06f0, 0x0966];

/**
 * An answer as it is compared: diacritics dropped, Arabic-Indic and Devanagari digits read as 0-9, capitals, and
 * nothing but A-Z and 0-9 kept (so spaces, dashes and punctuation never matter). Answers are language-neutral codes.
 */
export function normalizeQuestAnswer(raw: string): string {
  const digits = raw.normalize("NFKD").replace(/[٠-٩۰-۹०-९]/g, (ch) => {
    const code = ch.charCodeAt(0);
    const zero = NATIVE_DIGIT_ZEROS.find((z) => code >= z && code <= z + 9)!;
    return String(code - zero);
  });
  return digits
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

/** One line of the viewer's shard; `grid` lines are rows of a letter grid, shown in a fixed-width font. */
export type CircleQuestShardLine = { text: string; grid: boolean };

/** A level the Circle has solved, shown with its answer so later levels (the final one needs them) can use it. */
export type CircleQuestSolvedLevel = { level: number; title: string; answer: string };

/**
 * What the browser gets: the current level's story and only the viewer's own shard, never another shard or an
 * unsolved level's answer.
 */
export type CircleQuestView =
  | { state: "not_started"; questTitle: string; levelCount: number; activeMembers: number; canStart: boolean }
  | { state: "paused"; questTitle: string; level: number; levelCount: number; activeMembers: number }
  | {
      state: "active";
      questTitle: string;
      level: number;
      levelCount: number;
      levelTitle: string;
      story: string;
      shardNumber: number;
      shard: CircleQuestShardLine[];
      solved: CircleQuestSolvedLevel[];
    }
  | { state: "complete"; questTitle: string; levelCount: number; solved: CircleQuestSolvedLevel[] };

export type CircleQuestError =
  | "invalid"
  | "unavailable"
  | "rate_limited"
  | "not_enough_members"
  | "paused"
  | "not_started"
  | "stale";
