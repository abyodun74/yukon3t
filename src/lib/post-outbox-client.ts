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
import { BackgroundUpload, backgroundUploadAvailable } from "@/lib/background-upload-native";
import { createNativeUploader } from "@/lib/post-outbox-native";
import { getBackgroundTokens as getSharedTokens, setBackgroundTokenUser, type TokenDeps } from "@/lib/background-token-client";
import { captureVideoFrameDetailed, resizeImageFile } from "@/lib/upload-client";
import { clearExplicitSignOut, userToCancelOnStart, userToCancelWhenNoMember } from "@/lib/native-upload-signout";

/** Fired on window when the native background uploader finished a post (the tray refreshes what shows it). */
export const NATIVE_POST_SENT_EVENT = "yukon3t:native-post-sent";

/** Reserved tokens live ONLY in the app's native private store (never localStorage / IndexedDB). */
function realTokenDeps(): TokenDeps {
  return {
    fetchImpl: (...args) => fetch(...args),
    store: backgroundUploadAvailable()
      ? {
          get: async () => (await BackgroundUpload.getTokenStore()).value ?? null,
          set: (value) => BackgroundUpload.setTokenStore({ value }),
          clear: () => BackgroundUpload.clearTokenStore(),
        }
      : null,
    now: () => Date.now(),
    isOnline: () => typeof navigator === "undefined" || navigator.onLine !== false,
  };
}

function getBackgroundTokens() {
  return getSharedTokens(realTokenDeps);
}

const LAST_USER_KEY = "yk-native-upload-user";

function readLastUser(): string | null {
  try {
    return localStorage.getItem(LAST_USER_KEY);
  } catch {
    return null;
  }
}

function writeLastUser(userId: string | null): void {
  try {
    if (userId) localStorage.setItem(LAST_USER_KEY, userId);
    else localStorage.removeItem(LAST_USER_KEY);
  } catch {
    // the id is only a hint for the next start
  }
}

/** Stops one user's native jobs, deletes the file copies and forgets the tokens. Never throws. */
async function cancelNativeFor(userId: string): Promise<void> {
  try {
    await BackgroundUpload.cancelForUser({ userId });
  } catch {
    // best effort: the server also revokes the tokens at sign-out
  }
  getBackgroundTokens().clear(userId); // only this member's tokens: a late clear must not wipe the next member's fresh ones
}

/**
 * Called when the app is up with NO signed-in member (after a short settle time, see NativeUploadSessionGuard): the person
 * signed out, so the last member's native jobs, copied files and tokens go. Safe to call repeatedly; does nothing when no
 * native uploader exists or no member was ever recorded.
 */
export async function nativeSessionEnded(): Promise<void> {
  if (!backgroundUploadAvailable()) return;
  // Only an EXPLICIT sign-out cancels. A lost or expired cookie leaves the jobs running: they carry their own bearer, and a
  // real sign-out anywhere revokes it server-side.
  const who = userToCancelWhenNoMember();
  if (!who) return;
  clearExplicitSignOut();
  writeLastUser(null);
  await cancelNativeFor(who);
}

/** The native background uploader, only inside the app build that carries the plugin. */
function nativeUploader() {
  if (!backgroundUploadAvailable()) return undefined;
  const tokens = getBackgroundTokens();
  return createNativeUploader({
    plugin: BackgroundUpload,
    origin: window.location.origin,
    tokenFor: tokens.tokenFor,
    captureFrame: (file) => captureVideoFrameDetailed(file),
    resizeImage: (file) => resizeImageFile(file),
    clearTokens: (userId) => tokens.clear(userId),
    available: backgroundUploadAvailable,
  });
}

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
      native: nativeUploader(),
      onNativeSent: () => {
        try {
          window.dispatchEvent(new Event(NATIVE_POST_SENT_EVENT));
        } catch {
          // nothing listens: the next navigation shows the post
        }
      },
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
  const native = backgroundUploadAvailable();
  if (native) {
    // A different member than the one the native side last worked for (sign-out, then another sign-in): their jobs,
    // files and tokens must not be used by this session.
    const last = readLastUser();
    const stale = userToCancelOnStart(userId, last);
    if (stale) {
      clearExplicitSignOut();
      void cancelNativeFor(stale);
    }
    writeLastUser(userId);
    setBackgroundTokenUser(userId);
  }
  void outbox.setUser(userId);
  // Which keys queued items still need their token for (so a token generation they depend on is never pruned).
  const pin = () => getBackgroundTokens().setPinnedIds(outbox.pendingRequestIds());
  const unsubscribePin = native ? outbox.subscribe(pin) : () => {};
  if (native) pin();
  // The native app keeps a small reservation of keys a background token covers (background-token-client.ts), so a post made
  // offline can be handed over without a network call. Foreground and online only.
  const reserve = () => {
    if (native) void getBackgroundTokens().init().then(() => getBackgroundTokens().ensureReservation(userId));
  };
  reserve();

  const onOnline = () => {
    reserve();
    outbox.wake({ resetBackoff: true });
  };
  const onVisible = () => {
    if (document.visibilityState === "visible") {
      reserve();
      void outbox.reconcileNative();
      outbox.wake();
    } else if (native) {
      // Leaving the front: whatever is still unsent goes to the native uploader so it keeps sending.
      void outbox.handOffWaiting({ background: true });
    }
  };
  window.addEventListener("online", onOnline);
  document.addEventListener("visibilitychange", onVisible);

  let cancelled = false;
  let removeResume: (() => void) | null = null;
  if (Capacitor.isNativePlatform()) {
    void import("@capacitor/app")
      .then(({ App }) =>
        App.addListener("resume", () => {
          reserve();
          void outbox.reconcileNative();
          outbox.wake({ resetBackoff: true });
        }),
      )
      .then((handle) => {
        if (cancelled) void handle.remove();
        else removeResume = () => void handle.remove();
      })
      .catch(() => {});
  }

  let removeNativeResult: (() => void) | null = null;
  if (native) {
    void BackgroundUpload.addListener("backgroundUploadResult", () => void outbox.reconcileNative())
      .then((handle) => {
        if (cancelled) void handle.remove();
        else removeNativeResult = () => void handle.remove();
      })
      .catch(() => {});
  }

  return () => {
    cancelled = true;
    unsubscribePin();
    removeNativeResult?.();
    if (native) setBackgroundTokenUser(null);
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
