// IndexedDB storage for the posting outbox (post-outbox.ts). Two object stores in one database: `items` (the item's
// metadata, keyPath id) and `blobs` (one record per stored file). An item and its files are written in ONE transaction,
// so a crash or a quota error never leaves half an item.
//
// Files up to BUFFER_MAX_BYTES are read into an ArrayBuffer first and stored as bytes: reading them is what proves the
// file is still readable (an Android content:// URI or an iOS temp copy can vanish), and bytes in IndexedDB are the
// most portable form across WebViews (older WKWebView builds had trouble with Blob values). Larger files (a video) are
// stored as a Blob, which the browser copies into its own blob store during the put, so the original can disappear
// afterwards.
//
// Everything throws on failure (QuotaExceededError included) and the engine turns that into the in-memory fallback
// with an honest message; nothing here swallows an error.

import type { OutboxItem, OutboxStorage } from "@/lib/post-outbox";

export const OUTBOX_DB_NAME = "yukon3t-post-outbox";
const DB_VERSION = 1;
const ITEMS = "items";
const BLOBS = "blobs";
export const BUFFER_MAX_BYTES = 32 * 1024 * 1024;

type BlobRecord = { key: string; kind: "buffer" | "blob"; data: ArrayBuffer | Blob; type: string };

function blobKey(itemId: string, uploadId: string): string {
  return `${itemId}\u0000${uploadId}`;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("idb_request_failed"));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new DOMException("Transaction aborted", "AbortError"));
    tx.onerror = () => reject(tx.error ?? new Error("idb_transaction_failed"));
  });
}

/** The storage, or null when IndexedDB does not exist here at all (the engine then keeps items in memory only). */
export function createIdbStorage(factory: IDBFactory | undefined = typeof indexedDB === "undefined" ? undefined : indexedDB): OutboxStorage | null {
  if (!factory) return null;
  const idb: IDBFactory = factory;
  let opening: Promise<IDBDatabase> | null = null;

  function open(): Promise<IDBDatabase> {
    opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      let req: IDBOpenDBRequest;
      try {
        req = idb.open(OUTBOX_DB_NAME, DB_VERSION);
      } catch (error) {
        reject(error);
        return;
      }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(ITEMS)) db.createObjectStore(ITEMS, { keyPath: "id" });
        if (!db.objectStoreNames.contains(BLOBS)) db.createObjectStore(BLOBS, { keyPath: "key" });
      };
      req.onsuccess = () => {
        const db = req.result;
        // Another tab upgrading or the browser closing the connection: reopen on the next use.
        db.onversionchange = () => {
          db.close();
          opening = null;
        };
        db.onclose = () => {
          opening = null;
        };
        resolve(db);
      };
      req.onerror = () => reject(req.error ?? new Error("idb_open_failed"));
      req.onblocked = () => reject(new Error("idb_open_blocked"));
    }).catch((error) => {
      opening = null;
      throw error;
    });
    return opening;
  }

  return {
    durable: true,

    async list() {
      const db = await open();
      const tx = db.transaction(ITEMS, "readonly");
      const all = await request(tx.objectStore(ITEMS).getAll() as IDBRequest<OutboxItem[]>);
      return all;
    },

    async put(item, blobs) {
      // Read first (outside the transaction: a transaction auto-commits across an await on something else).
      const records: BlobRecord[] = [];
      for (const [uploadId, blob] of Object.entries(blobs)) {
        const type = blob.type;
        if (blob.size <= BUFFER_MAX_BYTES) {
          let data: ArrayBuffer;
          try {
            data = await blob.arrayBuffer();
          } catch (cause) {
            const error = new Error("file_unreadable");
            (error as Error & { code?: string; cause?: unknown }).code = "file_unreadable";
            (error as Error & { cause?: unknown }).cause = cause;
            throw error;
          }
          records.push({ key: blobKey(item.id, uploadId), kind: "buffer", data, type });
        } else {
          records.push({ key: blobKey(item.id, uploadId), kind: "blob", data: blob, type });
        }
      }
      const db = await open();
      const tx = db.transaction([ITEMS, BLOBS], "readwrite");
      const finished = done(tx);
      try {
        tx.objectStore(ITEMS).put(item);
        const blobStore = tx.objectStore(BLOBS);
        for (const record of records) blobStore.put(record);
      } catch (error) {
        try {
          tx.abort();
        } catch {
          // already finished
        }
        await finished.catch(() => {});
        throw error;
      }
      await finished;
    },

    async update(item) {
      const db = await open();
      const tx = db.transaction(ITEMS, "readwrite");
      const finished = done(tx);
      const store = tx.objectStore(ITEMS);
      // Only if it still exists: another tab may have discarded it, and a late write must not bring it back.
      const existing = await request(store.get(item.id));
      if (existing) store.put(item);
      await finished;
    },

    async getBlob(itemId, uploadId) {
      const db = await open();
      const tx = db.transaction(BLOBS, "readonly");
      const record = (await request(tx.objectStore(BLOBS).get(blobKey(itemId, uploadId)))) as BlobRecord | undefined;
      if (!record) return null;
      return record.kind === "buffer" ? new Blob([record.data as ArrayBuffer], { type: record.type }) : (record.data as Blob);
    },

    async remove(itemId) {
      const db = await open();
      const tx = db.transaction([ITEMS, BLOBS], "readwrite");
      const finished = done(tx);
      tx.objectStore(ITEMS).delete(itemId);
      // The blob keys of an item all start with `<id>\0`: a key range over that prefix.
      tx.objectStore(BLOBS).delete(IDBKeyRange.bound(`${itemId}\u0000`, `${itemId}\u0001`, false, true));
      await finished;
    },
  };
}
