"use client";

// The browser half of the posting outbox (post-outbox.ts): one engine per page, wired to IndexedDB, the cross-tab lock,
// the real uploads and requests, and every reason to try again: the window's `online` event, the page coming to the
// front (visibilitychange), the native app resuming (Capacitor App "resume", the plumbing capacitor-bridge.tsx already
// uses), and start-up. Other tabs hear about changes through a BroadcastChannel.

import { useSyncExternalStore } from "react";
import { Capacitor } from "@capacitor/core";
import { PostOutbox, type EnqueueInput, type EnqueueResult, type OutboxView } from "@/lib/post-outbox";
import { createIdbStorage } from "@/lib/post-outbox-idb";
import { createBrowserLock } from "@/lib/post-outbox-lock";
import { executeOutboxItem } from "@/lib/post-outbox-exec";

const CHANNEL = "yukon3t-post-outbox";
const EMPTY: OutboxView = { items: [], processing: false, memoryOnlyPending: false, atRisk: false, droppedCount: 0 };

let engine: PostOutbox | null = null;
let channel: BroadcastChannel | null = null;

export function getPostOutbox(): PostOutbox {
  if (!engine) {
    try {
      channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL);
    } catch {
      channel = null;
    }
    engine = new PostOutbox({
      storage: createIdbStorage(),
      lock: createBrowserLock(),
      execute: (ctx) => executeOutboxItem(ctx),
      isOnline: () => navigator.onLine !== false,
      estimate: async () => {
        try {
          return typeof navigator !== "undefined" && navigator.storage?.estimate ? await navigator.storage.estimate() : null;
        } catch {
          return null;
        }
      },
      requestPersist: async () => {
        try {
          const storage = typeof navigator !== "undefined" ? navigator.storage : undefined;
          if (!storage?.persist) return null;
          if (storage.persisted && (await storage.persisted())) return true;
          return await storage.persist();
        } catch {
          return null;
        }
      },
      broadcast: () => {
        try {
          channel?.postMessage("changed");
        } catch {
          // the other tabs catch up at their next wake
        }
      },
    });
    const created = engine;
    if (channel) channel.onmessage = () => void created.refresh();
  }
  return engine;
}

/**
 * Starts the outbox for a signed-in user: rehydrates what is stored, sends what is due, and keeps waking on every
 * reason to try again. Returns the cleanup. Items of other users are left alone (pinned to their owner).
 */
export function startPostOutbox(userId: string): () => void {
  const outbox = getPostOutbox();
  void outbox.setUser(userId);

  const onOnline = () => outbox.wake({ resetBackoff: true });
  const onVisible = () => {
    if (document.visibilityState === "visible") outbox.wake();
  };
  window.addEventListener("online", onOnline);
  document.addEventListener("visibilitychange", onVisible);

  let cancelled = false;
  let removeResume: (() => void) | null = null;
  if (Capacitor.isNativePlatform()) {
    void import("@capacitor/app")
      .then(({ App }) => App.addListener("resume", () => outbox.wake({ resetBackoff: true })))
      .then((handle) => {
        if (cancelled) void handle.remove();
        else removeResume = () => void handle.remove();
      })
      .catch(() => {});
  }

  return () => {
    cancelled = true;
    window.removeEventListener("online", onOnline);
    document.removeEventListener("visibilitychange", onVisible);
    removeResume?.();
    outbox.stop();
    void outbox.setUser(null);
  };
}

export function usePostOutbox(): OutboxView {
  return useSyncExternalStore(
    (listener) => getPostOutbox().subscribe(listener),
    () => getPostOutbox().getSnapshot(),
    () => EMPTY,
  );
}

/** Saves a post for sending (and starts sending it). See PostOutbox.enqueue. */
export function sendLater(input: EnqueueInput): Promise<EnqueueResult> {
  return getPostOutbox().enqueue(input);
}

/** The browser's own word on connectivity: what decides "queue it" at the moment Share is pressed. */
export function isDeviceOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}
