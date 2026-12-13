// The posting outbox: a post (Story, Muse, Feed/Circle post, Collab) the person asked to send is saved on the device
// first and sent by one worker, so pressing Share offline (or on a connection that keeps failing) is never lost and
// never blocked: it shows as "Posting..." and goes out by itself when the network is back, when the app comes to the
// front, after a restart and after the app was killed.
//
// This file is the pure core, free of React, IndexedDB and fetch (all injected), so every rule here is unit-tested with
// an in-memory storage: the item model, the state machine, the backoff, the per-user pinning, the age limit, the
// "one worker at a time" lock and the hand-off to an executor. The real wiring is post-outbox-client.ts; the real
// uploads and requests (reusing upload-client.ts and the Phase 1 submit functions with their clientRequestId
// idempotency) are post-outbox-exec.ts; the IndexedDB adapter is post-outbox-idb.ts.
//
// Rules:
//  - Idempotency: an item's clientRequestId is made once at enqueue (or handed in by the composer that already tried it
//    online) and sent with EVERY try, across retries, restarts and tabs. The server answers a key it already stored
//    with success, so a lost answer never makes a second post.
//  - Uploads that already finished are stored with the item (`result`), so a retry never uploads them again.
//  - Only real tries count as attempts: nothing is tried (and nothing counted) while the browser says it is offline.
//  - A connection-class failure ends the pass (the next item would meet the same wall); a failure that belongs to one
//    item (a refusal) parks that item as `failed` with its code and the pass goes on.
//  - Items belong to the user who made them; another account never sends them (they stay pinned until that user is back
//    or the age limit drops them).

import { backoffDelayMs } from "@/lib/fetch-retry";
import { newClientRequestId, newRandomId } from "@/lib/client-request-id";

export type OutboxKind = "story" | "muse" | "post" | "collab";
/** `failed` = parked: it needs the person (Retry or Discard). Done items are deleted, never listed. */
export type OutboxState = "queued" | "uploading" | "sending" | "failed";

export const OUTBOX_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Real tries (online, actually sent) before an item that keeps failing for connection reasons is parked. */
export const OUTBOX_MAX_ATTEMPTS = 10;
/** Most items one person may have waiting at once. */
export const OUTBOX_MAX_ITEMS = 30;
/** More media bytes than this in one item is kept in memory only (a video this large would not fit most quotas). */
export const OUTBOX_MAX_DURABLE_BYTES = 300 * 1024 * 1024;
export const OUTBOX_BACKOFF_BASE_MS = 5_000;
export const OUTBOX_BACKOFF_MAX_MS = 5 * 60_000;
/** While anything waits, look again at least this often (another tab may hold the lock; a timer may have been frozen). */
export const OUTBOX_POLL_MS = 30_000;
/** A network wake (online / resume) never makes an item due sooner than this after its last try (a flapping connection). */
export const OUTBOX_MIN_SPACING_MS = 5_000;
/** Videos from here up are checked against the free storage before they are saved (a clear "not enough space"). */
export const OUTBOX_ESTIMATE_FROM_BYTES = 20 * 1024 * 1024;
/** Durable items from here up are "at risk" when the browser refused to keep our storage (it may evict them). */
export const OUTBOX_AT_RISK_BYTES = 50 * 1024 * 1024;
/** presign_failed and stale_deployment retry for a long window: only one failure of THAT code in this many counts. */
export const OUTBOX_CAPPED_COUNT_EVERY = 4;
export const OUTBOX_PRESIGN_COUNT_EVERY = OUTBOX_CAPPED_COUNT_EVERY;
/** The browser is asked to keep our storage this long after a pass ends (never inside the Post tap). */
export const OUTBOX_PERSIST_DELAY_MS = 2_000;

/** One file that must reach storage before the post is created, and what it became. */
export type OutboxUpload = {
  id: string;
  /** What the executor does with the result (image / video / thumb / audio / media ...). */
  role: string;
  /** The upload kind of upload-client.ts (post-image, story-video, muse-video, video-thumb ...). */
  uploadKind: string;
  name: string;
  type: string;
  size: number;
  /** A video's still frame is made on the device from that sibling upload's file instead of being stored itself. */
  deriveFrameOf?: string;
  /** True when this item holds the file's bytes (so it can be uploaded again); false for one that was already uploaded. */
  hasBytes: boolean;
  /** Set once the file reached storage: never uploaded again. */
  result?: { url: string; key?: string };
};

export type OutboxItem = {
  id: string;
  userId: string;
  kind: OutboxKind;
  /** Where it goes, for the tray: "story", "muse", "feed", "circle", "collab". */
  destination: string;
  /** A short piece of the text, for the tray only. */
  label: string;
  clientRequestId: string;
  /** Every non-file form entry, in order (multi-value entries repeat). */
  fields: [string, string][];
  uploads: OutboxUpload[];
  state: OutboxState;
  /** Tries that failed for a reason that is NOT the connection's fault (these count toward the cap). */
  attempts: number;
  /** Failed tries of any kind: drives the backoff only (a bad connection never parks a post). */
  retries?: number;
  /** Failures so far per capped code (presign_failed, stale_deployment): every Nth one counts toward the cap. Missing = 0. */
  capCounts?: Record<string, number>;
  /** When the last try started (spaces out network wakes). */
  lastTryAt?: number;
  createdAt: number;
  updatedAt: number;
  nextAttemptAt: number;
  /** The last failure's code (a transient one while `queued`, the reason while `failed`). */
  errorCode?: string;
  /** In IndexedDB (survives a restart) or only in this tab's memory. */
  durable: boolean;
  /**
   * Set while the native background uploader owns the item (it keeps sending after the app is closed): this worker
   * leaves it alone. The bytes stay here until the native result is reconciled, so a failure or a cancel loses nothing.
   */
  handedOffAt?: number;
};

/** What storage must do. Blobs are written together with their item and read back one by one. */
export interface OutboxStorage {
  /** Whether what it keeps survives a restart (false for the in-memory one). */
  readonly durable: boolean;
  list(): Promise<OutboxItem[]>;
  /** Writes the item and its blobs atomically; throws (QuotaExceededError ...) when it cannot. */
  put(item: OutboxItem, blobs: Record<string, Blob>): Promise<void>;
  /** Updates an item that still exists; a deleted one is NOT brought back. */
  update(item: OutboxItem): Promise<void>;
  getBlob(itemId: string, uploadId: string): Promise<Blob | null>;
  remove(itemId: string): Promise<void>;
}

/** Runs `fn` only if this tab may be the one worker right now (navigator.locks, or a localStorage lease). */
export interface ExclusiveLock {
  /** `lost` aborts if the lock stopped being ours while `fn` ran (a localStorage lease taken over): stop at once. */
  runExclusive<T>(fn: (lost: AbortSignal, verify: () => boolean) => Promise<T>): Promise<{ ran: true; value: T } | { ran: false }>;
}

export type ExecuteResult =
  | { type: "ok" }
  /** Worth another try later (connection, server, limiter): same item, same key. */
  | { type: "retry"; code: string }
  /** A refusal or an unreadable file: waits for the person. */
  | { type: "hard"; code: string };

export type ExecuteContext = {
  item: OutboxItem;
  /** The stored file of an upload, as a File (null if it is gone). */
  getFile(uploadId: string): Promise<File | null>;
  /** Persists an upload's result so a later try skips it. */
  saveUpload(uploadId: string, result: { url: string; key?: string }): Promise<void>;
  /** Display only: "uploading" while files go up, "sending" while the post itself is created. */
  setPhase(phase: "uploading" | "sending"): void;
  signal: AbortSignal;
};

/** What the native background uploader reported for one job. `code` is set when it did not send the post. */
export type NativeResult = { id: string; ok: boolean; code?: string };

/**
 * The native background uploader (Android WorkManager / iOS background URLSession), as the engine sees it. Absent in
 * browsers and in builds without the plugin: the outbox then behaves exactly as before. See post-outbox-native.ts.
 */
export interface NativeUploader {
  isAvailable(): boolean;
  /** "ok": native owns it now. "later": no token / not possible right now, the web keeps it. "unreadable": a file is gone. */
  handOff(item: OutboxItem, getFile: (uploadId: string) => Promise<File | null>): Promise<"ok" | "later" | "unreadable">;
  cancel(id: string): Promise<void>;
  /** Stops every job of this user and deletes the copied files (sign-out, account switch). */
  cancelForUser(userId: string): Promise<void>;
  /** Finished jobs of this user. Kept natively until ack() says they were applied. */
  drain(userId: string): Promise<NativeResult[]>;
  /** Tells the native side these results were applied (or deliberately ignored): it forgets them. */
  ack(ids: string[]): Promise<void>;
  /** Ids still queued natively for this user, or null when unknown. */
  active(userId: string): Promise<string[] | null>;
  /** Restarts waiting jobs now (the OS backoff can be hours). */
  kick(): Promise<void>;
}

/** Native results the web takes back into its own queue instead of parking: its session may still be good. */
const NATIVE_BACK_TO_WEB = new Set(["unauthorized", "forbidden", "stale_deployment", "token_expired", "cancelled"]);

export type EnqueueUpload = {
  id?: string;
  role: string;
  uploadKind: string;
  /** The bytes to keep (a File or Blob). Omit when `result` is given (already uploaded) or `deriveFrameOf` is set. */
  file?: Blob;
  name?: string;
  type?: string;
  deriveFrameOf?: string;
  result?: { url: string; key?: string };
};

export type EnqueueInput = {
  kind: OutboxKind;
  destination: string;
  label?: string;
  fields: [string, string][];
  uploads?: EnqueueUpload[];
  /** The key an earlier online try used, so a try that was already sent can never become a second post. */
  clientRequestId?: string;
};

export type EnqueueResult =
  | {
      ok: true;
      id: string;
      /** False: kept in memory only (no IndexedDB, quota, or too large), so it sends only while the app stays open. */
      durable: boolean;
      memoryReason?: "unavailable" | "quota" | "too_large";
    }
  | { ok: false; code: "signed_out" | "limit" | "file_unreadable" };

export type OutboxViewItem = {
  id: string;
  kind: OutboxKind;
  destination: string;
  label: string;
  state: OutboxState;
  errorCode: string | null;
  attempts: number;
  durable: boolean;
  createdAt: number;
  /** The native uploader has it: it keeps sending in the background. */
  handedOff: boolean;
};

export type OutboxView = {
  items: OutboxViewItem[];
  /** True while this tab's worker is running an item. */
  processing: boolean;
  /** Something unsent only exists in this tab's memory (a reload would lose it). */
  memoryOnlyPending: boolean;
  /** The browser refused to keep our storage AND a large file is only saved there: it could be evicted. */
  atRisk: boolean;
  /** Items dropped for age since the last dismissal. */
  droppedCount: number;
};

const EMPTY_VIEW: OutboxView = { items: [], processing: false, memoryOnlyPending: false, atRisk: false, droppedCount: 0 };

// --- Classification ------------------------------------------------------------------------------------------------

const RETRY_CODES = new Set([
  "network",
  "timeout",
  "server_error",
  "rate_limited",
  "offline",
  "upload_timeout",
  "storage_unavailable",
  "presign_failed",
  "stale_deployment",
  "aborted",
]);

/** A failure another try later may fix as it is (the connection, our servers, a limiter, a build behind). */
export function isRetryableCode(code: string): boolean {
  return RETRY_CODES.has(code);
}

/**
 * A failure that should send a post to the outbox instead of showing an error: the connection or the server was
 * unavailable. Not a stale build (the person reloads) and not a refusal.
 */
export function isQueueableCode(code: string): boolean {
  return isRetryableCode(code) && code !== "stale_deployment" && code !== "aborted";
}

/**
 * Failures that are the connection's (or our server's) fault, not the post's: they never use up the attempt cap, the
 * item keeps retrying with a capped backoff until it is sent or the 7-day limit drops it.
 */
const CONNECTION_CODES = new Set(["network", "timeout", "server_error", "rate_limited", "offline", "upload_timeout", "storage_unavailable"]);

export function isConnectionCode(code: string): boolean {
  return CONNECTION_CODES.has(code);
}

/**
 * Whether a failed (retryable) try uses one of the post's attempts. The connection's failures never do; neither do
 * `stale_deployment` (the build is behind: the reload prompt is the cure, not parking) and `aborted` (we stopped it
 * ourselves). `presign_failed` and `stale_deployment` retry for hours but do park: every OUTBOX_CAPPED_COUNT_EVERY-th
 * failure OF THAT CODE counts (`codeFailures` is this item's own count of them, so other failures in between do not
 * change which ones count).
 */
export function retryCountsTowardCap(code: string, codeFailures: number): boolean {
  if (isConnectionCode(code) || code === "aborted") return false;
  if (CAPPED_RETRY_CODES.has(code)) return codeFailures % OUTBOX_CAPPED_COUNT_EVERY === 0;
  return true;
}

const CAPPED_RETRY_CODES = new Set(["presign_failed", "stale_deployment"]);

/** After one of these the next item would meet the same wall, so the pass ends. */
const WALL_CODES = new Set(["network", "offline", "timeout", "upload_timeout", "rate_limited", "stale_deployment", "aborted"]);

/** After a failure with these codes the item's finished uploads are still good; after the others re-upload. */
const KEEP_UPLOAD_CODES = new Set([...RETRY_CODES, "unauthorized", "forbidden"]);

export function outboxBackoffMs(attempts: number, random: () => number = Math.random): number {
  return backoffDelayMs(attempts, { baseMs: OUTBOX_BACKOFF_BASE_MS, maxMs: OUTBOX_BACKOFF_MAX_MS, random });
}

/** A short excerpt of a post's text for the tray (one line, no newlines, capped). */
export function outboxLabel(text: string | null | undefined, max = 60): string {
  const flat = (text ?? "").replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

// --- Memory storage (the fallback, and the one the tests use) ------------------------------------------------------

export function createMemoryStorage(): OutboxStorage & { readonly size: number } {
  const items = new Map<string, OutboxItem>();
  const blobs = new Map<string, Blob>();
  const key = (itemId: string, uploadId: string) => `${itemId}\u0000${uploadId}`;
  return {
    durable: false,
    get size() {
      return items.size;
    },
    async list() {
      return [...items.values()].map((i) => structuredCloneItem(i));
    },
    async put(item, itemBlobs) {
      items.set(item.id, structuredCloneItem(item));
      for (const [uploadId, blob] of Object.entries(itemBlobs)) blobs.set(key(item.id, uploadId), blob);
    },
    async update(item) {
      if (items.has(item.id)) items.set(item.id, structuredCloneItem(item));
    },
    async getBlob(itemId, uploadId) {
      return blobs.get(key(itemId, uploadId)) ?? null;
    },
    async remove(itemId) {
      items.delete(itemId);
      for (const k of [...blobs.keys()]) if (k.startsWith(`${itemId}\u0000`)) blobs.delete(k);
    },
  };
}

function structuredCloneItem(item: OutboxItem): OutboxItem {
  return {
    ...item,
    fields: item.fields.map(([k, v]) => [k, v] as [string, string]),
    uploads: item.uploads.map((u) => ({ ...u, result: u.result ? { ...u.result } : undefined })),
  };
}

// --- The engine -----------------------------------------------------------------------------------------------------

export type OutboxDeps = {
  /** Where items live; `null` when IndexedDB is unavailable (then only memory is used). */
  storage: OutboxStorage | null;
  lock: ExclusiveLock;
  execute: (ctx: ExecuteContext) => Promise<ExecuteResult>;
  isOnline: () => boolean;
  now?: () => number;
  random?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  /** Free space of the origin's storage (navigator.storage.estimate), or null when unknown. */
  estimate?: () => Promise<{ quota?: number; usage?: number } | null>;
  /** Asks the browser to keep this origin's data (navigator.storage.persist). true granted, false denied, null unknown. */
  requestPersist?: () => Promise<boolean | null>;
  /** Tell the other tabs something changed (BroadcastChannel). */
  broadcast?: () => void;
  makeId?: () => string;
  /** The native background uploader, when the app has one (Android build with the plugin). */
  native?: NativeUploader;
  /** A native result said a post was sent (the page refreshes what shows it). */
  onNativeSent?: () => void;
};

type Listener = () => void;

export class PostOutbox {
  private readonly deps: OutboxDeps;
  private readonly memory = createMemoryStorage();
  private items: OutboxItem[] = [];
  private userId: string | null = null;
  private running = false;
  private rerun = false;
  private activeId: string | null = null;
  private activeAbort: AbortController | null = null;
  /** Why the running item was aborted from outside ("user" = the signed-in account changed). */
  private abortReason: "user" | "lock" | "handoff" | null = null;
  /** The last pass could not take the lock (another tab is sending): wait for a slow poll, never a tight loop. */
  private lockBusy = false;
  /** The browser said no to navigator.storage.persist(): large saved files could be evicted under pressure. */
  private persistDenied = false;
  private persistAsked = false;
  /** What this tab last wrote for each item: a lost-lock requeue only writes while storage still says exactly this. */
  private lastWritten = new Map<string, { state: OutboxState; updatedAt: number; attempts: number }>();
  /** This tab's writes still on their way to storage, per item (in order): a comparison waits for them. */
  private writes = new Map<string, Promise<void>>();
  private persistTimer: unknown = null;
  /** Re-reads whether this tab still holds the lock (a lease can lapse in a throttled tab); aborts the try if not. */
  private verifyLock: (() => boolean) | null = null;
  private timer: unknown = null;
  private droppedCount = 0;
  private listeners = new Set<Listener>();
  private view: OutboxView = EMPTY_VIEW;
  private idle: Promise<void> = Promise.resolve();

  constructor(deps: OutboxDeps) {
    this.deps = deps;
  }

  // --- Public API -------------------------------------------------------------------------------------------------

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): OutboxView => this.view;

  /** The clientRequestIds of items still to be sent (their native token generations must not be pruned). */
  pendingRequestIds(): string[] {
    return this.items.filter((i) => i.state !== "failed").map((i) => i.clientRequestId);
  }

  /** Resolves when the running pass (if any) has finished. For tests and shutdown. */
  whenIdle(): Promise<void> {
    return this.idle;
  }

  /** Signs a user in (or out with null): items of anyone else are pinned and left alone. Starts a pass. */
  async setUser(userId: string | null): Promise<void> {
    if (userId !== this.userId && this.activeAbort) {
      // The running item belongs to the previous account: stop it before it can use the new account's session.
      this.abortReason = "user";
      this.activeAbort.abort();
    }
    const previous = this.userId;
    this.userId = userId;
    await this.reload();
    if (previous && userId && previous !== userId && this.deps.native?.isAvailable()) {
      // Another account signed in directly: the native uploader stops the previous user's jobs and deletes its copies of
      // their files; their items go back to being plain queued items of the outbox, pinned to their owner. A plain
      // sign-out / unmount (userId null) does NOT cancel here (a Strict-Mode double mount or a brief missing member must
      // not kill background sends): post-outbox-client.ts cancels on a real sign-out (nativeSessionEnded) or on the next
      // start under a different user.
      await this.deps.native.cancelForUser(previous).catch(() => {});
      for (const item of this.items) {
        if (item.userId === previous && item.handedOffAt) {
          item.handedOffAt = undefined;
          await this.save(item);
        }
      }
    }
    this.publish();
    if (userId && this.items.some((i) => i.userId === userId)) void this.askPersistence();
    if (userId) {
      await this.reconcileNative();
      this.wake({ resetBackoff: true });
    }
  }

  /**
   * Saves a post to the device and starts sending it. Resolves once it is saved (never once it is sent). Falls back to
   * memory, and says so, when IndexedDB is unavailable, full or the item is too large; never loses an item silently.
   */
  async enqueue(input: EnqueueInput): Promise<EnqueueResult> {
    const userId = this.userId;
    if (!userId) return { ok: false, code: "signed_out" };
    const pending = this.items.filter((i) => i.userId === userId).length;
    if (pending >= OUTBOX_MAX_ITEMS) return { ok: false, code: "limit" };

    const now = this.now();
    const id = (this.deps.makeId ?? newRandomId)();
    const blobs: Record<string, Blob> = {};
    const uploads: OutboxUpload[] = [];
    let bytes = 0;
    // A video that already reached storage still needs its bytes when its poster frame did not: the frame is made from them.
    const parentsNeeded = new Set(
      (input.uploads ?? []).filter((u) => u.deriveFrameOf && !u.result).map((u) => u.deriveFrameOf as string),
    );
    for (const u of input.uploads ?? []) {
      const uploadId = u.id ?? `u${uploads.length}`;
      const upload: OutboxUpload = {
        id: uploadId,
        role: u.role,
        uploadKind: u.uploadKind,
        name: u.name ?? (u.file as File | undefined)?.name ?? "file",
        type: u.type ?? u.file?.type ?? "",
        size: u.file?.size ?? 0,
        deriveFrameOf: u.deriveFrameOf,
        hasBytes: false,
        result: u.result,
      };
      // A video's frame is derived from its sibling's file, and an upload that already has its result needs no bytes.
      if (u.file && !u.deriveFrameOf && (!u.result || parentsNeeded.has(uploadId))) {
        blobs[uploadId] = u.file;
        upload.hasBytes = true;
        bytes += u.file.size;
      }
      uploads.push(upload);
    }
    const item: OutboxItem = {
      id,
      userId,
      kind: input.kind,
      destination: input.destination,
      label: outboxLabel(input.label),
      clientRequestId: input.clientRequestId ?? newClientRequestId(),
      fields: input.fields.map(([k, v]) => [k, v] as [string, string]),
      uploads,
      state: "queued",
      attempts: 0,
      createdAt: now,
      updatedAt: now,
      nextAttemptAt: 0,
      durable: false,
    };

    let memoryReason: "unavailable" | "quota" | "too_large" | undefined;
    const primary = this.deps.storage;
    if (!primary) memoryReason = "unavailable";
    else if (bytes > OUTBOX_MAX_DURABLE_BYTES) memoryReason = "too_large";
    else if (bytes >= OUTBOX_ESTIMATE_FROM_BYTES && (await this.notEnoughSpaceFor(bytes))) memoryReason = "quota";
    else {
      try {
        // Reading the bytes (inside the storage adapter) is what proves the file is still readable; a file that is
        // already gone must not be queued as if it were saved.
        await primary.put({ ...item, durable: true }, blobs);
        item.durable = true;
      } catch (error) {
        if (isUnreadableFileError(error)) return { ok: false, code: "file_unreadable" };
        memoryReason = isQuotaError(error) ? "quota" : "unavailable";
      }
    }
    if (!item.durable) {
      await this.memory.put(item, blobs);
    }
    // A pass may have re-read storage between the write and here and already hold it.
    if (!this.items.some((i) => i.id === item.id)) this.items.push(item);
    this.publish();
    this.deps.broadcast?.();
    this.wake({ resetBackoff: true });
    if (this.deps.native?.isAvailable()) void this.handOffWaiting();
    return item.durable ? { ok: true, id, durable: true } : { ok: true, id, durable: false, memoryReason };
  }

  /** True only when the browser reports less free space than this file needs (unknown = go ahead and try). */
  private async notEnoughSpaceFor(bytes: number): Promise<boolean> {
    try {
      const est = await this.deps.estimate?.();
      if (!est || typeof est.quota !== "number" || typeof est.usage !== "number") return false;
      return est.quota - est.usage < bytes * 1.2;
    } catch {
      return false;
    }
  }

  /**
   * Once a pass has ended and the tray is idle, a moment later (never inside the Post tap: Firefox may show a
   * permission prompt for persist()), and only once per session.
   */
  private schedulePersistence(): void {
    if (this.persistAsked || this.persistTimer !== null || !this.deps.requestPersist || !this.userId) return;
    if (!this.items.some((i) => i.userId === this.userId && i.durable)) return;
    const setTimer = this.deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    this.persistTimer = setTimer(() => {
      this.persistTimer = null;
      if (this.running || this.activeId !== null) return this.schedulePersistence();
      void this.askPersistence();
    }, OUTBOX_PERSIST_DELAY_MS);
  }

  /** Asks the browser to keep our data. Never blocks, never throws; only a denial is remembered. */
  private async askPersistence(): Promise<void> {
    if (this.persistAsked || !this.deps.requestPersist) return;
    this.persistAsked = true;
    try {
      const granted = await this.deps.requestPersist();
      if (granted === false) {
        this.persistDenied = true;
        this.publish();
      }
    } catch {
      // ignored: persistence is a nicety
    }
  }

  /** Parked item: try again from the start of its backoff. */
  async retry(id: string): Promise<void> {
    const item = this.items.find((i) => i.id === id && i.state === "failed");
    if (!item) return;
    // After a refusal the server may have deleted what was uploaded, so a file we still hold goes up again; after a
    // connection-class failure (or signed out) what already reached storage is still good.
    const keep = item.errorCode ? KEEP_UPLOAD_CODES.has(item.errorCode) : false;
    if (!keep) {
      item.uploads = item.uploads.map((u) => (u.hasBytes || u.deriveFrameOf ? { ...u, result: undefined } : u));
    }
    item.state = "queued";
    item.attempts = 0;
    item.retries = 0;
    item.capCounts = undefined;
    item.lastTryAt = undefined;
    item.errorCode = undefined;
    item.nextAttemptAt = 0;
    await this.save(item);
    this.publish();
    this.wake({ resetBackoff: true });
  }

  /** Removes an item for good (its stored files go with it). Cancels a try that is running. */
  async discard(id: string): Promise<void> {
    const index = this.items.findIndex((i) => i.id === id);
    if (index < 0) return;
    const [item] = this.items.splice(index, 1);
    if (this.activeId === id) this.activeAbort?.abort();
    if (item.handedOffAt) await this.deps.native?.cancel(id).catch(() => {});
    await this.storageFor(item).remove(id).catch(() => {});
    this.publish();
    this.deps.broadcast?.();
  }

  /** Reads storage again (another tab changed it) and publishes. */
  async refresh(): Promise<void> {
    await this.reload();
    this.publish();
    this.schedule();
  }

  dismissDropped(): void {
    if (this.droppedCount === 0) return;
    this.droppedCount = 0;
    this.publish();
  }

  /**
   * Something changed that makes a try worthwhile (back online, the app came to the front, start-up). With
   * `resetBackoff` every waiting item becomes due now (the network itself changed, so an old backoff means nothing).
   */
  wake(options: { resetBackoff?: boolean } = {}): void {
    if (!this.userId) return;
    if (options.resetBackoff) {
      const now = this.now();
      for (const item of this.items) {
        if (item.userId !== this.userId || item.state !== "queued") continue;
        // The network changed, so an old backoff means nothing; but never sooner than the minimum spacing after the
        // last try, or a connection that flaps would have this hammering the server.
        const target = Math.max(now, (item.lastTryAt ?? 0) + OUTBOX_MIN_SPACING_MS);
        if (item.nextAttemptAt > target) {
          item.nextAttemptAt = target;
          void this.save(item);
        }
      }
    }
    void this.tick();
  }

  /** Stops timers (tests, sign-out of the page). Does not touch stored items. */
  stop(): void {
    this.clearTimer();
  }

  // --- The native background uploader ---------------------------------------------------------------------------------

  /**
   * Hands items to the native uploader so they keep sending after the app is closed. Which items:
   *  - always: queued items that are waiting because the device is offline, or whose last try failed for a reason time
   *    may fix (the web worker would only retry them while the page lives);
   *  - with `background` (the app is leaving the front): every unsent queued item, the running one included (its try is
   *    stopped first; a finished upload is kept and never repeated).
   * An item the native side cannot take now (no token, no connection to get one) simply stays here. Idempotency makes it
   * harmless if both ever send: the same clientRequestId answers success twice.
   */
  async handOffWaiting(options: { background?: boolean } = {}): Promise<void> {
    const native = this.deps.native;
    if (!native?.isAvailable() || !this.userId) return;
    if (options.background && this.activeAbort) {
      this.abortReason = "handoff";
      this.activeAbort.abort();
      await this.idle;
    }
    const userId = this.userId;
    const offline = !this.deps.isOnline();
    const candidates = () =>
      this.items
        .filter(
          (i) =>
            i.userId === userId &&
            i.state === "queued" &&
            !i.handedOffAt &&
            i.id !== this.activeId &&
            (options.background || offline || (i.errorCode !== undefined && isRetryableCode(i.errorCode))),
        )
        .sort((a, b) => a.createdAt - b.createdAt);
    if (candidates().length === 0) return;
    await this.deps.lock
      .runExclusive(async () => {
        for (const item of candidates()) {
          if (this.userId !== userId) return;
          const storage = this.storageFor(item);
          const outcome = await native.handOff(item, async (uploadId) => {
            const upload = item.uploads.find((u) => u.id === uploadId);
            const blob = upload ? await storage.getBlob(item.id, uploadId).catch(() => null) : null;
            return blob && upload ? toFile(blob, upload.name, upload.type) : null;
          });
          if (outcome === "ok") {
            item.handedOffAt = this.now();
            item.updatedAt = this.now();
            await this.save(item);
            this.publish();
            this.deps.broadcast?.();
          } else if (outcome === "later") {
            // No token (offline, signed out of the server session...): the rest would meet the same wall.
            return;
          }
        }
      })
      .catch(() => {});
  }

  /**
   * Reads what the native uploader finished (sent, refused, cancelled, expired) and applies it:
   *  - sent: the item is removed and the page refreshes what shows it;
   *  - a refusal (moderation, too large, a device check ...): the item is parked as failed with Retry / Discard;
   *  - the token was refused or expired, or it was cancelled: back into this outbox's own queue, due now;
   *  - gone from the native queue without a result: back into the queue too (idempotency covers a lost "sent").
   */
  reconcileNative(): Promise<void> {
    if (!this.deps.native?.isAvailable() || !this.userId) return Promise.resolve(); // web-only: nothing to do, no extra ticks
    // Single-flight: calls that arrive while one is running share it and cause exactly one more pass afterwards, so two
    // concurrent reconciles never apply the same result twice.
    if (this.reconciling) {
      this.reconcileAgain = true;
      return this.reconciling;
    }
    const run = (async () => {
      do {
        this.reconcileAgain = false;
        await this.reconcileNativeOnce();
      } while (this.reconcileAgain);
    })().finally(() => {
      this.reconciling = null;
    });
    this.reconciling = run;
    return run;
  }

  private reconciling: Promise<void> | null = null;
  private reconcileAgain = false;

  private async reconcileNativeOnce(): Promise<void> {
    const native = this.deps.native;
    const userId = this.userId;
    if (!native?.isAvailable() || !userId) return;
    // Which jobs are still queued FIRST, then the finished results: a job finishing between the two calls is then in the
    // results (read second) and never in neither list, which would send it back to the web for a needless second request.
    const active = await native.active(userId);
    let results: NativeResult[] = [];
    try {
      results = await native.drain(userId);
    } catch {
      return;
    }
    // Every result is acknowledged once it was applied or deliberately ignored (an item the person already discarded:
    // a late "done" for it shows nothing). A result the page never got to apply stays natively and comes back.
    const toAck = results.map((r) => r.id);
    let sent = false;
    let changed = false;
    for (const result of results) {
      const item = this.items.find((i) => i.id === result.id && i.userId === userId);
      if (!item) continue;
      changed = true;
      if (result.ok) {
        this.items = this.items.filter((i) => i.id !== item.id);
        await this.storageFor(item).remove(item.id).catch(() => {});
        sent = true;
        continue;
      }
      item.handedOffAt = undefined;
      item.updatedAt = this.now();
      const code = result.code ?? "cancelled";
      if (NATIVE_BACK_TO_WEB.has(code) || isRetryableCode(code)) {
        item.state = "queued";
        item.nextAttemptAt = 0;
        item.errorCode = undefined;
      } else {
        item.state = "failed";
        item.errorCode = code;
      }
      await this.save(item);
    }
    if (active) {
      for (const item of this.items) {
        if (item.userId === userId && item.handedOffAt && !active.includes(item.id) && !results.some((r) => r.id === item.id)) {
          item.handedOffAt = undefined;
          item.nextAttemptAt = 0;
          changed = true;
          await this.save(item);
        }
      }
    }
    if (toAck.length > 0) await native.ack(toAck).catch(() => {});
    if (changed) {
      this.publish();
      this.deps.broadcast?.();
    }
    if (sent) {
      try {
        this.deps.onNativeSent?.();
      } catch {
        // a listener's own failure never affects the outbox
      }
    }
    if (changed && this.items.some((i) => i.userId === userId && i.state === "queued" && !i.handedOffAt)) this.wake();
  }

  // --- The worker -------------------------------------------------------------------------------------------------

  private tick(): Promise<void> {
    if (this.running) {
      // A wake that lands while a pass is running (an item saved, the network back) must not be lost: the pass may
      // already have looked at the queue, so it goes round once more.
      this.rerun = true;
      return this.idle;
    }
    this.running = true;
    this.clearTimer();
    this.idle = (async () => {
      try {
        do {
          this.rerun = false;
          if (!this.userId) return;
          const outcome = await this.deps.lock.runExclusive((lost, verify) => this.pass(lost, verify));
          this.lockBusy = !outcome.ran;
          if (!outcome.ran) await this.refresh();
        } while (this.rerun);
      } catch {
        // A pass never throws into the page; the next wake tries again.
      } finally {
        this.running = false;
        this.activeId = null;
        this.activeAbort = null;
        this.publish();
        this.schedule();
        this.schedulePersistence();
        // Whatever this pass could not send (offline, a failed try) may be better off with the native uploader.
        if (this.deps.native?.isAvailable() && this.userId) void this.handOffWaiting();
      }
    })();
    return this.idle;
  }

  private async pass(lost: AbortSignal, verify: () => boolean): Promise<void> {
    this.verifyLock = verify;
    const onLost = () => {
      // The lock is no longer ours: another tab may start sending. Stop this try and put the item back untouched.
      this.abortReason = "lock";
      this.activeAbort?.abort();
    };
    if (lost.aborted) return;
    lost.addEventListener("abort", onLost);
    try {
      await this.passInner(lost);
    } finally {
      lost.removeEventListener("abort", onLost);
      this.verifyLock = null;
    }
  }

  private async passInner(lost: AbortSignal): Promise<void> {
    await this.reload({ orphansToQueued: true });
    await this.pruneOld();
    this.publish();
    for (;;) {
      if (!this.userId || !this.deps.isOnline() || lost.aborted) return;
      const next = this.nextDue();
      if (!next) return;
      const wall = await this.runItem(next);
      if (wall) return;
    }
  }

  private nextDue(): OutboxItem | null {
    const now = this.now();
    const due = this.items
      .filter((i) => i.userId === this.userId && i.state === "queued" && !i.handedOffAt && i.nextAttemptAt <= now)
      .sort((a, b) => a.createdAt - b.createdAt);
    return due[0] ?? null;
  }

  /** Runs one item. Returns true when the pass should end (a wall: the next item would meet the same problem). */
  private async runItem(item: OutboxItem): Promise<boolean> {
    if (item.userId !== this.userId || this.verifyLock?.() === false) return true;
    const storage = this.storageFor(item);
    // Counted up front and taken back below when the failure is the connection's: only the cap cares about this.
    item.attempts += 1;
    item.state = "uploading";
    item.updatedAt = this.now();
    item.lastTryAt = item.updatedAt;
    this.activeId = item.id;
    this.abortReason = null;
    const abort = new AbortController();
    this.activeAbort = abort;
    await this.save(item);
    this.publish();
    this.deps.broadcast?.();

    const ctx: ExecuteContext = {
      item,
      signal: abort.signal,
      getFile: async (uploadId) => {
        const upload = item.uploads.find((u) => u.id === uploadId);
        if (!upload) return null;
        const blob = await storage.getBlob(item.id, uploadId).catch(() => null);
        if (!blob) return null;
        return toFile(blob, upload.name, upload.type);
      },
      saveUpload: async (uploadId, result) => {
        this.verifyLock?.();
        const upload = item.uploads.find((u) => u.id === uploadId);
        if (!upload) return;
        upload.result = result;
        item.updatedAt = this.now();
        await this.save(item);
      },
      setPhase: (phase) => {
        this.verifyLock?.();
        if (item.state === phase) return;
        item.state = phase;
        void this.save(item);
        this.publish();
      },
    };

    let result: ExecuteResult;
    try {
      result = await this.deps.execute(ctx);
    } catch {
      result = { type: "retry", code: "server_error" };
    }
    const switchedUser = this.abortReason !== null || item.userId !== this.userId;
    const lockLost = this.abortReason === "lock";
    this.activeId = null;
    this.activeAbort = null;
    this.abortReason = null;

    // Discarded while it ran: nothing to record.
    if (!this.items.some((i) => i.id === item.id)) return false;

    if (lockLost && result.type !== "ok" && item.durable && this.deps.storage) {
      // Another tab took the lock and may already have moved this item on: write it back only while storage still says
      // exactly what this tab last wrote; otherwise take the other tab's copy (or drop it if that tab finished it).
      await this.writes.get(item.id); // our own writes first, or they would look like the other tab's
      const seen = this.lastWritten.get(item.id);
      const stored = await this.deps.storage
        .list()
        .then((all) => all.find((i) => i.id === item.id) ?? null)
        .catch(() => undefined);
      if (stored === null) {
        this.items = this.items.filter((i) => i.id !== item.id);
        this.lastWritten.delete(item.id);
        this.publish();
        return true;
      }
      if (stored && seen && (stored.state !== seen.state || stored.updatedAt !== seen.updatedAt || stored.attempts !== seen.attempts)) {
        this.items = this.items.map((i) => (i.id === item.id ? { ...stored, durable: true } : i));
        this.lastWritten.delete(item.id);
        this.publish();
        return true;
      }
    }

    if (switchedUser && result.type !== "ok") {
      // Another account is signed in now, or the lock was lost: this item stays pinned to its owner, untouched.
      item.attempts = Math.max(0, item.attempts - 1);
      item.state = "queued";
      item.updatedAt = this.now();
      item.nextAttemptAt = this.now();
      await this.save(item);
      this.publish();
      this.deps.broadcast?.();
      return true;
    }

    if (result.type === "ok") {
      this.items = this.items.filter((i) => i.id !== item.id);
      await storage.remove(item.id).catch(() => {});
      this.publish();
      this.deps.broadcast?.();
      return false;
    }
    item.errorCode = result.code;
    item.updatedAt = this.now();
    item.retries = (item.retries ?? 0) + 1;
    let codeFailures = 0;
    if (result.type === "retry" && CAPPED_RETRY_CODES.has(result.code)) {
      codeFailures = (item.capCounts?.[result.code] ?? 0) + 1;
      item.capCounts = { ...(item.capCounts ?? {}), [result.code]: codeFailures };
    }
    if (result.type === "retry" && !retryCountsTowardCap(result.code, codeFailures)) item.attempts = Math.max(0, item.attempts - 1);
    if (result.type === "hard" || item.attempts >= OUTBOX_MAX_ATTEMPTS) {
      item.state = "failed";
    } else {
      item.state = "queued";
      item.nextAttemptAt = this.now() + outboxBackoffMs(item.retries, this.deps.random);
    }
    const wall = result.type === "retry" && WALL_CODES.has(result.code);
    if (wall && item.state === "queued") {
      // The items behind this one would meet the same wall: they wait for it too (order is kept, nothing is hammered).
      for (const other of this.items) {
        if (other.id !== item.id && other.userId === item.userId && other.state === "queued" && other.nextAttemptAt < item.nextAttemptAt) {
          other.nextAttemptAt = item.nextAttemptAt;
          await this.save(other);
        }
      }
    }
    await this.save(item);
    this.publish();
    this.deps.broadcast?.();
    return wall;
  }

  // --- Storage plumbing -------------------------------------------------------------------------------------------

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private storageFor(item: OutboxItem): OutboxStorage {
    return item.durable && this.deps.storage ? this.deps.storage : this.memory;
  }

  private async save(item: OutboxItem): Promise<void> {
    this.lastWritten.set(item.id, { state: item.state, updatedAt: item.updatedAt, attempts: item.attempts });
    const storage = this.storageFor(item);
    const run = (this.writes.get(item.id) ?? Promise.resolve()).then(async () => {
      try {
        await storage.update(item);
      } catch {
        // The in-memory copy stays authoritative for this tab; the next write may succeed.
      }
    });
    this.writes.set(item.id, run);
    await run;
    if (this.writes.get(item.id) === run) this.writes.delete(item.id);
  }

  /** Re-reads durable items (other tabs' changes, a restart) and keeps this tab's memory-only ones. */
  private async reload(options: { orphansToQueued?: boolean } = {}): Promise<void> {
    let stored: OutboxItem[] = [];
    try {
      stored = this.deps.storage ? await this.deps.storage.list() : [];
    } catch {
      stored = [];
    }
    const memory = await this.memory.list();
    const merged = [...stored.map((i) => ({ ...i, durable: true })), ...memory];
    if (options.orphansToQueued) {
      // Whatever a dead worker left mid-way is safe to run again: the key is the same and finished uploads are kept.
      for (const item of merged) {
        if (item.id !== this.activeId && (item.state === "uploading" || item.state === "sending")) {
          item.state = "queued";
          item.nextAttemptAt = 0;
        }
      }
    } else if (this.running && this.activeId) {
      // A refresh during our own run must not overwrite the live item with an older copy.
      const live = this.items.find((i) => i.id === this.activeId);
      const at = merged.findIndex((i) => i.id === this.activeId);
      if (live && at >= 0) merged[at] = live;
    }
    this.items = merged;
  }

  private async pruneOld(): Promise<void> {
    const cutoff = this.now() - OUTBOX_MAX_AGE_MS;
    const old = this.items.filter((i) => i.createdAt < cutoff);
    if (old.length === 0) return;
    for (const item of old) {
      if (item.userId === this.userId) this.droppedCount += 1;
      await this.storageFor(item).remove(item.id).catch(() => {});
    }
    this.items = this.items.filter((i) => i.createdAt >= cutoff);
    this.deps.broadcast?.();
  }

  // --- Publishing ---------------------------------------------------------------------------------------------------

  private publish(): void {
    const mine = this.items
      .filter((i) => i.userId === this.userId)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(
        (i): OutboxViewItem => ({
          id: i.id,
          kind: i.kind,
          destination: i.destination,
          label: i.label,
          state: i.state,
          errorCode: i.errorCode ?? null,
          attempts: i.attempts,
          durable: i.durable,
          createdAt: i.createdAt,
          handedOff: Boolean(i.handedOffAt),
        }),
      );
    const next: OutboxView = {
      items: mine,
      processing: this.activeId !== null,
      memoryOnlyPending: mine.some((i) => !i.durable && i.state !== "failed"),
      atRisk: this.persistDenied && this.items.some((i) => i.userId === this.userId && i.durable && i.state !== "failed" && storedBytes(i) >= OUTBOX_AT_RISK_BYTES),
      droppedCount: this.droppedCount,
    };
    if (sameView(this.view, next)) return;
    this.view = mine.length === 0 && next.droppedCount === 0 && !next.processing ? EMPTY_VIEW : next;
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        // a listener's own failure never affects the outbox
      }
    }
  }

  private schedule(): void {
    this.clearTimer();
    if (!this.userId) return;
    const waiting = this.items.filter((i) => i.userId === this.userId && i.state !== "failed");
    if (waiting.length === 0) return;
    const now = this.now();
    const soonest = Math.min(...waiting.map((i) => (i.state === "queued" && !i.handedOffAt ? Math.max(0, i.nextAttemptAt - now) : OUTBOX_POLL_MS)));
    // Offline, or another tab holds the lock: nothing can be done now, so wait for the `online` event or a slow poll
    // instead of waking every half second to find that out again.
    const slow = this.lockBusy || !this.deps.isOnline();
    const delay = slow ? OUTBOX_POLL_MS : Math.min(OUTBOX_POLL_MS, Math.max(500, soonest));
    const setTimer = this.deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    this.timer = setTimer(() => {
      this.timer = null;
      // A slow look at what the native uploader finished while nothing else woke this page.
      if (this.items.some((i) => i.userId === this.userId && i.handedOffAt)) void this.reconcileNative();
      void this.tick();
    }, delay);
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    (this.deps.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>)))(this.timer);
    this.timer = null;
  }
}

function sameView(a: OutboxView, b: OutboxView): boolean {
  if (a.processing !== b.processing || a.memoryOnlyPending !== b.memoryOnlyPending || a.atRisk !== b.atRisk || a.droppedCount !== b.droppedCount) return false;
  if (a.items.length !== b.items.length) return false;
  return a.items.every((x, i) => {
    const y = b.items[i];
    return (
      x.id === y.id && x.state === y.state && x.errorCode === y.errorCode && x.attempts === y.attempts && x.durable === y.durable && x.label === y.label && x.handedOff === y.handedOff
    );
  });
}

function toFile(blob: Blob, name: string, type: string): File {
  if (typeof File !== "undefined" && blob instanceof File && blob.name === name) return blob;
  return new File([blob], name, { type: type || blob.type });
}

export function isQuotaError(error: unknown): boolean {
  const name = (error as { name?: string } | null)?.name;
  const code = (error as { code?: number } | null)?.code;
  return name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED" || code === 22 || code === 1014;
}

export function isUnreadableFileError(error: unknown): boolean {
  return (error as { name?: string } | null)?.name === "NotReadableError" || (error as { code?: string } | null)?.code === "file_unreadable";
}

function storedBytes(item: OutboxItem): number {
  return item.uploads.reduce((sum, u) => sum + (u.hasBytes ? u.size : 0), 0);
}
