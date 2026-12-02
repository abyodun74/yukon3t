// Level-unlock celebrations for the two cooperative games (Lost in Translation and Cipher Quest): a short "you unlocked
// level N together" message with confetti and synthesized applause (src/lib/applause.ts), client-only presentation
// (no database, no server action). The solo Games hub (/games) uses the same celebration for a difficulty level its
// server action reports as newly unlocked ("You've unlocked Intermediate", without "together"). Pure and
// client-safe: when to celebrate, the once-only guard and the confetti plan. The browser half is
// src/lib/level-celebration-store.ts (the one celebration on screen), src/lib/celebration-sound.ts (the applause) and
// src/components/level-celebration.tsx (what is drawn). Tests: level-celebration.test.ts.
//
// Rules:
// - Only a transition seen live celebrates: the game this screen was showing moved from playing to finished (Lost in
//   Translation) or the quest this screen was showing moved to a later level or to complete (Cipher Quest). A first
//   load of an already-finished state never does, and neither does switching to another game or Circle.
// - Once per unlock, per signed-in person: a seen marker per person, game scope and level, kept in localStorage (and in
//   memory when storage is unavailable), so a realtime refresh, a re-render, a reload or the card and the sheet both
//   seeing the same change celebrate it once.
// - Progress is shared, so the wording says "together": no scores, winners or races (the games' wording tests). In the
//   Games hub progress is personal, so it doesn't; it has no scores, winners or races either.

import { LIT_LEVELS, litNextLevel, type LitStatus } from "@/lib/lost-in-translation";
import type { CircleQuestView } from "@/lib/circle-quest";

/** A level opened for the players, or the last level / the whole quest finished. */
export type LevelCelebrationEvent = { kind: "unlocked"; level: number } | { kind: "complete" };

/**
 * Who celebrates: the two cooperative games, and the solo Games hub ("games", scope = the game's key, e.g. "sudoku";
 * the hub's level unlocks are decided by the server, src/app/actions/games.ts, and celebrated once per person, game and
 * difficulty level: Intermediate = level 2, Expert = level 3).
 */
export type CelebrationGame = "lit" | "quest" | "games";

/** How long the message stays before it goes by itself, ms (paused while pointed at or focused). */
export const LEVEL_CELEBRATION_SHOW_MS = 5500;
/** Confetti pieces (fewer on a low-end phone); none at all with reduced motion. */
export const LEVEL_CELEBRATION_CONFETTI = 36;
export const LEVEL_CELEBRATION_CONFETTI_LOW_END = 18;
/** The confetti's colours, bright on both themes (decorative only: no text sits on them). */
export const CONFETTI_COLORS = ["#ff5a5f", "#ffb400", "#00a699", "#3d7eff", "#b14cff", "#ff7ac6", "#34c759"] as const;

/** A Lost in Translation game as a card or the sheet last showed it. */
export type LitGameSnapshot = { id: string; status: LitStatus; level: number };

/**
 * Lost in Translation: the game shown moved from OPEN to COMPLETED. Finishing a level below the last opens the next one
 * (the pair's level only moves when its game finishes, and a pair's game is always at the pair's level); finishing the
 * last level is the "complete" variant (new games keep playing it).
 */
export function litLevelCelebration(prev: LitGameSnapshot | null, next: LitGameSnapshot): LevelCelebrationEvent | null {
  if (!prev || prev.id !== next.id) return null;
  if (prev.status !== "OPEN" || next.status !== "COMPLETED") return null;
  if (next.level >= LIT_LEVELS) return { kind: "complete" };
  return { kind: "unlocked", level: litNextLevel(next.level) };
}

function questLevel(view: CircleQuestView): number | null {
  return view.state === "active" || view.state === "paused" ? view.level : null;
}

/**
 * Cipher Quest: the quest shown (same Circle) moved on. From a level in play (or paused) to a later level: that level
 * was unlocked; to complete: the final level was solved. Starting the quest is not an unlock.
 */
export function questLevelCelebration(prev: CircleQuestView | null, next: CircleQuestView): LevelCelebrationEvent | null {
  if (!prev) return null;
  const before = questLevel(prev);
  if (before === null) return null;
  if (next.state === "complete") return { kind: "complete" };
  const after = questLevel(next);
  if (after !== null && after > before) return { kind: "unlocked", level: after };
  return null;
}

/** The seen marker of one celebration: per signed-in person, game, scope (the chat, the Circle or the hub game) and level. */
export function celebrationSeenKey(game: CelebrationGame, viewerId: string, scopeId: string, event: LevelCelebrationEvent): string {
  const what = event.kind === "complete" ? "complete" : `level-${event.level}`;
  return `yukon3t.levelCelebration:${game}:${viewerId}:${scopeId}:${what}`;
}

/** Storage as the guard uses it; every call may throw (private mode, blocked WebView, quota). */
export type SeenStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void };

/**
 * The once-only guard. `claim(key)` is true exactly once per key: remembered in memory at once (so two parts of the
 * page seeing the same change can't both celebrate) and in storage when it works (so a reload doesn't celebrate again).
 * A storage that throws or is missing never breaks it: it then only remembers until the page reloads.
 */
export function createCelebrationSeenGuard(storage: () => SeenStorage | null) {
  const seen = new Set<string>();
  return {
    claim(key: string): boolean {
      if (!key || seen.has(key)) return false;
      seen.add(key);
      let store: SeenStorage | null = null;
      try {
        store = storage();
      } catch {
        store = null;
      }
      if (!store) return true;
      try {
        if (store.getItem(key) === "1") return false;
      } catch {
        // Unreadable: celebrate, at most once more after a reload.
      }
      try {
        store.setItem(key, "1");
      } catch {
        // Not remembered across reloads on this device.
      }
      return true;
    },
  };
}

export type ConfettiPiece = {
  /** Horizontal start, % of the screen width. */
  leftPct: number;
  /** Sideways drift over the fall, px (negative = towards the start edge in LTR). */
  driftPx: number;
  /** Turns over the fall, degrees. */
  rotateDeg: number;
  delayMs: number;
  durationMs: number;
  sizePx: number;
  color: (typeof CONFETTI_COLORS)[number];
  shape: "strip" | "dot" | "spark";
};

/** A seeded confetti burst (mulberry32), so it is the same for a celebration however often it re-renders. */
export function confettiPlan(seed: number, count: number): ConfettiPiece[] {
  let a = seed >>> 0;
  const rand = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pieces: ConfettiPiece[] = [];
  for (let i = 0; i < Math.max(0, Math.floor(count)); i++) {
    const r = rand();
    pieces.push({
      // Spread evenly across the width, jittered inside each slot, so there are no clumps or gaps.
      leftPct: ((i + 0.15 + rand() * 0.7) / count) * 100,
      driftPx: (rand() - 0.5) * 120,
      rotateDeg: (rand() < 0.5 ? -1 : 1) * (240 + rand() * 480),
      delayMs: Math.round(rand() * 450),
      durationMs: Math.round(1900 + rand() * 1100),
      sizePx: Math.round(6 + rand() * 6),
      color: CONFETTI_COLORS[Math.floor(rand() * CONFETTI_COLORS.length) % CONFETTI_COLORS.length],
      shape: r < 0.55 ? "strip" : r < 0.85 ? "dot" : "spark",
    });
  }
  return pieces;
}
