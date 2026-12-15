"use client";

import { useCallback, useRef, useState } from "react";
import { stopBowlingSound } from "@/components/games/bowling-sound";
import { simulateRoll } from "@/lib/games/bowling/physics";
import { ROLL_HOOK_MAX } from "@/lib/games/bowling/roll";
import type { BowlingThrow } from "@/lib/games/bowling/game";
import type { BowlingPlayback } from "@/components/games/bowling-lane";

// The queue of throws to show on the lane (Games hub Phase 10), shared by solo and players-on-one-device. Each throw is
// already decided (game.ts); here it is simulated once more WITH its frames for the playback (the same pure function,
// so it shows exactly what was scored), then played one after another, each followed by its sentence in the live
// region. Under reduced motion, or after Skip, nothing plays and the sentences are announced at once. Cosmetic only.

export type QueuedThrow = { thrown: BowlingThrow; ballColor: string; text: string };

type Item = BowlingPlayback & { text: string };

export function useBowlingPlayback(announce: (text: string) => void) {
  const [queue, setQueueState] = useState<Item[]>([]);
  const current = useRef<Item[]>([]);
  const key = useRef(0);
  const setQueue = useCallback((next: Item[]) => {
    current.current = next;
    setQueueState(next);
  }, []);

  const enqueue = useCallback(
    (items: QueuedThrow[], reduced: boolean) => {
      if (items.length === 0) return;
      if (reduced) {
        announce(items.map((i) => i.text).join(" "));
        return;
      }
      const ready = items.map(({ thrown, ballColor, text }) => {
        const result = simulateRoll(thrown.before, thrown.released, true);
        key.current += 1;
        return { key: key.current, before: thrown.before, ballColor, frames: result.frames ?? [], falls: result.falls, hook: Math.min(1, Math.abs(thrown.released.h) / ROLL_HOOK_MAX), text };
      });
      setQueue([...current.current, ...ready]);
    },
    [announce, setQueue],
  );

  const onPlaybackDone = useCallback(
    (k: number) => {
      const q = current.current;
      if (q[0]?.key !== k) return;
      announce(q[0].text);
      setQueue(q.slice(1));
    },
    [announce, setQueue],
  );

  const skip = useCallback(() => {
    const q = current.current;
    if (q.length > 0) announce(q.map((i) => i.text).join(" "));
    stopBowlingSound();
    setQueue([]);
  }, [announce, setQueue]);

  const clear = useCallback(() => {
    stopBowlingSound();
    setQueue([]);
  }, [setQueue]);

  return { playback: (queue[0] ?? null) as BowlingPlayback | null, pending: queue.length, enqueue, onPlaybackDone, skip, clear };
}
