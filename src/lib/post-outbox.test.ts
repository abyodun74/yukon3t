import { describe, expect, it, vi } from "vitest";
import {
  OUTBOX_BACKOFF_BASE_MS,
  OUTBOX_MAX_AGE_MS,
  OUTBOX_MAX_ATTEMPTS,
  OUTBOX_MAX_DURABLE_BYTES,
  OUTBOX_MAX_ITEMS,
  OUTBOX_MIN_SPACING_MS,
  OUTBOX_POLL_MS,
  OUTBOX_PRESIGN_COUNT_EVERY,
  OUTBOX_CAPPED_COUNT_EVERY,
  OUTBOX_PERSIST_DELAY_MS,
  OUTBOX_ESTIMATE_FROM_BYTES,
  OUTBOX_AT_RISK_BYTES,
  retryCountsTowardCap,
  PostOutbox,
  createMemoryStorage,
  isQueueableCode,
  isRetryableCode,
  outboxBackoffMs,
  outboxLabel,
  type EnqueueInput,
  type ExecuteContext,
  type ExecuteResult,
  type OutboxStorage,
} from "@/lib/post-outbox";
import { createMemoryLock } from "@/lib/post-outbox-lock";

/** Storage that behaves like IndexedDB for the engine: it survives "a restart" (a new PostOutbox over the same object). */
function durableStorage(): OutboxStorage & { failNextPut: unknown; puts: number } {
  const inner = createMemoryStorage();
  const wrapper = {
    durable: true as const,
    failNextPut: null as unknown,
    puts: 0,
    list: () => inner.list(),
    async put(item: Parameters<OutboxStorage["put"]>[0], blobs: Parameters<OutboxStorage["put"]>[1]) {
      wrapper.puts++;
      if (wrapper.failNextPut) {
        const error = wrapper.failNextPut;
        wrapper.failNextPut = null;
        throw error;
      }
      return inner.put(item, blobs);
    },
    update: (item: Parameters<OutboxStorage["update"]>[0]) => inner.update(item),
    getBlob: (a: string, b: string) => inner.getBlob(a, b),
    remove: (id: string) => inner.remove(id),
  };
  return wrapper;
}

type Harness = {
  outbox: PostOutbox;
  execute: ReturnType<typeof vi.fn>;
  clock: { now: number };
  net: { online: boolean };
  timers: { fn: () => void; ms: number }[];
};

function harness(
  options: {
    storage?: OutboxStorage | null;
    lock?: ReturnType<typeof createMemoryLock>;
    results?: (ctx: ExecuteContext) => Promise<ExecuteResult> | ExecuteResult;
    clock?: { now: number };
    net?: { online: boolean };
  } = {},
): Harness {
  const clock = options.clock ?? { now: 1_000_000 };
  const net = options.net ?? { online: false };
  const timers: { fn: () => void; ms: number }[] = [];
  let id = 0;
  const execute = vi.fn(async (ctx: ExecuteContext) => (options.results ? options.results(ctx) : ({ type: "ok" } as ExecuteResult)));
  const outbox = new PostOutbox({
    storage: options.storage === undefined ? durableStorage() : options.storage,
    lock: options.lock ?? createMemoryLock(),
    execute,
    isOnline: () => net.online,
    now: () => clock.now,
    random: () => 1,
    setTimer: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    clearTimer: () => {},
    makeId: () => `item-${++id}`,
  });
  return { outbox, execute, clock, net, timers };
}

const story = (over: Partial<EnqueueInput> = {}): EnqueueInput => ({
  kind: "story",
  destination: "story",
  label: "hello",
  fields: [["mediaType", "IMAGE"]],
  uploads: [{ id: "media", role: "media", uploadKind: "story-image", file: new File(["abc"], "a.jpg", { type: "image/jpeg" }) }],
  ...over,
});

async function settle(h: Harness) {
  await h.outbox.whenIdle();
  await h.outbox.whenIdle();
}

describe("classification", () => {
  it("connection and server failures are retryable and queueable, refusals are not", () => {
    for (const code of ["network", "offline", "timeout", "server_error", "upload_timeout", "storage_unavailable", "presign_failed", "rate_limited"]) {
      expect(isRetryableCode(code), code).toBe(true);
      expect(isQueueableCode(code), code).toBe(true);
    }
    for (const code of ["moderation", "too_large", "invalid", "unauthorized", "forbidden", "file_unreadable", "storage_rejected"]) {
      expect(isRetryableCode(code), code).toBe(false);
      expect(isQueueableCode(code), code).toBe(false);
    }
  });

  it("a stale build is retried by the outbox but never sent there by a composer", () => {
    expect(isRetryableCode("stale_deployment")).toBe(true);
    expect(isQueueableCode("stale_deployment")).toBe(false);
  });

  it("backoff grows, is capped and jittered", () => {
    expect(outboxBackoffMs(1, () => 1)).toBe(OUTBOX_BACKOFF_BASE_MS);
    expect(outboxBackoffMs(2, () => 1)).toBe(OUTBOX_BACKOFF_BASE_MS * 2);
    expect(outboxBackoffMs(30, () => 1)).toBe(5 * 60_000);
    expect(outboxBackoffMs(3, () => 0)).toBeLessThan(outboxBackoffMs(3, () => 1));
  });

  it("labels are one short line", () => {
    expect(outboxLabel("  a\n\nb   c ")).toBe("a b c");
    expect(outboxLabel("x".repeat(200)).length).toBeLessThanOrEqual(60);
    expect(outboxLabel(null)).toBe("");
  });
});

describe("enqueue offline, send when back online", () => {
  it("saves while offline without trying, then sends on the online wake", async () => {
    const h = harness();
    await h.outbox.setUser("u1");
    const saved = await h.outbox.enqueue(story());
    expect(saved).toMatchObject({ ok: true, durable: true });
    await settle(h);
    expect(h.execute).not.toHaveBeenCalled();
    const view = h.outbox.getSnapshot();
    expect(view.items).toHaveLength(1);
    expect(view.items[0]).toMatchObject({ state: "queued", attempts: 0, kind: "story" });

    h.net.online = true;
    h.outbox.wake({ resetBackoff: true });
    await settle(h);
    expect(h.execute).toHaveBeenCalledTimes(1);
    expect(h.outbox.getSnapshot().items).toHaveLength(0);
  });

  it("does not count an attempt while offline", async () => {
    const h = harness();
    await h.outbox.setUser("u1");
    await h.outbox.enqueue(story());
    for (let i = 0; i < 5; i++) {
      h.outbox.wake();
      await settle(h);
    }
    expect(h.outbox.getSnapshot().items[0].attempts).toBe(0);
  });

  it("sends items in the order they were saved", async () => {
    const h = harness({ net: { online: true } });
    await h.outbox.setUser("u1");
    h.net.online = false;
    for (const label of ["one", "two", "three"]) {
      h.clock.now += 10;
      await h.outbox.enqueue(story({ label }));
    }
    const order: string[] = [];
    h.execute.mockImplementation(async (ctx: ExecuteContext) => {
      order.push(ctx.item.label);
      return { type: "ok" };
    });
    h.net.online = true;
    h.outbox.wake({ resetBackoff: true });
    await settle(h);
    expect(order).toEqual(["one", "two", "three"]);
  });

  it("hands the executor the stored file and persists an upload's result", async () => {
    const h = harness({
      results: async (ctx) => {
        const file = await ctx.getFile("media");
        expect(file?.name).toBe("a.jpg");
        expect(await file?.text()).toBe("abc");
        await ctx.saveUpload("media", { url: "https://cdn/x.jpg", key: "k" });
        expect(ctx.item.uploads[0].result?.url).toBe("https://cdn/x.jpg");
        return { type: "retry", code: "network" };
      },
    });
    await h.outbox.setUser("u1");
    h.net.online = true;
    await h.outbox.enqueue(story());
    await settle(h);
    expect(h.outbox.getSnapshot().items[0]).toMatchObject({ state: "queued", errorCode: "network" });
  });
});

describe("restart and the same key", () => {
  it("a new engine over the same storage resumes the saved item with the same clientRequestId", async () => {
    const storage = durableStorage();
    const first = harness({ storage });
    await first.outbox.setUser("u1");
    await first.outbox.enqueue(story({ clientRequestId: "req-fixed-1" }));
    first.outbox.stop();

    const seen: string[] = [];
    const second = harness({ storage, net: { online: true }, results: (ctx) => (seen.push(ctx.item.clientRequestId), { type: "ok" }) });
    await second.outbox.setUser("u1");
    await settle(second);
    expect(seen).toEqual(["req-fixed-1"]);
    expect(second.outbox.getSnapshot().items).toHaveLength(0);
  });

  it("every retry sends the same clientRequestId", async () => {
    const seen: string[] = [];
    const h = harness({
      net: { online: true },
      results: (ctx) => (seen.push(ctx.item.clientRequestId), { type: "retry", code: "server_error" }),
    });
    await h.outbox.setUser("u1");
    await h.outbox.enqueue(story());
    await settle(h);
    for (let i = 0; i < 3; i++) {
      h.clock.now += 10 * 60_000;
      h.outbox.wake();
      await settle(h);
    }
    expect(seen.length).toBe(4);
    expect(new Set(seen).size).toBe(1);
  });

  it("an item a dead worker left uploading is run again, keeping finished uploads", async () => {
    const storage = durableStorage();
    const first = harness({ storage });
    await first.outbox.setUser("u1");
    await first.outbox.enqueue(story());
    const [stored] = await storage.list();
    stored.state = "uploading";
    stored.attempts = 1;
    stored.uploads[0].result = { url: "https://cdn/done.jpg" };
    await storage.update(stored);
    first.outbox.stop();

    let seenResult: string | undefined;
    const second = harness({
      storage,
      net: { online: true },
      results: (ctx) => ((seenResult = ctx.item.uploads[0].result?.url), { type: "ok" }),
    });
    await second.outbox.setUser("u1");
    await settle(second);
    expect(seenResult).toBe("https://cdn/done.jpg");
    expect(second.outbox.getSnapshot().items).toHaveLength(0);
  });

  it("a discarded item is not brought back by a late write", async () => {
    const storage = durableStorage();
    const h = harness({ storage });
    await h.outbox.setUser("u1");
    const saved = await h.outbox.enqueue(story());
    if (!saved.ok) throw new Error("not saved");
    const [stored] = await storage.list();
    await h.outbox.discard(saved.id);
    await storage.update({ ...stored, state: "uploading" });
    expect(await storage.list()).toHaveLength(0);
  });
});

describe("failures", () => {
  it("a connection failure backs off exponentially and ends the pass", async () => {
    const h = harness({ net: { online: true }, results: () => ({ type: "retry", code: "network" }) });
    await h.outbox.setUser("u1");
    h.net.online = false;
    await h.outbox.enqueue(story({ label: "a" }));
    h.clock.now += 1;
    await h.outbox.enqueue(story({ label: "b" }));
    h.net.online = true;
    h.outbox.wake({ resetBackoff: true });
    await settle(h);
    // the wall ended the pass after the first item: the second was not tried
    expect(h.execute).toHaveBeenCalledTimes(1);
    const [a, b] = h.outbox.getSnapshot().items;
    expect(a).toMatchObject({ state: "queued", attempts: 0, errorCode: "network" }); // the connection never uses the cap
    expect(b).toMatchObject({ attempts: 0 });

    // not due yet: nothing runs
    h.outbox.wake();
    await settle(h);
    expect(h.execute).toHaveBeenCalledTimes(1);

    // due: runs again with a longer wait
    h.clock.now += OUTBOX_BACKOFF_BASE_MS;
    h.outbox.wake();
    await settle(h);
    expect(h.execute).toHaveBeenCalledTimes(2);
    h.clock.now += OUTBOX_BACKOFF_BASE_MS; // only the first wait: the second is twice as long
    h.outbox.wake();
    await settle(h);
    expect(h.execute).toHaveBeenCalledTimes(2);
  });

  it("coming back online makes a backed-off item due, after the minimum spacing since its last try", async () => {
    const h = harness({ net: { online: true }, results: () => ({ type: "retry", code: "timeout" }) });
    await h.outbox.setUser("u1");
    await h.outbox.enqueue(story());
    await settle(h);
    expect(h.execute).toHaveBeenCalledTimes(1);
    h.clock.now += OUTBOX_MIN_SPACING_MS;
    h.outbox.wake({ resetBackoff: true });
    await settle(h);
    expect(h.execute).toHaveBeenCalledTimes(2);
  });

  it("a flapping connection cannot hammer the server: wakes inside the spacing do not retry", async () => {
    const h = harness({ net: { online: true }, results: () => ({ type: "retry", code: "network" }) });
    await h.outbox.setUser("u1");
    await h.outbox.enqueue(story());
    await settle(h);
    expect(h.execute).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 20; i++) {
      h.clock.now += 100; // online / offline / online ... within two seconds
      h.outbox.wake({ resetBackoff: true });
      await settle(h);
    }
    expect(h.execute).toHaveBeenCalledTimes(1);
    h.clock.now += OUTBOX_MIN_SPACING_MS;
    h.outbox.wake({ resetBackoff: true });
    await settle(h);
    expect(h.execute).toHaveBeenCalledTimes(2);
  });

  it("connection-class failures never park an item (they retry until sent or the 7-day limit)", async () => {
    for (const code of ["network", "timeout", "server_error", "rate_limited", "offline", "upload_timeout", "storage_unavailable"]) {
      const h = harness({ net: { online: true }, results: () => ({ type: "retry", code }) });
      await h.outbox.setUser("u1");
      await h.outbox.enqueue(story());
      for (let i = 0; i < OUTBOX_MAX_ATTEMPTS * 2; i++) {
        h.clock.now += 10 * 60_000;
        h.outbox.wake();
        await settle(h);
      }
      expect(h.execute.mock.calls.length, code).toBeGreaterThanOrEqual(OUTBOX_MAX_ATTEMPTS * 2);
      expect(h.outbox.getSnapshot().items[0], code).toMatchObject({ state: "queued", attempts: 0 });
    }
  });

  it("a hard failure parks the item (no retry loop) and the pass goes on to the next", async () => {
    const h = harness({
      results: (ctx) => (ctx.item.label === "bad" ? { type: "hard", code: "moderation" } : { type: "ok" }),
    });
    await h.outbox.setUser("u1");
    await h.outbox.enqueue(story({ label: "bad" }));
    h.clock.now += 1;
    await h.outbox.enqueue(story({ label: "good" }));
    h.net.online = true;
    h.outbox.wake({ resetBackoff: true });
    await settle(h);
    const items = h.outbox.getSnapshot().items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ label: "bad", state: "failed", errorCode: "moderation" });
    const calls = h.execute.mock.calls.length;
    h.outbox.wake({ resetBackoff: true });
    await settle(h);
    expect(h.execute.mock.calls.length).toBe(calls);
  });

  it("Retry puts a parked item back; after a refusal its uploaded files are uploaded again, after a connection failure kept", async () => {
    const code = "moderation";
    const h = harness({
      net: { online: true },
      results: async (ctx) => {
        await ctx.saveUpload("media", { url: "https://cdn/1.jpg" });
        return code === "moderation" ? { type: "hard", code } : { type: "ok" };
      },
    });
    await h.outbox.setUser("u1");
    const saved = await h.outbox.enqueue(story());
    if (!saved.ok) throw new Error("x");
    await settle(h);
    expect(h.outbox.getSnapshot().items[0].state).toBe("failed");

    let resultAtRetry: string | undefined = "unset";
    h.execute.mockImplementation(async (ctx: ExecuteContext) => {
      resultAtRetry = ctx.item.uploads[0].result?.url;
      return { type: "ok" };
    });
    await h.outbox.retry(saved.id);
    await settle(h);
    expect(resultAtRetry).toBeUndefined(); // the server may have deleted it: uploaded again
    expect(h.outbox.getSnapshot().items).toHaveLength(0);
  });

  it("keeps finished uploads when the failure was only the connection", async () => {
    const h = harness({ net: { online: true } });
    h.execute.mockImplementation(async (ctx: ExecuteContext) => {
      await ctx.saveUpload("media", { url: "https://cdn/kept.jpg" });
      return { type: "hard", code: "unauthorized" };
    });
    await h.outbox.setUser("u1");
    const saved = await h.outbox.enqueue(story());
    if (!saved.ok) throw new Error("x");
    await settle(h);
    let at: string | undefined;
    h.execute.mockImplementation(async (ctx: ExecuteContext) => ((at = ctx.item.uploads[0].result?.url), { type: "ok" }));
    await h.outbox.retry(saved.id);
    await settle(h);
    expect(at).toBe("https://cdn/kept.jpg");
  });

  it("presign_failed retries for a long window (one try in four counts) and then parks", async () => {
    const h = harness({ net: { online: true }, results: () => ({ type: "retry", code: "presign_failed" }) });
    await h.outbox.setUser("u1");
    await h.outbox.enqueue(story());
    for (let i = 0; i < OUTBOX_MAX_ATTEMPTS * OUTBOX_PRESIGN_COUNT_EVERY + 5; i++) {
      h.clock.now += 10 * 60_000;
      h.outbox.wake();
      await settle(h);
    }
    expect(h.execute).toHaveBeenCalledTimes(OUTBOX_MAX_ATTEMPTS * OUTBOX_PRESIGN_COUNT_EVERY);
    expect(h.outbox.getSnapshot().items[0]).toMatchObject({ state: "failed", errorCode: "presign_failed" });
  });

  it("aborted never uses an attempt", async () => {
    const h = harness({ net: { online: true }, results: () => ({ type: "retry", code: "aborted" }) });
    await h.outbox.setUser("u1");
    await h.outbox.enqueue(story());
    for (let i = 0; i < OUTBOX_MAX_ATTEMPTS * 3; i++) {
      h.clock.now += 10 * 60_000;
      h.outbox.wake();
      await settle(h);
    }
    expect(h.execute.mock.calls.length).toBeGreaterThanOrEqual(OUTBOX_MAX_ATTEMPTS * 3);
    expect(h.outbox.getSnapshot().items[0]).toMatchObject({ state: "queued", attempts: 0 });
  });

  it("stale_deployment retries for a long window, says why while it waits, then stops hammering (parks)", async () => {
    const h = harness({ net: { online: true }, results: () => ({ type: "retry", code: "stale_deployment" }) });
    await h.outbox.setUser("u1");
    await h.outbox.enqueue(story());
    await settle(h);
    expect(h.outbox.getSnapshot().items[0]).toMatchObject({ state: "queued", errorCode: "stale_deployment" });
    for (let i = 0; i < OUTBOX_MAX_ATTEMPTS * OUTBOX_CAPPED_COUNT_EVERY * 3; i++) {
      h.clock.now += 10 * 60_000;
      h.outbox.wake();
      await settle(h);
    }
    expect(h.execute).toHaveBeenCalledTimes(OUTBOX_MAX_ATTEMPTS * OUTBOX_CAPPED_COUNT_EVERY);
    expect(h.outbox.getSnapshot().items[0]).toMatchObject({ state: "failed", errorCode: "stale_deployment" });
  });

  it("interleaved failures do not change which presign failures count (own counter per code)", async () => {
    let n = 0;
    const h = harness({ net: { online: true }, results: () => ({ type: "retry", code: n++ % 2 === 0 ? "presign_failed" : "network" }) });
    await h.outbox.setUser("u1");
    await h.outbox.enqueue(story());
    for (let i = 0; i < OUTBOX_MAX_ATTEMPTS * OUTBOX_CAPPED_COUNT_EVERY * 2 + 10; i++) {
      h.clock.now += 10 * 60_000;
      h.outbox.wake();
      await settle(h);
    }
    // every 4th presign failure counts: the 10th counted one is the 40th presign failure = try number 79
    expect(h.execute).toHaveBeenCalledTimes((OUTBOX_MAX_ATTEMPTS * OUTBOX_CAPPED_COUNT_EVERY - 1) * 2 + 1);
    expect(h.outbox.getSnapshot().items[0]).toMatchObject({ state: "failed", errorCode: "presign_failed" });
  });

  it("an item stored by the first release (no counters) still works", async () => {
    const storage = durableStorage();
    const first = harness({ storage });
    await first.outbox.setUser("u1");
    await first.outbox.enqueue(story());
    const [stored] = await storage.list();
    const legacy = { ...stored } as Record<string, unknown>;
    delete legacy.capCounts;
    delete legacy.retries;
    delete legacy.lastTryAt;
    await storage.update(legacy as never);
    const h = harness({ storage, net: { online: true }, results: () => ({ type: "retry", code: "presign_failed" }) });
    await h.outbox.setUser("u1");
    await settle(h);
    expect(h.outbox.getSnapshot().items[0]).toMatchObject({ state: "queued", errorCode: "presign_failed", attempts: 0 });
  });

  it("genuinely hard codes still park on the first try", async () => {
    for (const code of ["moderation", "too_large", "invalid", "unauthorized", "forbidden", "storage_rejected"]) {
      const h = harness({ net: { online: true }, results: () => ({ type: "hard", code }) });
      await h.outbox.setUser("u1");
      await h.outbox.enqueue(story());
      await settle(h);
      expect(h.execute, code).toHaveBeenCalledTimes(1);
      expect(h.outbox.getSnapshot().items[0], code).toMatchObject({ state: "failed", errorCode: code });
    }
  });

  it("retryCountsTowardCap: the rules in one place", () => {
    for (const code of ["network", "timeout", "server_error", "rate_limited", "offline", "upload_timeout", "storage_unavailable", "aborted"]) {
      expect(retryCountsTowardCap(code, 4), code).toBe(false);
    }
    for (const code of ["presign_failed", "stale_deployment"]) {
      expect(retryCountsTowardCap(code, 1), code).toBe(false);
      expect(retryCountsTowardCap(code, OUTBOX_CAPPED_COUNT_EVERY), code).toBe(true);
    }
  });

  it("an executor that throws is a retry, never a crash", async () => {
    const h = harness({
      net: { online: true },
      results: () => {
        throw new Error("boom");
      },
    });
    await h.outbox.setUser("u1");
    await h.outbox.enqueue(story());
    await settle(h);
    expect(h.outbox.getSnapshot().items[0]).toMatchObject({ state: "queued", errorCode: "server_error" });
  });

  it("discarding an item that is being sent aborts the try and records nothing", async () => {
    let release: (r: ExecuteResult) => void = () => {};
    let signal: AbortSignal | undefined;
    const h = harness({
      net: { online: true },
      results: (ctx) => {
        signal = ctx.signal;
        return new Promise<ExecuteResult>((resolve) => (release = resolve));
      },
    });
    await h.outbox.setUser("u1");
    const saved = await h.outbox.enqueue(story());
    if (!saved.ok) throw new Error("x");
    await vi.waitFor(() => expect(h.execute).toHaveBeenCalled());
    await h.outbox.discard(saved.id);
    expect(signal?.aborted).toBe(true);
    release({ type: "retry", code: "aborted" });
    await settle(h);
    expect(h.outbox.getSnapshot().items).toHaveLength(0);
  });
});

describe("per-user isolation", () => {
  it("another account never sends or sees an item, and it is still there when the owner is back", async () => {
    const storage = durableStorage();
    const a = harness({ storage });
    await a.outbox.setUser("user-a");
    await a.outbox.enqueue(story());
    a.outbox.stop();

    const seen: string[] = [];
    const b = harness({ storage, net: { online: true }, results: (ctx) => (seen.push(ctx.item.userId), { type: "ok" }) });
    await b.outbox.setUser("user-b");
    await settle(b);
    expect(seen).toEqual([]);
    expect(b.outbox.getSnapshot().items).toHaveLength(0);
    expect(await storage.list()).toHaveLength(1);

    await b.outbox.setUser("user-a");
    await settle(b);
    expect(seen).toEqual(["user-a"]);
    expect(await storage.list()).toHaveLength(0);
  });

  it("refuses to save when nobody is signed in", async () => {
    const h = harness();
    expect(await h.outbox.enqueue(story())).toEqual({ ok: false, code: "signed_out" });
  });

  it("limits how many items one person can have waiting", async () => {
    const h = harness();
    await h.outbox.setUser("u1");
    for (let i = 0; i < OUTBOX_MAX_ITEMS; i++) {
      expect((await h.outbox.enqueue(story({ uploads: [], fields: [] }))).ok).toBe(true);
    }
    expect(await h.outbox.enqueue(story({ uploads: [], fields: [] }))).toEqual({ ok: false, code: "limit" });
  });
});

describe("storage that cannot hold it", () => {
  it("a quota error keeps the item in memory and says so, and it still sends", async () => {
    const storage = durableStorage();
    storage.failNextPut = Object.assign(new Error("full"), { name: "QuotaExceededError" });
    const h = harness({ storage, net: { online: true } });
    await h.outbox.setUser("u1");
    const saved = await h.outbox.enqueue(story());
    expect(saved).toMatchObject({ ok: true, durable: false, memoryReason: "quota" });
    expect(h.outbox.getSnapshot().items[0]?.durable ?? false).toBe(false);
    await settle(h);
    expect(h.execute).toHaveBeenCalledTimes(1);
    expect(h.outbox.getSnapshot().items).toHaveLength(0);
  });

  it("no IndexedDB at all: memory only, flagged for the stale-build hold", async () => {
    const h = harness({ storage: null });
    await h.outbox.setUser("u1");
    const saved = await h.outbox.enqueue(story());
    expect(saved).toMatchObject({ ok: true, durable: false, memoryReason: "unavailable" });
    expect(h.outbox.getSnapshot().memoryOnlyPending).toBe(true);
  });

  it("an item too large for the device store is kept in memory without trying it", async () => {
    const storage = durableStorage();
    const big = { size: OUTBOX_MAX_DURABLE_BYTES + 1, type: "video/mp4", name: "v.mp4" } as unknown as File;
    const h = harness({ storage });
    await h.outbox.setUser("u1");
    const saved = await h.outbox.enqueue(story({ uploads: [{ id: "media", role: "media", uploadKind: "story-video", file: big }] }));
    expect(saved).toMatchObject({ ok: true, durable: false, memoryReason: "too_large" });
    expect(storage.puts).toBe(0);
  });

  it("an unreadable file is refused instead of being queued as if saved", async () => {
    const storage = durableStorage();
    storage.failNextPut = Object.assign(new Error("gone"), { code: "file_unreadable" });
    const h = harness({ storage });
    await h.outbox.setUser("u1");
    expect(await h.outbox.enqueue(story())).toEqual({ ok: false, code: "file_unreadable" });
    expect(h.outbox.getSnapshot().items).toHaveLength(0);
  });

  it("a finished upload is stored as its result, with no bytes", async () => {
    const h = harness();
    await h.outbox.setUser("u1");
    const saved = await h.outbox.enqueue(
      story({ uploads: [{ id: "media", role: "media", uploadKind: "story-image", file: new File(["x"], "a.jpg"), result: { url: "https://cdn/a.jpg" } }] }),
    );
    if (!saved.ok) throw new Error("x");
    h.net.online = true;
    let file: File | null | undefined;
    h.execute.mockImplementation(async (ctx: ExecuteContext) => ((file = await ctx.getFile("media")), { type: "ok" }));
    h.outbox.wake({ resetBackoff: true });
    await settle(h);
    expect(file).toBeNull();
  });
});

describe("one worker at a time", () => {
  it("a second tab sharing the lock does not run the same item", async () => {
    const storage = durableStorage();
    const lock = createMemoryLock();
    let release: (r: ExecuteResult) => void = () => {};
    const a = harness({
      storage,
      lock,
      net: { online: true },
      results: () => new Promise<ExecuteResult>((resolve) => (release = resolve)),
    });
    const b = harness({ storage, lock, net: { online: true } });
    await a.outbox.setUser("u1");
    await b.outbox.setUser("u1");
    await a.outbox.enqueue(story());
    await vi.waitFor(() => expect(a.execute).toHaveBeenCalledTimes(1));

    b.outbox.wake();
    await b.outbox.whenIdle();
    expect(b.execute).not.toHaveBeenCalled();

    release({ type: "ok" });
    await a.outbox.whenIdle();
    expect(a.execute).toHaveBeenCalledTimes(1);
    expect(await storage.list()).toHaveLength(0);
  });

  it("the other tab takes over once the first is done", async () => {
    const storage = durableStorage();
    const lock = createMemoryLock();
    const a = harness({ storage, lock });
    const b = harness({ storage, lock, net: { online: true } });
    await a.outbox.setUser("u1");
    await b.outbox.setUser("u1");
    await a.outbox.enqueue(story());
    await settle(a);
    await b.outbox.refresh();
    b.outbox.wake({ resetBackoff: true });
    await settle(b);
    expect(b.execute).toHaveBeenCalledTimes(1);
  });
});

describe("age limit", () => {
  it("drops an item older than seven days with a notice, and keeps a younger one", async () => {
    const storage = durableStorage();
    const clock = { now: 10_000_000_000 };
    const a = harness({ storage, clock });
    await a.outbox.setUser("u1");
    await a.outbox.enqueue(story({ label: "old" }));
    clock.now += OUTBOX_MAX_AGE_MS - 1000;
    await a.outbox.enqueue(story({ label: "young" }));
    await settle(a);
    a.outbox.stop();

    clock.now += 2000; // now "old" is past the limit by a second
    const b = harness({ storage, clock, net: { online: true } });
    await b.outbox.setUser("u1");
    await settle(b);
    const labels = b.execute.mock.calls.map((c) => (c[0] as ExecuteContext).item.label);
    expect(labels).toEqual(["young"]);
    expect(b.outbox.getSnapshot().droppedCount).toBe(1);
    b.outbox.dismissDropped();
    expect(b.outbox.getSnapshot().droppedCount).toBe(0);
  });
});

describe("what the page can read", () => {
  it("reports processing while an item runs and notifies subscribers", async () => {
    let release: (r: ExecuteResult) => void = () => {};
    const h = harness({ net: { online: true }, results: () => new Promise<ExecuteResult>((resolve) => (release = resolve)) });
    const listener = vi.fn();
    h.outbox.subscribe(listener);
    await h.outbox.setUser("u1");
    await h.outbox.enqueue(story());
    await vi.waitFor(() => expect(h.outbox.getSnapshot().processing).toBe(true));
    expect(h.outbox.getSnapshot().items[0].state).toBe("uploading");
    expect(listener).toHaveBeenCalled();
    release({ type: "ok" });
    await settle(h);
    expect(h.outbox.getSnapshot().processing).toBe(false);
  });

  it("gives the same snapshot object while nothing changed (useSyncExternalStore)", async () => {
    const h = harness();
    await h.outbox.setUser("u1");
    await h.outbox.enqueue(story());
    const first = h.outbox.getSnapshot();
    h.outbox.wake();
    await settle(h);
    expect(h.outbox.getSnapshot()).toBe(first);
  });
});

describe("no hot loops", () => {
  it("offline: the timer waits for the slow poll (or the online event), never every half second", async () => {
    const h = harness({ net: { online: false } });
    await h.outbox.setUser("u1");
    await h.outbox.enqueue(story());
    await settle(h);
    // five minutes of timers firing as they are scheduled
    let waited = 0;
    let wakes = 0;
    while (waited < 5 * 60_000 && wakes < 200) {
      const timer = h.timers[h.timers.length - 1];
      expect(timer.ms).toBeGreaterThanOrEqual(OUTBOX_POLL_MS);
      waited += timer.ms;
      h.clock.now += timer.ms;
      wakes++;
      timer.fn();
      await settle(h);
    }
    expect(wakes).toBeLessThanOrEqual(11);
    expect(h.execute).not.toHaveBeenCalled();
  });

  it("another tab holds the lock: the timer is the slow poll, and nothing is tried here", async () => {
    const busy = { runExclusive: async () => ({ ran: false as const }) };
    const h = harness({ net: { online: true }, lock: busy as unknown as ReturnType<typeof createMemoryLock> });
    await h.outbox.setUser("u1");
    await h.outbox.enqueue(story());
    await settle(h);
    for (let i = 0; i < 10; i++) {
      const timer = h.timers[h.timers.length - 1];
      expect(timer.ms).toBe(OUTBOX_POLL_MS);
      h.clock.now += timer.ms;
      timer.fn();
      await settle(h);
    }
    expect(h.execute).not.toHaveBeenCalled();
  });
});

describe("account switch", () => {
  it("aborts the running item of the previous account; it stays pinned to its owner and is sent only for them", async () => {
    let release: (r: ExecuteResult) => void = () => {};
    let signal: AbortSignal | null = null;
    const h = harness({
      net: { online: true },
      results: (ctx) => {
        signal = ctx.signal;
        return new Promise<ExecuteResult>((resolve) => (release = resolve));
      },
    });
    await h.outbox.setUser("a");
    await h.outbox.enqueue(story({ label: "a's post" }));
    await vi.waitFor(() => expect(h.outbox.getSnapshot().processing).toBe(true));
    const keyA = h.execute.mock.calls[0][0].item.clientRequestId;

    await h.outbox.setUser("b");
    expect(signal!.aborted).toBe(true);
    release({ type: "retry", code: "aborted" });
    await settle(h);

    // B sees nothing of A's post, and nothing was sent for B
    expect(h.outbox.getSnapshot().items).toHaveLength(0);
    expect(h.execute).toHaveBeenCalledTimes(1);

    // A signs back in: the same item goes out with the same key, and the aborted try did not use an attempt
    h.execute.mockImplementation(async () => ({ type: "ok" }) as ExecuteResult);
    await h.outbox.setUser("a");
    await settle(h);
    expect(h.execute).toHaveBeenCalledTimes(2);
    const second = h.execute.mock.calls[1][0].item;
    expect(second.clientRequestId).toBe(keyA);
    expect(second.attempts).toBe(1);
  });

  it("signing out aborts the running item too", async () => {
    let signal: AbortSignal | null = null;
    const h = harness({
      net: { online: true },
      results: (ctx) => {
        signal = ctx.signal;
        return new Promise<ExecuteResult>(() => {});
      },
    });
    await h.outbox.setUser("a");
    await h.outbox.enqueue(story());
    await vi.waitFor(() => expect(h.outbox.getSnapshot().processing).toBe(true));
    await h.outbox.setUser(null);
    expect(signal!.aborted).toBe(true);
  });
});

describe("lock lost mid-run", () => {
  it("aborts the running try and puts the item back untouched (the other tab takes over)", async () => {
    let lostCtl: AbortController | null = null;
    const lock = {
      runExclusive: async <T,>(fn: (lost: AbortSignal, verify: () => boolean) => Promise<T>) => {
        const c = new AbortController();
        lostCtl = c;
        return { ran: true as const, value: await fn(c.signal, () => !c.signal.aborted) };
      },
    };
    let release: (r: ExecuteResult) => void = () => {};
    let signal: AbortSignal | null = null;
    const h = harness({
      net: { online: true },
      lock: lock as unknown as ReturnType<typeof createMemoryLock>,
      results: (ctx) => {
        signal = ctx.signal;
        return new Promise<ExecuteResult>((resolve) => (release = resolve));
      },
    });
    await h.outbox.setUser("u1");
    await h.outbox.enqueue(story());
    await vi.waitFor(() => expect(h.outbox.getSnapshot().processing).toBe(true));
    lostCtl!.abort();
    expect(signal!.aborted).toBe(true);
    release({ type: "retry", code: "aborted" });
    await settle(h);
    expect(h.outbox.getSnapshot().items[0]).toMatchObject({ state: "queued", attempts: 0 });
  });
});

describe("lost lock: never overwrite what the other tab wrote", () => {
  function lostLock() {
    let ctl: AbortController | null = null;
    const lock = {
      runExclusive: async <T,>(fn: (lost: AbortSignal, verify: () => boolean) => Promise<T>) => {
        const c = new AbortController();
        ctl = c;
        return { ran: true as const, value: await fn(c.signal, () => !c.signal.aborted) };
      },
    };
    return { lock: lock as unknown as ReturnType<typeof createMemoryLock>, abort: () => ctl!.abort() };
  }

  async function run(afterOtherTab: (storage: ReturnType<typeof durableStorage>) => Promise<void>) {
    const storage = durableStorage();
    const l = lostLock();
    let release: (r: ExecuteResult) => void = () => {};
    const h = harness({ storage, lock: l.lock, net: { online: true }, results: () => new Promise<ExecuteResult>((resolve) => (release = resolve)) });
    await h.outbox.setUser("u1");
    await h.outbox.enqueue(story());
    await vi.waitFor(() => expect(h.outbox.getSnapshot().processing).toBe(true));
    await afterOtherTab(storage);
    l.abort();
    release({ type: "retry", code: "aborted" });
    await settle(h);
    return { h, storage };
  }

  it("the other tab moved the item on: its copy stays, ours is dropped", async () => {
    const { h, storage } = await run(async (storage) => {
      const [stored] = await storage.list();
      await storage.update({ ...stored, state: "sending", attempts: 2, updatedAt: stored.updatedAt + 5 });
    });
    const [stored] = await storage.list();
    expect(stored).toMatchObject({ state: "sending", attempts: 2 });
    expect(h.outbox.getSnapshot().items[0]).toMatchObject({ state: "sending", attempts: 2 });
  });

  it("the other tab finished it: nothing is written back, nothing resurrected", async () => {
    const { h, storage } = await run(async (storage) => {
      const [stored] = await storage.list();
      await storage.remove(stored.id);
    });
    expect(await storage.list()).toHaveLength(0);
    expect(h.outbox.getSnapshot().items).toHaveLength(0);
  });

  it("nobody else wrote: it goes back to queued untouched", async () => {
    const { h, storage } = await run(async () => {});
    const [stored] = await storage.list();
    expect(stored).toMatchObject({ state: "queued", attempts: 0 });
    expect(h.outbox.getSnapshot().items[0]).toMatchObject({ state: "queued", attempts: 0 });
  });
});

describe("storage persistence and free space", () => {
  const big = (mb: number): EnqueueInput =>
    story({ uploads: [{ id: "media", role: "media", uploadKind: "story-video", file: new File([new Uint8Array(mb * 1024 * 1024)], "v.mp4", { type: "video/mp4" }) }] });

  function withStorage(extra: { estimate?: () => Promise<{ quota?: number; usage?: number } | null>; requestPersist?: () => Promise<boolean | null> }) {
    const timers: { fn: () => void; ms: number }[] = [];
    const outbox = new PostOutbox({
      storage: durableStorage(),
      lock: createMemoryLock(),
      execute: async () => ({ type: "ok" }),
      isOnline: () => false,
      random: () => 1,
      setTimer: (fn, ms) => (timers.push({ fn, ms }), timers.length),
      clearTimer: () => {},
      ...extra,
    });
    /** Lets the quiet moment after a pass pass: fires the persistence timer(s). */
    const quietMoment = async () => {
      for (const t of timers.filter((x) => x.ms === OUTBOX_PERSIST_DELAY_MS)) t.fn();
      await new Promise((r) => setTimeout(r, 0));
    };
    return Object.assign(outbox, { quietMoment });
  }

  it("never asks inside the save (the Post tap); asks once, a quiet moment after the first save is done", async () => {
    const requestPersist = vi.fn(async () => true as boolean | null);
    const outbox = withStorage({ requestPersist });
    await outbox.setUser("u1");
    await outbox.enqueue(story());
    await outbox.whenIdle();
    expect(requestPersist).not.toHaveBeenCalled();
    await outbox.quietMoment();
    expect(requestPersist).toHaveBeenCalledTimes(1);
    await outbox.enqueue(story());
    await outbox.whenIdle();
    await outbox.quietMoment();
    expect(requestPersist).toHaveBeenCalledTimes(1); // once per session
    expect(outbox.getSnapshot().atRisk).toBe(false);
  });

  it("asks at start-up when the outbox already has items, and survives a throwing request", async () => {
    const storage = durableStorage();
    const base = { storage, lock: createMemoryLock(), execute: async () => ({ type: "ok" }) as ExecuteResult, isOnline: () => false, setTimer: () => 0, clearTimer: () => {} };
    const first = new PostOutbox(base);
    await first.setUser("u1");
    await first.enqueue(story());
    const requestPersist = vi.fn(async (): Promise<boolean | null> => {
      throw new Error("nope");
    });
    const second = new PostOutbox({ ...base, requestPersist });
    await second.setUser("u1");
    await second.whenIdle();
    expect(requestPersist).toHaveBeenCalledTimes(1);
    expect(second.getSnapshot().items).toHaveLength(1);
  });

  it("denied persistence marks only a LARGE saved file as at risk, and shows nothing otherwise", async () => {
    const small = withStorage({ requestPersist: async () => false });
    await small.setUser("u1");
    await small.enqueue(story());
    await small.whenIdle();
    await small.quietMoment();
    expect(small.getSnapshot().atRisk).toBe(false);

    const large = withStorage({ requestPersist: async () => false });
    await large.setUser("u1");
    await large.enqueue(big(OUTBOX_AT_RISK_BYTES / 1024 / 1024 + 1));
    await large.whenIdle();
    await large.quietMoment();
    await vi.waitFor(() => expect(large.getSnapshot().atRisk).toBe(true));
  });

  it("not enough free space for a large video: kept in memory with the quota reason, before any write is tried", async () => {
    const outbox = withStorage({ estimate: async () => ({ quota: 100 * 1024 * 1024, usage: 95 * 1024 * 1024 }) });
    await outbox.setUser("u1");
    const saved = await outbox.enqueue(big(OUTBOX_ESTIMATE_FROM_BYTES / 1024 / 1024 + 1));
    expect(saved).toMatchObject({ ok: true, durable: false, memoryReason: "quota" });
  });

  it("enough space (or an unknown estimate) saves it durably", async () => {
    const mb = OUTBOX_ESTIMATE_FROM_BYTES / 1024 / 1024 + 1;
    const enough = withStorage({ estimate: async () => ({ quota: 10_000 * 1024 * 1024, usage: 0 }) });
    await enough.setUser("u1");
    expect(await enough.enqueue(big(mb))).toMatchObject({ ok: true, durable: true });
    const unknown = withStorage({ estimate: async () => null });
    await unknown.setUser("u1");
    expect(await unknown.enqueue(big(mb))).toMatchObject({ ok: true, durable: true });
    const throwing = withStorage({
      estimate: async () => {
        throw new Error("x");
      },
    });
    await throwing.setUser("u1");
    expect(await throwing.enqueue(big(mb))).toMatchObject({ ok: true, durable: true });
  });

  it("small files are never checked against the estimate", async () => {
    const estimate = vi.fn(async () => ({ quota: 1, usage: 1 }));
    const outbox = withStorage({ estimate });
    await outbox.setUser("u1");
    expect(await outbox.enqueue(story())).toMatchObject({ ok: true, durable: true });
    expect(estimate).not.toHaveBeenCalled();
  });
});

describe("lost lock while this tab's own write is still in flight", () => {
  it("does not mistake its own pending write for the other tab's: the item goes back to queued", async () => {
    const inner = durableStorage();
    let openGate: () => void = () => {};
    const gate = new Promise<void>((resolve) => (openGate = resolve));
    const slow: OutboxStorage = {
      durable: true,
      list: () => inner.list(),
      put: (item, blobs) => inner.put(item, blobs),
      update: async (item) => {
        if (item.state === "sending") await gate;
        return inner.update(item);
      },
      getBlob: (a, b) => inner.getBlob(a, b),
      remove: (id) => inner.remove(id),
    };
    let ctl: AbortController | null = null;
    const lock = {
      runExclusive: async <T,>(fn: (lost: AbortSignal, verify: () => boolean) => Promise<T>) => {
        const c = new AbortController();
        ctl = c;
        return { ran: true as const, value: await fn(c.signal, () => !c.signal.aborted) };
      },
    };
    let release: (r: ExecuteResult) => void = () => {};
    const h = harness({
      storage: slow,
      lock: lock as unknown as ReturnType<typeof createMemoryLock>,
      net: { online: true },
      results: (ctx) => {
        ctx.setPhase("sending"); // fires a write that is still pending below
        return new Promise<ExecuteResult>((resolve) => (release = resolve));
      },
    });
    await h.outbox.setUser("u1");
    await h.outbox.enqueue(story());
    await vi.waitFor(() => expect(h.execute).toHaveBeenCalledTimes(1));
    ctl!.abort();
    release({ type: "retry", code: "aborted" });
    setTimeout(openGate, 20); // the pending write lands while the engine is waiting for it
    await settle(h);
    const [stored] = await inner.list();
    expect(stored).toMatchObject({ state: "queued", attempts: 0 });
    expect(h.outbox.getSnapshot().items[0]).toMatchObject({ state: "queued", attempts: 0 });
  });
});
