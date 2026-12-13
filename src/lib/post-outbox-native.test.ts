import { describe, expect, it, vi } from "vitest";
import {
  PostOutbox,
  createMemoryStorage,
  type EnqueueInput,
  type ExecuteContext,
  type ExecuteResult,
  type NativeResult,
  type NativeUploader,
  type OutboxItem,
} from "@/lib/post-outbox";
import { createMemoryLock } from "@/lib/post-outbox-lock";

// The executor module pulls in the whole upload client (and through it server code); only its two constants matter here.
vi.mock("@/lib/post-outbox-exec", () => ({ OUTBOX_PRIVATE_FIELD_PREFIX: "__", OUTBOX_URL_IMAGES_FIELD: "__urlImages" }));
import { createNativeUploader, nativeFieldFor, nativeFields, STAGE_CHUNK_BYTES } from "@/lib/post-outbox-native";

// The hand-off to the native background uploader, with a mocked plugin: when an item is handed over, that the web worker
// then leaves it alone, how each kind of native result is reconciled, and what sign-out / discard do.

const STORY: EnqueueInput = {
  kind: "story",
  destination: "story",
  label: "hi",
  fields: [["mediaType", "IMAGE"]],
  uploads: [{ id: "media", role: "media", uploadKind: "story-image", file: new File(["abc"], "a.jpg", { type: "image/jpeg" }) }],
  clientRequestId: "req-aaaaaaaa",
};

function fakeNative(overrides: Partial<NativeUploader> = {}) {
  const handed: OutboxItem[] = [];
  const state = { results: [] as NativeResult[], active: [] as string[] | null, outcome: "ok" as "ok" | "later" | "unreadable" };
  const native: NativeUploader & { handed: OutboxItem[]; state: typeof state } = {
    handed,
    state,
    isAvailable: () => true,
    handOff: vi.fn(async (item) => {
      if (state.outcome === "ok") handed.push(item);
      return state.outcome;
    }),
    cancel: vi.fn(async () => {}),
    cancelForUser: vi.fn(async () => {}),
    // drain keeps results until they are acknowledged, like the real plugin
    drain: vi.fn(async () => [...state.results]),
    ack: vi.fn(async (ids: string[]) => {
      state.results = state.results.filter((r) => !ids.includes(r.id));
    }),
    active: vi.fn(async () => state.active),
    kick: vi.fn(async () => {}),
    ...overrides,
  };
  return native;
}

function setup(options: { native?: NativeUploader; online?: boolean; execute?: (ctx: ExecuteContext) => ExecuteResult } = {}) {
  const net = { online: options.online ?? false };
  let id = 0;
  const execute = vi.fn(async (ctx: ExecuteContext) => (options.execute ? options.execute(ctx) : ({ type: "ok" } as ExecuteResult)));
  const onNativeSent = vi.fn();
  const outbox = new PostOutbox({
    storage: createMemoryStorage(),
    lock: createMemoryLock(),
    execute,
    isOnline: () => net.online,
    now: () => 1_000_000,
    random: () => 1,
    setTimer: () => 1,
    clearTimer: () => {},
    makeId: () => `item-${++id}`,
    native: options.native,
    onNativeSent,
  });
  return { outbox, execute, net, onNativeSent };
}

async function items(outbox: PostOutbox) {
  await outbox.whenIdle();
  return outbox.getSnapshot().items;
}

describe("hand-off conditions", () => {
  it("hands an item queued OFFLINE to the native uploader and stops retrying it in the web worker", async () => {
    const native = fakeNative();
    const { outbox, execute, net } = setup({ native, online: false });
    await outbox.setUser("u1");
    await outbox.enqueue(STORY);
    // enqueue starts the hand-off itself (offline); wait for it.
    await vi.waitFor(() => expect(outbox.getSnapshot().items[0]?.handedOff).toBe(true));
    expect(native.handOff).toHaveBeenCalledTimes(1);
    expect((await items(outbox))[0]).toMatchObject({ handedOff: true, state: "queued" });
    // Back online: the web worker leaves the item alone.
    net.online = true;
    outbox.wake({ resetBackoff: true });
    await outbox.whenIdle();
    expect(execute).not.toHaveBeenCalled();
  });

  it("does NOT hand over a fresh item while online (the web worker sends it right away)", async () => {
    const native = fakeNative();
    const { outbox, execute } = setup({ native, online: true });
    await outbox.setUser("u1");
    await outbox.enqueue(STORY);
    await outbox.whenIdle();
    expect(native.handOff).not.toHaveBeenCalled();
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("hands over an item whose try failed for a reason time may fix", async () => {
    const native = fakeNative();
    const { outbox } = setup({ native, online: true, execute: () => ({ type: "retry", code: "server_error" }) });
    await outbox.setUser("u1");
    await outbox.enqueue(STORY);
    await outbox.whenIdle();
    // The pass that failed hands the item over once it ends.
    await vi.waitFor(() => expect(outbox.getSnapshot().items[0]?.handedOff).toBe(true));
    expect(native.handOff).toHaveBeenCalledTimes(1);
  });

  it("does not hand over a parked (failed) item, and leaves the item with the web when native cannot take it now", async () => {
    const native = fakeNative();
    native.state.outcome = "later";
    const { outbox } = setup({ native, online: false });
    await outbox.setUser("u1");
    await outbox.enqueue(STORY);
    await outbox.handOffWaiting();
    expect((await items(outbox))[0].handedOff).toBe(false);
  });

  it("with the app leaving the front, hands over every unsent item even while online", async () => {
    const native = fakeNative();
    const { outbox } = setup({ native, online: true, execute: () => ({ type: "retry", code: "network" }) });
    await outbox.setUser("u1");
    await outbox.enqueue(STORY);
    await outbox.whenIdle();
    await outbox.enqueue({ ...STORY, clientRequestId: "req-bbbbbbbb" });
    await outbox.whenIdle();
    native.handed.length = 0;
    await outbox.handOffWaiting({ background: true });
    const all = await items(outbox);
    expect(all.every((i) => i.handedOff)).toBe(true);
  });

  it("is inert without a plugin (browsers, iOS builds without it)", async () => {
    const { outbox } = setup({ native: undefined, online: false });
    await outbox.setUser("u1");
    await outbox.enqueue(STORY);
    await outbox.handOffWaiting({ background: true });
    expect((await items(outbox))[0].handedOff).toBe(false);
    const gone = fakeNative({ isAvailable: () => false });
    const second = setup({ native: gone, online: false });
    await second.outbox.setUser("u1");
    await second.outbox.enqueue(STORY);
    await second.outbox.handOffWaiting({ background: true });
    expect(gone.handOff).not.toHaveBeenCalled();
  });
});

// eslint-disable-next-line @typescript-eslint/no-unused-vars
async function handedItem(native: ReturnType<typeof fakeNative>, online = false) {
  const h = setup({ native, online });
  await h.outbox.setUser("u1");
  await h.outbox.enqueue(STORY);
  await h.outbox.handOffWaiting();
  const [item] = await items(h.outbox);
  return { ...h, id: item.id };
}

describe("reconciling native results", () => {
  it("sent: the item is removed and the page is told", async () => {
    const native = fakeNative();
    const { outbox, id, onNativeSent } = await handedItem(native);
    native.state.results = [{ id, ok: true }];
    await outbox.reconcileNative();
    expect(outbox.getSnapshot().items).toHaveLength(0);
    expect(onNativeSent).toHaveBeenCalledTimes(1);
  });

  it("a refusal: parked as failed with its code (Retry / Discard), no longer handed off", async () => {
    const native = fakeNative();
    const { outbox, id } = await handedItem(native);
    native.state.results = [{ id, ok: false, code: "moderation" }];
    await outbox.reconcileNative();
    expect(outbox.getSnapshot().items[0]).toMatchObject({ state: "failed", errorCode: "moderation", handedOff: false });
  });

  it("token refused / expired / cancelled: back into the web queue, due now", async () => {
    for (const code of ["unauthorized", "token_expired", "cancelled", "forbidden"]) {
      const native = fakeNative();
      const { outbox, id, execute, net } = await handedItem(native);
      net.online = true;
      native.state.results = [{ id, ok: false, code }];
      await outbox.reconcileNative();
      await outbox.whenIdle();
      expect(execute, code).toHaveBeenCalledTimes(1); // the web worker sends it itself
      expect(outbox.getSnapshot().items.find((i) => i.id === id)?.handedOff ?? false, code).toBe(false);
    }
  });

  it("a job that vanished from the native queue without a result goes back to the web queue", async () => {
    const native = fakeNative();
    const { outbox } = await handedItem(native);
    native.state.active = [];
    await outbox.reconcileNative();
    expect(outbox.getSnapshot().items[0].handedOff).toBe(false);
  });

  it("an unknown native queue (list failed) changes nothing", async () => {
    const native = fakeNative();
    const { outbox } = await handedItem(native);
    native.state.active = null;
    await outbox.reconcileNative();
    expect(outbox.getSnapshot().items[0].handedOff).toBe(true);
  });

  it("a result for an item that no longer exists is ignored", async () => {
    const native = fakeNative();
    const { outbox, onNativeSent } = await handedItem(native);
    native.state.results = [{ id: "ghost", ok: true }];
    await outbox.reconcileNative();
    expect(outbox.getSnapshot().items).toHaveLength(1);
    expect(onNativeSent).not.toHaveBeenCalled();
  });
});

describe("sign-out and discard", () => {
  it("a change of signed-in user cancels that user's native jobs and takes their items back", async () => {
    const native = fakeNative();
    const { outbox } = setup({ native, online: false });
    await outbox.setUser("u1");
    await outbox.enqueue(STORY);
    await outbox.handOffWaiting();
    await outbox.setUser("u2");
    expect(native.cancelForUser).toHaveBeenCalledWith("u1");
    await outbox.setUser("u1");
    expect((await items(outbox))[0].handedOff).toBe(false);
  });

  it("an unmount / brief missing member (user null) does NOT cancel native jobs", async () => {
    const native = fakeNative();
    const { outbox } = setup({ native, online: false });
    await outbox.setUser("u1");
    await outbox.enqueue(STORY);
    await outbox.handOffWaiting();
    await outbox.setUser(null);
    await outbox.setUser("u1");
    expect(native.cancelForUser).not.toHaveBeenCalled();
  });

  it("acknowledges applied results, and a late result for a discarded item shows nothing but is acknowledged", async () => {
    const native = fakeNative();
    const { outbox, onNativeSent } = await handedItem(native);
    const id = outbox.getSnapshot().items[0].id;
    await outbox.discard(id);
    native.state.results = [{ id, ok: true }];
    await outbox.reconcileNative();
    expect(onNativeSent).not.toHaveBeenCalled();
    expect(native.ack).toHaveBeenCalledWith([id]);
    expect(native.state.results).toHaveLength(0);
  });

  it("asks which jobs are still queued BEFORE reading finished results", async () => {
    const order: string[] = [];
    const native = fakeNative({
      active: vi.fn(async () => {
        order.push("active");
        return [] as string[];
      }),
      drain: vi.fn(async () => {
        order.push("drain");
        return [];
      }),
    });
    const { outbox } = await handedItem(native);
    order.length = 0;
    await outbox.reconcileNative();
    expect(order).toEqual(["active", "drain"]);
  });

  it("reconcileNative is single-flight: concurrent calls apply a result once", async () => {
    const native = fakeNative();
    const { outbox, onNativeSent } = await handedItem(native);
    const id = outbox.getSnapshot().items[0].id;
    native.state.results = [{ id, ok: true }];
    await Promise.all([outbox.reconcileNative(), outbox.reconcileNative(), outbox.reconcileNative()]);
    expect(onNativeSent).toHaveBeenCalledTimes(1);
  });

  it("a first sign-in (no previous user) cancels nothing", async () => {
    const native = fakeNative();
    const { outbox } = setup({ native });
    await outbox.setUser("u1");
    expect(native.cancelForUser).not.toHaveBeenCalled();
  });

  it("discarding a handed-off item cancels its native job", async () => {
    const native = fakeNative();
    const { outbox } = setup({ native, online: false });
    await outbox.setUser("u1");
    await outbox.enqueue(STORY);
    await outbox.handOffWaiting();
    const [item] = await items(outbox);
    await outbox.discard(item.id);
    expect(native.cancel).toHaveBeenCalledWith(item.id);
  });
});

describe("the native uploader adapter", () => {
  function adapter(overrides: { token?: { token: string; expiresAt: number } | null; frame?: File | null } = {}) {
    const calls: string[] = [];
    const plugin = {
      stageChunk: vi.fn(async (o: { fileId: string; first: boolean }) => void calls.push(`stage:${o.fileId}:${o.first}`)),
      enqueue: vi.fn(async () => void calls.push("enqueue")),
      cancel: vi.fn(async () => void calls.push("cancel")),
      cancelForUser: vi.fn(async () => {}),
      list: vi.fn(async () => ({ jobs: [{ id: "a", userId: "u1" }, { id: "b", userId: "u2" }] })),
      drain: vi.fn(async () => ({ results: [{ id: "a", userId: "u1", ok: false, code: "moderation" }] })),
      ack: vi.fn(async () => {}),
      kick: vi.fn(async () => {}),
    };
    const clearTokens = vi.fn();
    const uploader = createNativeUploader({
      plugin,
      origin: "https://yukon3t.com",
      tokenFor: async () => (overrides.token === undefined ? { token: "ykbg_x", expiresAt: 9 } : overrides.token),
      captureFrame: async () => ({ frame: overrides.frame === undefined ? new File(["f"], "frame.jpg", { type: "image/jpeg" }) : overrides.frame }),
      resizeImage: async (f) => f,
      clearTokens,
      available: () => true,
    });
    return { uploader, plugin, calls, clearTokens };
  }

  function item(partial: Partial<OutboxItem>): OutboxItem {
    return {
      id: "item-1",
      userId: "u1",
      kind: "story",
      destination: "story",
      label: "",
      clientRequestId: "req-aaaaaaaa",
      fields: [["mediaType", "VIDEO"]],
      uploads: [
        { id: "media", role: "media", uploadKind: "story-video", name: "v.mp4", type: "video/mp4", size: 3, hasBytes: true },
        { id: "thumb", role: "thumb", uploadKind: "video-thumb", name: "frame.jpg", type: "image/jpeg", size: 0, hasBytes: false, deriveFrameOf: "media" },
      ],
      state: "queued",
      attempts: 0,
      createdAt: 1,
      updatedAt: 1,
      nextAttemptAt: 0,
      durable: true,
      ...partial,
    };
  }

  const getFile = async () => new File(["vid"], "v.mp4", { type: "video/mp4" });

  it("stages every file, then enqueues with the mapped fields and the token", async () => {
    const { uploader, plugin, calls } = adapter();
    expect(await uploader.handOff(item({}), getFile)).toBe("ok");
    expect(calls).toEqual(["stage:media:true", "stage:thumb:true", "enqueue"]);
    const sent = (plugin.enqueue.mock.calls as unknown as unknown[][])[0][0] as { token: string; files: { fileId: string; field: string }[]; origin: string };
    expect(sent.token).toBe("ykbg_x");
    expect(sent.origin).toBe("https://yukon3t.com");
    expect(sent.files.map((f) => [f.fileId, f.field])).toEqual([["media", "mediaUrl"], ["thumb", "mediaThumbnailUrl"]]);
  });

  it("stages a big file in several chunks, the first marked first", async () => {
    const { uploader, plugin } = adapter();
    const big = new File([new Uint8Array(STAGE_CHUNK_BYTES * 2 + 5)], "v.mp4", { type: "video/mp4" });
    await uploader.handOff(item({ uploads: [item({}).uploads[0]] }), async () => big);
    const firsts = plugin.stageChunk.mock.calls.map((c) => (c[0] as { first: boolean }).first);
    expect(firsts).toEqual([true, false, false]);
  });

  it("leaves the item with the web when there is no token, a Story's frame cannot be made, or a file is gone", async () => {
    expect(await adapter({ token: null }).uploader.handOff(item({}), getFile)).toBe("later");
    const noFrame = adapter({ frame: null });
    expect(await noFrame.uploader.handOff(item({}), getFile)).toBe("later");
    expect(noFrame.plugin.enqueue).not.toHaveBeenCalled();
    expect(noFrame.plugin.cancel).toHaveBeenCalled(); // staged pieces are removed
    const gone = adapter();
    expect(await gone.uploader.handOff(item({}), async () => null)).toBe("unreadable");
  });

  it("skips a poster frame the post can do without (Muse / Post)", async () => {
    const { uploader, plugin } = adapter({ frame: null });
    const muse = item({ kind: "muse", uploads: [
      { id: "video", role: "video", uploadKind: "muse-video", name: "v.mp4", type: "video/mp4", size: 3, hasBytes: true },
      { id: "thumb", role: "thumb", uploadKind: "video-thumb", name: "frame.jpg", type: "image/jpeg", size: 0, hasBytes: false, deriveFrameOf: "video" },
    ] });
    expect(await uploader.handOff(muse, getFile)).toBe("ok");
    expect(((plugin.enqueue.mock.calls as unknown as unknown[][])[0][0] as { files: unknown[] }).files).toHaveLength(1);
  });

  it("passes finished uploads as URLs without staging bytes, and the pasted image URLs as the array tail", async () => {
    const { uploader, plugin, calls } = adapter();
    const post = item({
      kind: "post",
      fields: [["content", "x"], ["mediaType", "IMAGE"], ["__urlImages", JSON.stringify(["https://x/y.png"])]],
      uploads: [{ id: "image0", role: "image", uploadKind: "post-image", name: "a.webp", type: "image/webp", size: 1, hasBytes: false, result: { url: "https://r2/a.webp" } }],
    });
    expect(await uploader.handOff(post, getFile)).toBe("ok");
    expect(calls).toEqual(["enqueue"]);
    const sent = (plugin.enqueue.mock.calls as unknown as unknown[][])[0][0] as { files: { resultUrl: string; asArray: boolean }[]; arrayTail: string[]; fields: [string, string][] };
    expect(sent.files[0]).toMatchObject({ resultUrl: "https://r2/a.webp", asArray: true });
    expect(sent.arrayTail).toEqual(["https://x/y.png"]);
    expect(sent.fields.map((f) => f[0])).toEqual(["content", "mediaType"]);
  });

  it("maps drain / list results to the engine's shapes, per user, and clears tokens on cancelForUser", async () => {
    const { uploader, clearTokens } = adapter();
    expect(await uploader.drain("u1")).toEqual([{ id: "a", ok: false, code: "moderation" }]);
    expect(await uploader.active("u1")).toEqual(["a"]);
    await uploader.cancelForUser("u1");
    expect(clearTokens).toHaveBeenCalled();
  });

  it("maps roles to form fields exactly like the web executor", () => {
    expect(nativeFieldFor("muse", "audio")).toEqual({ field: "audioUrl" });
    expect(nativeFieldFor("post", "image")).toEqual({ field: "mediaUrls", asArray: true });
    expect(nativeFieldFor("collab", "media")).toBeNull();
    expect(nativeFields(item({ fields: [["a", "1"], ["__x", "2"]] })).fields).toEqual([["a", "1"]]);
  });
});
