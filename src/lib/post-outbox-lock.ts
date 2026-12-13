// "Only one tab sends" for the posting outbox (post-outbox.ts). A pass of the worker runs inside runExclusive(): another
// tab (or window, or the PWA next to a browser tab) that asks at the same time is told `ran: false` and tries again at
// its next wake, so two tabs never process the same item.
//
// - navigator.locks (every current browser and WebView) with ifAvailable: the browser releases it when the tab closes
//   or crashes, so a dead worker never blocks the others.
// - Without it, a localStorage lease: an owner token with an expiry, renewed while the pass runs and re-read after
//   writing, so a lost race is noticed. Not perfectly atomic (localStorage has no compare-and-set), which is why the
//   server's clientRequestId idempotency is the real guarantee; the lock only avoids doing the work twice.

import type { ExclusiveLock } from "@/lib/post-outbox";

export const OUTBOX_LOCK_NAME = "yukon3t-post-outbox";
export const OUTBOX_LEASE_KEY = "yukon3t:post-outbox-lease";
// Long, because a background tab's timers are throttled (Chrome: about once a minute after a few minutes hidden), so a
// heartbeat can come late; the heartbeat also checks ownership each beat and tells the worker if the lease was lost.
export const OUTBOX_LEASE_TTL_MS = 150_000;

type LockManagerLike = {
  request<T>(name: string, options: { ifAvailable: boolean }, callback: (lock: object | null) => Promise<T>): Promise<T>;
};

export function createWebLock(locks: LockManagerLike): ExclusiveLock {
  return {
    async runExclusive<T>(fn: (lost: AbortSignal, verify: () => boolean) => Promise<T>) {
      return locks.request(OUTBOX_LOCK_NAME, { ifAvailable: true }, async (lock) => {
        if (!lock) return { ran: false } as const;
        // navigator.locks is held by the browser until this callback ends: it can't be taken from under us.
        return { ran: true, value: await fn(new AbortController().signal, () => true) } as const;
      });
    },
  };
}

type LeaseStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function createLeaseLock(
  storage: LeaseStorage,
  options: {
    owner?: string;
    now?: () => number;
    ttlMs?: number;
    /** Wait after writing before the re-read that confirms we won. */
    settleMs?: number;
    sleep?: (ms: number) => Promise<void>;
    setInterval?: (fn: () => void, ms: number) => unknown;
    clearInterval?: (handle: unknown) => void;
  } = {},
): ExclusiveLock {
  const owner = options.owner ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const now = options.now ?? Date.now;
  const ttl = options.ttlMs ?? OUTBOX_LEASE_TTL_MS;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const setIv = options.setInterval ?? ((fn: () => void, ms: number) => setInterval(fn, ms));
  const clearIv = options.clearInterval ?? ((h: unknown) => clearInterval(h as ReturnType<typeof setInterval>));

  // localStorage that throws (blocked, private mode, quota) can never carry a lease. Then this tab is the only worker it
  // can know of: it uses the in-memory lock (single-tab safety) instead of refusing to run forever.
  let storageBlocked = false;
  const fallback = createMemoryLock();

  const read = (): { owner: string; until: number } | null => {
    let raw: string | null;
    try {
      raw = storage.getItem(OUTBOX_LEASE_KEY);
    } catch {
      storageBlocked = true;
      return null;
    }
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as { owner?: unknown; until?: unknown };
      return typeof parsed.owner === "string" && typeof parsed.until === "number" ? { owner: parsed.owner, until: parsed.until } : null;
    } catch {
      return null; // corrupt lease text: treated as no lease
    }
  };
  const write = () => {
    try {
      storage.setItem(OUTBOX_LEASE_KEY, JSON.stringify({ owner, until: now() + ttl }));
    } catch {
      storageBlocked = true;
    }
  };

  return {
    async runExclusive<T>(fn: (lost: AbortSignal, verify: () => boolean) => Promise<T>) {
      storageBlocked = false;
      const current = read();
      if (storageBlocked) return fallback.runExclusive(fn);
      if (current && current.owner !== owner && current.until > now()) return { ran: false } as const;
      write();
      if (storageBlocked) return fallback.runExclusive(fn);
      await sleep(options.settleMs ?? 50);
      const confirmed = read();
      if (storageBlocked) return fallback.runExclusive(fn);
      if (confirmed?.owner !== owner) return { ran: false } as const;
      const lostController = new AbortController();
      const ours = () => {
        const held = read();
        return !(held && held.owner !== owner);
      };
      const beat = () => {
        if (!ours()) {
          // Someone else holds the lease now (ours lapsed while this tab was throttled): stop, never renew over them.
          lostController.abort();
          return;
        }
        write();
      };
      const verify = () => {
        if (lostController.signal.aborted) return false;
        if (ours()) return true;
        lostController.abort();
        return false;
      };
      const heartbeat = setIv(beat, Math.max(1000, Math.floor(ttl / 5)));
      try {
        return { ran: true, value: await fn(lostController.signal, verify) } as const;
      } finally {
        clearIv(heartbeat);
        if (read()?.owner === owner) {
          try {
            storage.removeItem(OUTBOX_LEASE_KEY);
          } catch {
            // expires by itself
          }
        }
      }
    },
  };
}

/** A lock shared by everything in this process (tests: two engines contending). */
export function createMemoryLock(): ExclusiveLock {
  let held = false;
  return {
    async runExclusive<T>(fn: (lost: AbortSignal, verify: () => boolean) => Promise<T>) {
      if (held) return { ran: false } as const;
      held = true;
      try {
        return { ran: true, value: await fn(new AbortController().signal, () => true) } as const;
      } finally {
        held = false;
      }
    },
  };
}

/** The best lock this browser has. */
export function createBrowserLock(): ExclusiveLock {
  const locks = typeof navigator !== "undefined" ? (navigator as Navigator & { locks?: LockManagerLike }).locks : undefined;
  if (locks && typeof locks.request === "function") return createWebLock(locks);
  try {
    return createLeaseLock(window.localStorage);
  } catch {
    // No storage either (blocked): this tab is the only worker it can know of.
    return createMemoryLock();
  }
}
