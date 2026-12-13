// The browser half of the native background uploader's bearer token (server half: background-upload-token.ts,
// POST /api/uploads/background-token). A token names the clientRequestIds it may send, so the app keeps a small
// RESERVATION: whenever it is online in the foreground it mints a token for a few fresh ids, and newClientRequestId()
// hands those ids out. A post made OFFLINE therefore already has a key a token covers, which is what lets it be handed to
// the native uploader (and sent after the app is swiped away) without a network call. A post whose key no token covers
// (composers that tried online first, an expired reservation) gets a token for just that key and kind when online.
//
// Where tokens live: ONLY in the app's native private storage (the plugin's token store), loaded into memory for the
// page's life. They are never written to localStorage / IndexedDB, and without the native store there is no reservation
// at all (a browser or an older app never mints one). A token can create up to as many items as it has keys, of its
// kinds; it does not bind the content (see background-upload-token.ts for the residual risk). So a reservation is small
// (TOKEN_POOL_SIZE keys) and short (12 h, set by the server for `reserved`), and a per-item token names one key and one
// kind. Cleared at sign-out / account switch.
//
// Pure of the browser except through `deps`, so it is unit-tested.

import { setReservedRequestIdSource, newRandomId } from "@/lib/client-request-id";

export const TOKEN_POOL_SIZE = 8;
/** A reservation with fewer unused ids than this, or less life than TOKEN_MIN_LIFE_MS, is topped up. */
export const TOKEN_POOL_LOW = 3;
export const TOKEN_MIN_LIFE_MS = 4 * 60 * 60 * 1000;
/** A token this close to expiring is not handed to the native uploader (it would expire in the first retry). */
export const TOKEN_USABLE_MARGIN_MS = 60 * 60 * 1000;
/** A reserved token with less than this left is replaced by a per-item token when online (36 h life). */
export const TOKEN_PREFER_FRESH_MS = 6 * 60 * 60 * 1000;
export const TOKEN_KINDS = ["story", "muse", "collab", "post"] as const;
/** Generations kept. Oldest fully-spent ones go first; one a pending item may still depend on is never the first to go. */
const MAX_GENERATIONS = 12;
/** Least time between two reservation attempts, and the quiet time after a refusal. */
export const MIN_RESERVE_INTERVAL_MS = 60 * 1000;
export const BACKOFF_DEVICE_CHECK_MS = 15 * 60 * 1000;
export const BACKOFF_RATE_LIMITED_MS = 10 * 60 * 1000;
export const BACKOFF_ERROR_MS = 2 * 60 * 1000;

export type TokenKind = (typeof TOKEN_KINDS)[number];

type Generation = {
  userId: string;
  token: string;
  expiresAt: number;
  ids: string[];
  unused: string[];
  kinds: TokenKind[];
};

/** The native private token store (plugin getTokenStore / setTokenStore / clearTokenStore). */
export type TokenStore = {
  get(): Promise<string | null>;
  set(value: string): Promise<void>;
  clear(): Promise<void>;
};

export type TokenDeps = {
  fetchImpl: typeof fetch;
  /** null = no native store: no reservation is made and no token is kept. */
  store: TokenStore | null;
  now: () => number;
  isOnline: () => boolean;
};

export type MintAnswer = { ok: true; token: string; expiresAt: number } | { ok: false; code: string; retryAfterMs?: number };

export function createBackgroundTokens(deps: TokenDeps) {
  let mem: Generation[] = [];
  let loading: Promise<void> | null = null;
  let loaded = false;
  let inflight: Promise<void> | null = null;
  let nextAttemptAt = 0;

  function valid(g: unknown): g is Generation {
    const x = g as Generation | null;
    return !!x && typeof x.token === "string" && typeof x.userId === "string" && typeof x.expiresAt === "number" && Array.isArray(x.ids) && Array.isArray(x.unused) && Array.isArray(x.kinds);
  }

  /** Loads the saved reservation from the native store once. Never throws. */
  function init(): Promise<void> {
    if (loaded) return Promise.resolve();
    if (!loading) {
      loading = (async () => {
        try {
          const raw = deps.store ? await deps.store.get() : null;
          const parsed = raw ? (JSON.parse(raw) as unknown) : [];
          if (Array.isArray(parsed)) mem = [...parsed.filter(valid), ...mem];
        } catch {
          // an unreadable store counts as empty
        }
        loaded = true;
      })();
    }
    return loading;
  }

  /** Keys of items that still need their token (queued, not yet finished): their generations are never pruned. */
  let pinnedIds: ReadonlySet<string> = new Set();
  function setPinnedIds(ids: Iterable<string>): void {
    pinnedIds = new Set(ids);
  }

  function prune(): void {
    const now = deps.now();
    mem = mem.filter((g) => g.expiresAt > now);
    while (mem.length > MAX_GENERATIONS) {
      const needed = (g: Generation) => g.ids.some((id) => pinnedIds.has(id));
      let victim = mem.findIndex((g) => g.unused.length === 0 && !needed(g));
      if (victim < 0) victim = mem.findIndex((g) => !needed(g));
      if (victim < 0) break; // everything is still needed by a queued item: keep it all, expiry bounds it
      mem.splice(victim, 1);
    }
  }

  async function persist(): Promise<void> {
    if (!deps.store) return;
    try {
      prune();
      await deps.store.set(JSON.stringify(mem));
    } catch {
      // the native store failed: the reservation just does not survive a restart
    }
  }

  async function mint(ids: string[], kinds: readonly TokenKind[], reserved: boolean): Promise<MintAnswer> {
    try {
      const res = await deps.fetchImpl("/api/uploads/background-token", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "x-yk-upload": "1" },
        body: JSON.stringify({ requestIds: ids, kinds, reserved }),
      });
      const json = (await res.json().catch(() => null)) as { error?: string | null; token?: string; expiresAt?: number; retryAfterMs?: number } | null;
      if (res.ok && json && !json.error && typeof json.token === "string" && typeof json.expiresAt === "number") {
        return { ok: true, token: json.token, expiresAt: json.expiresAt };
      }
      return {
        ok: false,
        code: (json && typeof json.error === "string" && json.error) || `status_${res.status}`,
        retryAfterMs: json && typeof json.retryAfterMs === "number" ? json.retryAfterMs : undefined,
      };
    } catch {
      return { ok: false, code: "network" };
    }
  }

  /**
   * Tops up the reservation for this user (foreground, online). Single-flight (concurrent online / visibility / resume
   * events share one mint), at most one attempt a minute, and quiet for a while after a refusal (device check, limiter).
   * Needs the native store. Never throws.
   */
  function ensureReservation(userId: string): Promise<void> {
    if (!deps.store || !deps.isOnline()) return Promise.resolve();
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        await init();
        prune();
        const now = deps.now();
        const live = mem.filter((g) => g.userId === userId);
        if (live.some((g) => g.unused.length >= TOKEN_POOL_LOW && g.expiresAt - now >= TOKEN_MIN_LIFE_MS)) return;
        if (now < nextAttemptAt) return;
        nextAttemptAt = now + MIN_RESERVE_INTERVAL_MS;
        const ids = Array.from({ length: TOKEN_POOL_SIZE }, () => newRandomId());
        const answer = await mint(ids, TOKEN_KINDS, true);
        if (!answer.ok) {
          const wait = answer.code === "device_check" ? BACKOFF_DEVICE_CHECK_MS : answer.code === "rate_limited" ? Math.max(answer.retryAfterMs ?? 0, BACKOFF_RATE_LIMITED_MS) : BACKOFF_ERROR_MS;
          nextAttemptAt = deps.now() + wait;
          return;
        }
        mem.push({ userId, token: answer.token, expiresAt: answer.expiresAt, ids, unused: [...ids], kinds: [...TOKEN_KINDS] });
        await persist();
      } catch {
        // never throws
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  }

  /** The next reserved key for the signed-in user (one a token covers), or null. Synchronous: used by newClientRequestId. */
  function popReservedId(userId: string | null): string | null {
    if (!userId || !loaded) return null;
    const now = deps.now();
    for (let i = mem.length - 1; i >= 0; i--) {
      const g = mem[i];
      if (g.userId !== userId || g.expiresAt - now < TOKEN_USABLE_MARGIN_MS || g.unused.length === 0) continue;
      const id = g.unused.pop() as string;
      void persist();
      return id;
    }
    return null;
  }

  /**
   * A token that covers this key and kind, with enough life left. Uses a reserved token when one covers the key and has
   * plenty of life (or the device is offline); otherwise mints a per-item token (this key, this kind, 36 h) when online.
   * Null when neither is possible now.
   */
  async function tokenFor(userId: string, requestId: string, kind: TokenKind): Promise<{ token: string; expiresAt: number } | null> {
    if (!deps.store) return null;
    await init();
    const now = deps.now();
    const found = mem.find((g) => g.userId === userId && g.ids.includes(requestId) && g.kinds.includes(kind) && g.expiresAt - now >= TOKEN_USABLE_MARGIN_MS);
    const online = deps.isOnline();
    if (found && (found.expiresAt - now >= TOKEN_PREFER_FRESH_MS || !online)) return { token: found.token, expiresAt: found.expiresAt };
    if (online) {
      const answer = await mint([requestId], [kind], false);
      if (answer.ok) {
        mem.push({ userId, token: answer.token, expiresAt: answer.expiresAt, ids: [requestId], unused: [], kinds: [kind] });
        await persist();
        return { token: answer.token, expiresAt: answer.expiresAt };
      }
    }
    return found ? { token: found.token, expiresAt: found.expiresAt } : null;
  }

  /**
   * Forgets tokens. With a userId, only that user's generations go (a late clear for the previous member must not wipe a
   * generation the new member just minted); without one, everything.
   */
  function clear(userId?: string): void {
    nextAttemptAt = 0;
    if (userId === undefined) {
      mem = [];
      void deps.store?.clear().catch(() => {});
      return;
    }
    mem = mem.filter((g) => g.userId !== userId);
    void persist();
  }

  return { init, ensureReservation, popReservedId, tokenFor, clear, mint, setPinnedIds };
}

export type BackgroundTokens = ReturnType<typeof createBackgroundTokens>;

let shared: BackgroundTokens | null = null;
let sharedUser: string | null = null;

/** The page's one token store (the app's native private store). Registers the reserved-key source for newClientRequestId. */
export function getBackgroundTokens(realDeps: () => TokenDeps): BackgroundTokens {
  if (!shared) {
    shared = createBackgroundTokens(realDeps());
    setReservedRequestIdSource(() => (shared ? shared.popReservedId(sharedUser) : null));
  }
  return shared;
}

/** Which signed-in member the reserved keys belong to (null = none are handed out). */
export function setBackgroundTokenUser(userId: string | null): void {
  sharedUser = userId;
}
