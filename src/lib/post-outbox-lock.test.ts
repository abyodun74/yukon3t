import { describe, expect, it, vi } from "vitest";
import { OUTBOX_LEASE_KEY, OUTBOX_LEASE_TTL_MS, OUTBOX_LOCK_NAME, createLeaseLock, createMemoryLock, createWebLock } from "@/lib/post-outbox-lock";

function fakeStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    data,
  };
}

const noSleep = () => Promise.resolve();

describe("localStorage lease (browsers without navigator.locks)", () => {
  it("only one of two tabs runs at a time, and the lease is released afterwards", async () => {
    const storage = fakeStorage();
    const a = createLeaseLock(storage, { owner: "a", sleep: noSleep, setInterval: () => 0, clearInterval: () => {} });
    const b = createLeaseLock(storage, { owner: "b", sleep: noSleep, setInterval: () => 0, clearInterval: () => {} });
    let inner: { ran: boolean } | null = null;
    const outer = await a.runExclusive(async () => {
      inner = await b.runExclusive(async () => "never");
      return "a";
    });
    expect(outer).toEqual({ ran: true, value: "a" });
    expect(inner).toEqual({ ran: false });
    expect(storage.data.has(OUTBOX_LEASE_KEY)).toBe(false);
    expect(await b.runExclusive(async () => "b")).toEqual({ ran: true, value: "b" });
  });

  it("takes over a lease whose owner died (expired)", async () => {
    const storage = fakeStorage();
    let now = 1_000;
    storage.setItem(OUTBOX_LEASE_KEY, JSON.stringify({ owner: "dead", until: now + OUTBOX_LEASE_TTL_MS }));
    const b = createLeaseLock(storage, { owner: "b", now: () => now, sleep: noSleep, setInterval: () => 0, clearInterval: () => {} });
    expect(await b.runExclusive(async () => 1)).toEqual({ ran: false });
    now += OUTBOX_LEASE_TTL_MS + 1;
    expect(await b.runExclusive(async () => 2)).toEqual({ ran: true, value: 2 });
  });

  it("a lost race (someone wrote after us) does not run", async () => {
    const storage = fakeStorage();
    const b = createLeaseLock(storage, {
      owner: "b",
      sleep: async () => {
        storage.setItem(OUTBOX_LEASE_KEY, JSON.stringify({ owner: "c", until: Date.now() + 60_000 }));
      },
      setInterval: () => 0,
      clearInterval: () => {},
    });
    expect(await b.runExclusive(async () => 1)).toEqual({ ran: false });
  });

  it("renews the lease while the pass runs and releases it even when the pass throws", async () => {
    const storage = fakeStorage();
    const tick = vi.fn();
    const clear = vi.fn();
    const a = createLeaseLock(storage, { owner: "a", sleep: noSleep, setInterval: (fn) => (tick.mockImplementation(fn), 7), clearInterval: clear });
    await expect(
      a.runExclusive(async () => {
        tick();
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(clear).toHaveBeenCalledWith(7);
    expect(storage.data.has(OUTBOX_LEASE_KEY)).toBe(false);
  });

  it("storage that throws (blocked / private mode): falls back to the in-memory lock and still runs", async () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {},
    };
    const a = createLeaseLock(broken, { owner: "a", sleep: noSleep });
    expect(await a.runExclusive(async () => 1)).toEqual({ ran: true, value: 1 });
    // still exclusive inside this tab
    const nested = await a.runExclusive(async () => a.runExclusive(async () => 2));
    expect(nested).toEqual({ ran: true, value: { ran: false } });
    expect(await a.runExclusive(async () => 3)).toEqual({ ran: true, value: 3 });
  });

  it("only writes blocked (reads work): also falls back instead of refusing for ever", async () => {
    const data = new Map<string, string>();
    const readOnly = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: () => {
        throw new DOMException("quota", "QuotaExceededError");
      },
      removeItem: () => {},
    };
    const a = createLeaseLock(readOnly, { owner: "a", sleep: noSleep });
    expect(await a.runExclusive(async () => "x")).toEqual({ ran: true, value: "x" });
  });

  it("a corrupt lease text is not blocked storage: it is simply overwritten", async () => {
    const storage = fakeStorage();
    storage.setItem(OUTBOX_LEASE_KEY, "{not json");
    const a = createLeaseLock(storage, { owner: "a", sleep: noSleep, setInterval: () => 0, clearInterval: () => {} });
    expect(await a.runExclusive(async () => 1)).toEqual({ ran: true, value: 1 });
  });
});

describe("navigator.locks adapter", () => {
  it("runs only when the lock is available", async () => {
    const request = vi.fn(async (_name: string, _o: { ifAvailable: boolean }, cb: (l: object | null) => Promise<unknown>) => cb({}));
    const lock = createWebLock({ request } as never);
    expect(await lock.runExclusive(async () => 5)).toEqual({ ran: true, value: 5 });
    expect(request.mock.calls[0][0]).toBe(OUTBOX_LOCK_NAME);
    expect(request.mock.calls[0][1]).toEqual({ ifAvailable: true });

    const taken = createWebLock({ request: async (_n: string, _o: unknown, cb: (l: null) => Promise<unknown>) => cb(null) } as never);
    expect(await taken.runExclusive(async () => 5)).toEqual({ ran: false });
  });
});

describe("memory lock", () => {
  it("is exclusive and releases on throw", async () => {
    const lock = createMemoryLock();
    const results = await lock.runExclusive(async () => {
      const inner = await lock.runExclusive(async () => 1);
      return inner;
    });
    expect(results).toEqual({ ran: true, value: { ran: false } });
    await expect(lock.runExclusive(async () => Promise.reject(new Error("x")))).rejects.toThrow("x");
    expect(await lock.runExclusive(async () => 2)).toEqual({ ran: true, value: 2 });
  });
});

describe("lease lost to another tab (background throttling)", () => {
  it("the heartbeat notices the takeover and signals the worker; verify() says so before the next step", async () => {
    const storage = fakeStorage();
    let beat: () => void = () => {};
    const a = createLeaseLock(storage, { owner: "a", sleep: noSleep, setInterval: (fn) => ((beat = fn), 1), clearInterval: () => {} });
    const seen: boolean[] = [];
    await a.runExclusive(async (lost, verify) => {
      seen.push(verify());
      // this tab was throttled: the lease lapsed and tab b took it
      storage.setItem(OUTBOX_LEASE_KEY, JSON.stringify({ owner: "b", until: Date.now() + 60_000 }));
      expect(lost.aborted).toBe(false);
      beat();
      expect(lost.aborted).toBe(true);
      seen.push(verify());
    });
    expect(seen).toEqual([true, false]);
    // and it never removes the lease that is now b's
    expect(JSON.parse(storage.getItem(OUTBOX_LEASE_KEY)!).owner).toBe("b");
  });

  it("renews our own lapsed lease when nobody took it", async () => {
    const storage = fakeStorage();
    let beat: () => void = () => {};
    let now = 1_000;
    const a = createLeaseLock(storage, { owner: "a", now: () => now, sleep: noSleep, setInterval: (fn) => ((beat = fn), 1), clearInterval: () => {} });
    await a.runExclusive(async (lost, verify) => {
      now += OUTBOX_LEASE_TTL_MS * 2; // lapsed, but nobody else wrote
      expect(verify()).toBe(true);
      beat();
      expect(JSON.parse(storage.getItem(OUTBOX_LEASE_KEY)!).until).toBeGreaterThan(now);
      expect(lost.aborted).toBe(false);
    });
  });

  it("the engine puts the running item back untouched when the lock is lost", async () => {
    // covered in post-outbox.test.ts ("lock lost")
    expect(OUTBOX_LEASE_TTL_MS).toBeGreaterThanOrEqual(120_000);
  });
});
