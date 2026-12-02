"use client";

import { useSyncExternalStore } from "react";
import { applauseSeed } from "@/lib/applause";
import {
  playCelebrationApplause,
  readCelebrationSoundMuted,
  setCelebrationSoundMuted,
  stopCelebrationApplause,
  unlockCelebrationSound,
} from "@/lib/celebration-sound";
import { createCelebrationSeenGuard } from "@/lib/level-celebration";

// The one level celebration on screen (src/lib/level-celebration.ts), drawn by LevelCelebrationLayer
// (src/components/level-celebration.tsx, mounted once in the root layout for members). A game calls celebrateLevel when
// it sees a level unlock happen live; the once-only guard decides whether it is new. The game passes its own wording
// (its dictionary area), so this module has none.

export type LevelCelebrationRequest = {
  /** celebrationSeenKey(...): once per person, game scope and level. */
  key: string;
  locale: string;
  dir: "ltr" | "rtl";
  title: string;
  message: string;
  closeLabel: string;
  muteLabel: string;
  unmuteLabel: string;
};

export type LevelCelebrationShown = LevelCelebrationRequest & {
  /** Changes with every celebration (keys the confetti and the auto-dismiss timer). */
  id: number;
  /** The applause and confetti seed, from the key. */
  seed: number;
  /** The applause has started for this celebration (an unmute tap won't start it twice). */
  soundStarted: boolean;
};

const guard = createCelebrationSeenGuard(() => (typeof window === "undefined" ? null : window.localStorage));
let current: LevelCelebrationShown | null = null;
let counter = 0;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((listener) => listener());
}

/** Shows the celebration (and starts its applause) unless this unlock was already celebrated. Returns whether it shows. */
export function celebrateLevel(request: LevelCelebrationRequest): boolean {
  if (typeof window === "undefined") return false;
  if (!guard.claim(request.key)) return false;
  // A newer celebration replaces one still on screen (its applause restarts for the new one).
  stopCelebrationApplause();
  const seed = applauseSeed(request.key);
  counter += 1;
  current = { ...request, id: counter, seed, soundStarted: false };
  notify();
  // After the message is on its way to the screen: the applause is rendered on the main thread (a few tens of ms).
  if (playCelebrationApplause(seed) && current?.id === counter) {
    current = { ...current, soundStarted: true };
    notify();
  }
  return true;
}

/** Closes celebration `id` (its close button, or the timer) and stops its applause. */
export function dismissLevelCelebration(id: number) {
  if (!current || current.id !== id) return;
  current = null;
  stopCelebrationApplause();
  notify();
}

/** The celebration's sound button (a tap): mute stops the applause; unmute starts it if it hasn't played yet. */
export function toggleCelebrationSound() {
  if (!readCelebrationSoundMuted()) {
    setCelebrationSoundMuted(true);
    return;
  }
  setCelebrationSoundMuted(false);
  unlockCelebrationSound();
  if (current && !current.soundStarted) {
    const started = playCelebrationApplause(current.seed);
    if (started) {
      current = { ...current, soundStarted: true };
      notify();
    }
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The celebration on screen, or null (always null on the server). */
export function useLevelCelebration(): LevelCelebrationShown | null {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
}
