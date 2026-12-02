import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONFETTI_COLORS,
  celebrationSeenKey,
  confettiPlan,
  createCelebrationSeenGuard,
  litLevelCelebration,
  questLevelCelebration,
  type SeenStorage,
} from "@/lib/level-celebration";
import { LIT_LEVELS } from "@/lib/lost-in-translation";
import type { CircleQuestView } from "@/lib/circle-quest";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";
import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

describe("Lost in Translation: when a level unlock celebrates", () => {
  const open = { id: "g1", status: "OPEN" as const, level: 2 };
  const done = { id: "g1", status: "COMPLETED" as const, level: 2 };

  it("celebrates the next level when the game it was showing finishes", () => {
    expect(litLevelCelebration(open, done)).toEqual({ kind: "unlocked", level: 3 });
    expect(litLevelCelebration({ ...open, level: 1 }, { ...done, level: 1 })).toEqual({ kind: "unlocked", level: 2 });
  });

  it("uses the complete variant when the last level is finished", () => {
    expect(litLevelCelebration({ ...open, level: LIT_LEVELS }, { ...done, level: LIT_LEVELS })).toEqual({ kind: "complete" });
  });

  it("never celebrates a state seen for the first time (a first load of an already finished game)", () => {
    expect(litLevelCelebration(null, done)).toBeNull();
  });

  it("never celebrates another game, a repeat of the same finished state, a solved round or an ended game", () => {
    expect(litLevelCelebration(open, { ...done, id: "g2" })).toBeNull();
    expect(litLevelCelebration(done, done)).toBeNull();
    expect(litLevelCelebration(open, open)).toBeNull();
    expect(litLevelCelebration(open, { ...open, status: "ENDED" })).toBeNull();
    expect(litLevelCelebration({ ...open, status: "ENDED" }, done)).toBeNull();
  });
});

describe("Cipher Quest: when a level unlock celebrates", () => {
  const active = (level: number): CircleQuestView => ({
    state: "active",
    questTitle: "Q",
    level,
    levelCount: 5,
    levelTitle: "L",
    story: "S",
    shardNumber: 1,
    shard: [],
    solved: [],
  });
  const paused = (level: number): CircleQuestView => ({ state: "paused", questTitle: "Q", level, levelCount: 5, activeMembers: 2 });
  const complete: CircleQuestView = { state: "complete", questTitle: "Q", levelCount: 5, solved: [] };
  const notStarted: CircleQuestView = { state: "not_started", questTitle: "Q", levelCount: 5, activeMembers: 3, canStart: true };

  it("celebrates the level the Circle moved on to while it was shown", () => {
    expect(questLevelCelebration(active(1), active(2))).toEqual({ kind: "unlocked", level: 2 });
    expect(questLevelCelebration(active(2), active(4))).toEqual({ kind: "unlocked", level: 4 });
    expect(questLevelCelebration(paused(2), active(3))).toEqual({ kind: "unlocked", level: 3 });
  });

  it("uses the complete variant when the final level is solved", () => {
    expect(questLevelCelebration(active(5), complete)).toEqual({ kind: "complete" });
    expect(questLevelCelebration(paused(5), complete)).toEqual({ kind: "complete" });
  });

  it("never celebrates a first load, starting the quest, pausing, resuming or a refresh of the same level", () => {
    expect(questLevelCelebration(null, active(3))).toBeNull();
    expect(questLevelCelebration(null, complete)).toBeNull();
    expect(questLevelCelebration(notStarted, active(1))).toBeNull();
    expect(questLevelCelebration(active(2), paused(2))).toBeNull();
    expect(questLevelCelebration(paused(2), active(2))).toBeNull();
    expect(questLevelCelebration(active(2), active(2))).toBeNull();
    expect(questLevelCelebration(complete, complete)).toBeNull();
  });
});

describe("once per person, scope and level", () => {
  function memoryStorage(): SeenStorage & { data: Map<string, string> } {
    const data = new Map<string, string>();
    return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
  }

  it("keys by game, person, scope and level", () => {
    const a = celebrationSeenKey("lit", "u1", "c1", { kind: "unlocked", level: 2 });
    expect(a).toBe("yukon3t.levelCelebration:lit:u1:c1:level-2");
    expect(celebrationSeenKey("lit", "u1", "c1", { kind: "complete" })).toBe("yukon3t.levelCelebration:lit:u1:c1:complete");
    expect(new Set([
      a,
      celebrationSeenKey("lit", "u2", "c1", { kind: "unlocked", level: 2 }),
      celebrationSeenKey("lit", "u1", "c2", { kind: "unlocked", level: 2 }),
      celebrationSeenKey("lit", "u1", "c1", { kind: "unlocked", level: 3 }),
      celebrationSeenKey("quest", "u1", "c1", { kind: "unlocked", level: 2 }),
    ]).size).toBe(5);
  });

  it("claims a key exactly once, and remembers it across a reload through storage", () => {
    const storage = memoryStorage();
    const guard = createCelebrationSeenGuard(() => storage);
    expect(guard.claim("k")).toBe(true);
    expect(guard.claim("k")).toBe(false);
    expect(storage.data.get("k")).toBe("1");
    // A reload: a new guard, the same storage.
    const afterReload = createCelebrationSeenGuard(() => storage);
    expect(afterReload.claim("k")).toBe(false);
    expect(afterReload.claim("other")).toBe(true);
    expect(guard.claim("")).toBe(false);
  });

  it("still celebrates once when storage is missing or throws, and never throws itself", () => {
    const missing = createCelebrationSeenGuard(() => null);
    expect(missing.claim("k")).toBe(true);
    expect(missing.claim("k")).toBe(false);

    const blocked = createCelebrationSeenGuard(() => {
      throw new Error("SecurityError");
    });
    expect(blocked.claim("k")).toBe(true);
    expect(blocked.claim("k")).toBe(false);

    const broken = createCelebrationSeenGuard(() => ({
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    }));
    expect(broken.claim("k")).toBe(true);
    expect(broken.claim("k")).toBe(false);
  });
});

describe("confetti", () => {
  it("is seeded, spread across the width and inside sane ranges", () => {
    const pieces = confettiPlan(123, 36);
    expect(pieces).toEqual(confettiPlan(123, 36));
    expect(pieces).not.toEqual(confettiPlan(124, 36));
    expect(pieces).toHaveLength(36);
    pieces.forEach((p, i) => {
      expect(p.leftPct).toBeGreaterThanOrEqual((i / 36) * 100);
      expect(p.leftPct).toBeLessThanOrEqual(((i + 1) / 36) * 100);
      expect(p.delayMs).toBeGreaterThanOrEqual(0);
      expect(p.delayMs + p.durationMs).toBeLessThanOrEqual(3500);
      expect(p.sizePx).toBeGreaterThanOrEqual(6);
      expect(p.sizePx).toBeLessThanOrEqual(12);
      expect(CONFETTI_COLORS).toContain(p.color);
    });
    expect(confettiPlan(1, 0)).toEqual([]);
  });
});

// Cooperative wording: the celebration says "together" and never ranks, scores or names a winner. The games' own
// tests scan every string of their areas (this block included) for competitive words in every language.
describe("celebration wording", () => {
  it.each(SUPPORTED_LOCALES)("%s has the celebration in both games, with their placeholders", (locale) => {
    const lit = DICTIONARIES[locale].lostInTranslation.celebration;
    const quest = DICTIONARIES[locale].circleQuest.celebration;
    for (const c of [lit, quest]) {
      for (const value of Object.values(c)) expect(value.trim().length).toBeGreaterThan(0);
      expect(c.mute).not.toBe(c.unmute);
    }
    expect(lit.unlocked).toContain("{level}");
    expect(lit.unlocked).toContain("{levelName}");
    expect(quest.unlocked).toContain("{level}");
    expect(quest.unlocked).toContain("{count}");
  });
});

describe("source guards", () => {
  const layer = read("src/components/level-celebration.tsx");
  const sound = read("src/lib/celebration-sound.ts");
  const applause = read("src/lib/applause.ts");

  it("is mounted once, for members, in the root layout", () => {
    const layout = read("src/app/layout.tsx");
    expect(layout.match(/<LevelCelebrationLayer \/>/g)).toHaveLength(1);
    expect(layout).toMatch(/\{member && <LevelCelebrationLayer \/>\}/);
  });

  it("draws through the overlay host on the toast layer, with a live region, never blocking input", () => {
    expect(layer).toMatch(/useOverlayZ\("toast"\)/);
    expect(layer).toMatch(/<OverlayPortal z=\{z\}>/);
    expect(layer).toMatch(/role="status" aria-live="polite"/);
    expect(layer).toMatch(/pointer-events-none fixed inset-0/);
    // Only the buttons take taps, and they are 44px.
    expect(layer.match(/pointer-events-auto/g)).toHaveLength(1);
    expect(layer.match(/h-11 w-11/g)).toHaveLength(2);
  });

  it("makes its sound in code only: no audio element, file or network", () => {
    for (const source of [sound, applause]) {
      const code = source.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
      expect(code).not.toMatch(/new Audio\(|<audio|\.(mp3|wav|ogg|m4a|aac)\b|fetch\(|decodeAudioData/);
    }
    expect(sound).toMatch(/renderApplause\(applausePlan\(seed\), sampleRate\)/);
  });

  it("is triggered by both games, and their answer forms unlock audio from the tap", () => {
    const lit = read("src/components/lost-in-translation.tsx");
    const quest = read("src/components/circle-quest-section.tsx");
    expect(lit).toMatch(/litLevelCelebration\(/);
    expect(quest).toMatch(/questLevelCelebration\(/);
    for (const source of [lit, quest]) {
      expect(source).toMatch(/celebrateLevel\(/);
      expect(source).toMatch(/event\.preventDefault\(\);\s*\/\/[^\n]*\n\s*unlockCelebrationSound\(\);/);
    }
  });
});
