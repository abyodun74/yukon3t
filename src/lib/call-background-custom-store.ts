import { callBackgroundStorageKey } from "@/lib/call-background";
import { customBackgroundRecord, parseStoredCustomBackground } from "@/lib/call-background-custom";

/**
 * Where "Your photo" is kept: IndexedDB on this device, one record per user under the same namespaced key as the
 * choice (`yukon3t:callBackground:<userId>`), holding only the processed 1280x720 JPEG (never the picked file).
 * IndexedDB rather than localStorage because the bytes are binary (no base64 bloat) and would otherwise eat into the
 * ~5 MB localStorage space that chat drafts and game saves share. A new photo replaces the old one; Remove and sign-out
 * delete it. Every access is guarded and time-capped: a missing, corrupt or oversized record, blocked storage or a
 * stuck database all read as "no photo", and nothing here ever throws.
 */

const DB_NAME = "yukon3t-call-background";
const DB_VERSION = 1;
const STORE = "images";
/** A blocked or stuck IndexedDB must never hold up a call, the picker or a sign-out. */
const IDB_TIMEOUT_MS = 3000;

/** The three operations used; IndexedDB in the browser, a fake in tests. */
export type CustomBackgroundKv = {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
};

function withTimeout<T>(promise: Promise<T>, ms = IDB_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("blocked"));
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      let result: T;
      req.onsuccess = () => {
        result = req.result;
      };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error ?? req.error);
      tx.onabort = () => reject(tx.error ?? new Error("aborted"));
    });
  } finally {
    db.close();
  }
}

/** This browser's IndexedDB, or null where there is none / it can't be reached (private modes, blocked storage). */
export function indexedDbKv(): CustomBackgroundKv | null {
  try {
    if (typeof indexedDB === "undefined" || !indexedDB) return null;
  } catch {
    return null;
  }
  return {
    get: (key) => run("readonly", (s) => s.get(key)),
    put: (key, value) => run("readwrite", (s) => s.put(value, key)).then(() => undefined),
    delete: (key) => run("readwrite", (s) => s.delete(key)).then(() => undefined),
  };
}

/** The kept photo's JPEG bytes, or null (none, corrupt, oversized, unreadable storage). A bad record is deleted. */
export async function loadCustomBackground(
  userId: string | null,
  kv: CustomBackgroundKv | null = indexedDbKv(),
): Promise<ArrayBuffer | null> {
  if (!userId || !kv) return null;
  let value: unknown;
  try {
    value = await withTimeout(kv.get(callBackgroundStorageKey(userId)));
  } catch {
    return null;
  }
  if (value === undefined || value === null) return null;
  const jpeg = parseStoredCustomBackground(value);
  if (!jpeg) {
    await withTimeout(kv.delete(callBackgroundStorageKey(userId))).catch(() => {});
    return null;
  }
  return jpeg;
}

/** Replaces this user's photo on this device. False when the device wouldn't keep it (it still applies for now). */
export async function saveCustomBackground(
  userId: string | null,
  jpeg: ArrayBuffer,
  kv: CustomBackgroundKv | null = indexedDbKv(),
  now: number = Date.now(),
): Promise<boolean> {
  if (!userId || !kv || !parseStoredCustomBackground(customBackgroundRecord(jpeg, now))) return false;
  try {
    await withTimeout(kv.put(callBackgroundStorageKey(userId), customBackgroundRecord(jpeg.slice(0), now)));
    return true;
  } catch {
    return false;
  }
}

export async function deleteCustomBackground(
  userId: string | null,
  kv: CustomBackgroundKv | null = indexedDbKv(),
): Promise<boolean> {
  if (!userId || !kv) return false;
  try {
    await withTimeout(kv.delete(callBackgroundStorageKey(userId)));
    return true;
  } catch {
    return false;
  }
}

/**
 * Sign-out: this user's background choice (localStorage) and photo (IndexedDB) leave this device. Never throws and
 * never takes longer than the IndexedDB time cap.
 */
export async function clearCallBackgroundFromDevice(
  userId: string | null | undefined,
  {
    storage = defaultLocalStorage(),
    kv = indexedDbKv(),
  }: { storage?: Pick<Storage, "removeItem"> | null; kv?: CustomBackgroundKv | null } = {},
): Promise<void> {
  if (!userId) return;
  try {
    storage?.removeItem(callBackgroundStorageKey(userId));
  } catch {
    // Blocked storage: nothing was kept there.
  }
  await deleteCustomBackground(userId, kv);
}

function defaultLocalStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
