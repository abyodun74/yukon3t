import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Lost-media risk (Sentry "media_upload_failed:post:timeout:timeout", 2026-11): once a createPost request carrying a
// draft's uploads has been sent, the post may exist, so none of those uploads may be deleted from the page afterwards,
// whichever way the draft is abandoned (attachment removed or replaced, composer closed, draft replaced or its failed
// card dismissed), and even after a later attempt of the same draft is refused or times out. Uploads no createPost was
// ever sent with (the lease ran out while uploading) stay discardable, so they don't pile up as orphans. These drive
// the real attempt controller, submitCreatePost, upload-client.ts and failed-post-draft.ts the way PostComposer does,
// against a fake presign route, R2 and /api/posts.

const discardUploads = vi.hoisted(() => vi.fn(async (keys: string[]) => ({ error: null, count: keys.length })));

vi.mock("@/app/actions/media", () => ({
  startMultipartUpload: vi.fn(),
  completeMultipartUpload: vi.fn(),
  abortMultipartUpload: vi.fn(async () => ({ error: null })),
  discardUploads: (keys: string[]) => discardUploads(keys),
  requestPrivateAvatarUpload: vi.fn(),
}));
vi.mock("@/app/actions/view-once", () => ({ requestViewOnceUpload: vi.fn() }));

import { discardUpload, pendingUploadPhase, prefetchUpload, releaseUploads, uploadFileDirect } from "@/lib/upload-client";
import { isUploadKeyPinned, resetUploadPinsForTests } from "@/lib/upload-pins";
import { createAttemptController, type AttemptBodyResult } from "@/lib/post-submit-attempt";
import { submitCreatePost } from "@/lib/post-create-client";
import { dropFailedPostDraft, stashFailedPostDraft, takeFailedPostDraft, type FailedPostDraft } from "@/lib/failed-post-draft";

let keyCounter = 0;
let putGate: Promise<void> | null = null;

beforeEach(() => {
  discardUploads.mockClear();
  resetUploadPinsForTests();
  takeFailedPostDraft();
  putGate = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: { body?: string }) => {
      if (url === "/api/uploads/presign") {
        const items = (JSON.parse(String(init.body)) as { items: { kind: string }[] }).items.map((it) => {
          const key = `${it.kind}/u1/f${++keyCounter}.mp4`;
          return { error: null, uploadUrl: `https://r2.example/${key}`, publicUrl: `https://media.example/${key}`, key, headers: {} };
        });
        return new Response(JSON.stringify({ error: null, items }), { status: 200 });
      }
      if (putGate) await putGate;
      return new Response(null, { status: 200 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const settle = () => new Promise((r) => setTimeout(r, 30));
const video = (name = "clip.mp4") => new File([new Uint8Array([1, 2, 3, 4])], name, { type: "video/mp4" });

const json = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });
const refused = json(200, { error: "moderation" });
const serverError = json(500, { error: "server_error" });
const network = async (): Promise<Response> => {
  throw new Error("offline");
};
const hang = () => new Promise<Response>(() => {});

/**
 * One PostComposer attempt over `file`: the real attempt controller (its lease fired by hand), uploadFileDirect,
 * the "lease ran out while uploading" check, submitCreatePost with the upload keys, and on failure releaseUploads.
 * `creates` answers /api/posts try by try. `leaseDuring` fires the lease while the upload is held, or right after
 * the first createPost try was sent.
 */
async function composerAttempt(
  controller: ReturnType<typeof createAttemptController> & { fire(): void },
  file: File,
  creates: Array<() => Promise<Response>>,
  leaseDuring: "upload" | "create" | null = null,
) {
  const createFetch = vi.fn(async () => (creates.shift() ?? network)());
  // "upload": collecting the uploads (a PUT, or a poster frame) is held until after the lease has fired.
  const hold = { open: () => {} };
  const held = leaseDuring === "upload" ? new Promise<void>((r) => (hold.open = r)) : Promise.resolve();
  if (leaseDuring === "upload") putGate = held;
  const ticket = controller.begin({ fingerprint: "fp", leaseMs: 1000, newKey: () => "key-aaaaaaaa" })!;
  let keys: string[] = [];
  const run = controller.execute(ticket, async ({ signal }): Promise<AttemptBodyResult<string>> => {
    const [result] = await Promise.all([uploadFileDirect(file, "post-video"), held]);
    if (!result.ok) return { ok: false, failure: { step: "put", code: result.error, outcome: "no_post" } };
    keys = [result.key];
    if (signal.aborted) return { ok: false, failure: { step: "timeout", code: "timeout", outcome: "no_post" } };
    const sending = submitCreatePost(new FormData(), {
      signal,
      uploadKeys: keys,
      fetchImpl: createFetch as unknown as typeof fetch,
      sleep: async () => {},
    });
    if (leaseDuring === "create") controller.fire();
    const answer = await sending;
    return answer.kind === "error"
      ? { ok: false, failure: { step: "create", code: answer.code, outcome: answer.outcome } }
      : { ok: true, value: answer.kind };
  });
  if (leaseDuring === "upload") {
    await settle();
    controller.fire();
  }
  const r = await run;
  if (r.status === "failed") releaseUploads([file]);
  hold.open(); // the upload finishes after the lease ran out and the files were handed back
  putGate = null;
  await settle();
  return { result: r, createFetch, keys: () => keys };
}

function makeController() {
  let fire: () => void = () => {};
  const c = createAttemptController({ setTimer: (fn) => ((fire = fn), 1), clearTimer: () => {}, visibility: null });
  return Object.assign(c, { fire: () => fire() });
}

/** The key the file's eager upload resolved to, without taking it. */
async function keyOf(file: File) {
  const r = await uploadFileDirect(file, "post-video");
  releaseUploads([file]);
  if (!r.ok) throw new Error("no upload");
  return r.key;
}

function draft(localId: string, file: File): FailedPostDraft {
  return {
    localId,
    content: "x",
    visibility: null,
    images: [],
    urlImages: [],
    video: file,
    videoDurationSeconds: null,
    nativeVideoUpload: null,
    embedUrl: null,
    pendingGif: null,
    backgroundStyle: null,
    musicTrack: null,
    message: "m",
    advice: "retry",
  };
}

describe("uploads a createPost was sent with are never deleted from the page", () => {
  it("a refusal on the first try still lets removing the attachment delete the upload", async () => {
    const file = video();
    prefetchUpload(file, "post-video");
    const a = await composerAttempt(makeController(), file, [refused]);
    expect(a.result.status).toBe("failed");
    discardUpload(file);
    await settle();
    expect(discardUploads).toHaveBeenCalledWith(a.keys());
  });

  it("a network error on every try (outcome unknown): removing the attachment deletes nothing", async () => {
    const file = video();
    prefetchUpload(file, "post-video");
    const a = await composerAttempt(makeController(), file, [network, network, network]);
    expect(a.createFetch).toHaveBeenCalledTimes(3);
    discardUpload(file);
    await settle();
    expect(discardUploads).not.toHaveBeenCalled();
  });

  it("a refusal on a later try (an earlier try may have stored it) keeps the upload", async () => {
    const file = video();
    prefetchUpload(file, "post-video");
    const a = await composerAttempt(makeController(), file, [serverError, refused]);
    expect(a.createFetch).toHaveBeenCalledTimes(2);
    discardUpload(file);
    await settle();
    expect(discardUploads).not.toHaveBeenCalled();
  });

  it("the lease runs out while createPost is in flight: kept, and still kept once the stale request settles", async () => {
    const file = video();
    prefetchUpload(file, "post-video");
    const a = await composerAttempt(makeController(), file, [hang], "create");
    expect(a.result).toMatchObject({ status: "failed", failure: { step: "timeout", outcome: "unknown" } });
    discardUpload(file);
    await settle();
    expect(discardUploads).not.toHaveBeenCalled();
  });

  it("device step-up keeps the uploads pinned (conservative)", async () => {
    const file = video();
    prefetchUpload(file, "post-video");
    const a = await composerAttempt(makeController(), file, [
      json(200, { error: "device_verification_required", challengeId: "c1" }),
    ]);
    expect(a.result.status).toBe("ok");
    expect(isUploadKeyPinned(a.keys()[0])).toBe(true);
  });

  it("the edited draft's next attempt refused outright doesn't unpin what an earlier attempt sent", async () => {
    const file = video();
    prefetchUpload(file, "post-video");
    const c = makeController();
    const first = await composerAttempt(c, file, [network, network, network]);
    const second = await composerAttempt(c, file, [refused]);
    expect(second.keys()).toEqual(first.keys()); // the retry reused the stored upload
    discardUpload(file);
    await settle();
    expect(discardUploads).not.toHaveBeenCalled();
  });

  it("sent in attempt 1, then attempt 2 times out before sending: still kept", async () => {
    const file = video();
    prefetchUpload(file, "post-video");
    const c = makeController();
    const first = await composerAttempt(c, file, [network, network, network]);
    const key = first.keys()[0];
    // Attempt 2 reuses the stored upload but its lease fires while it is still collecting (e.g. a poster frame), so
    // nothing is sent this time.
    const second = await composerAttempt(c, file, [refused], "upload");
    expect(second.result).toMatchObject({ status: "failed", failure: { step: "timeout" } });
    expect(second.createFetch).not.toHaveBeenCalled();
    expect(await keyOf(file)).toBe(key);
    discardUpload(file);
    await settle();
    expect(discardUploads).not.toHaveBeenCalled();
  });
});

describe("uploads no createPost was ever sent with stay discardable (no orphans)", () => {
  it("the lease runs out while uploading: nothing is sent, even once the upload finishes; removing it deletes it", async () => {
    const file = video();
    prefetchUpload(file, "post-video");
    const a = await composerAttempt(makeController(), file, [refused], "upload");
    expect(a.result).toMatchObject({ status: "failed", failure: { step: "timeout", code: "timeout", outcome: "unknown" } });
    // The body went on after the lease and the release: the upload finished, but createPost was never sent.
    expect(a.createFetch).not.toHaveBeenCalled();
    const key = await keyOf(file);
    expect(isUploadKeyPinned(key)).toBe(false);
    discardUpload(file);
    await settle();
    expect(discardUploads).toHaveBeenCalledWith([key]);
  });
});

describe("abandoning a failed draft", () => {
  it("a newer failed draft replacing it, or dismissing its failed card, deletes nothing that was sent", async () => {
    const a = video("a.mp4");
    prefetchUpload(a, "post-video");
    await composerAttempt(makeController(), a, [network, network, network]);
    stashFailedPostDraft(draft("one", a));
    const b = video("b.mp4");
    prefetchUpload(b, "post-video");
    await composerAttempt(makeController(), b, [hang], "create");
    stashFailedPostDraft(draft("two", b)); // replaces "one": its uploads are given up
    dropFailedPostDraft("two"); // the failed card is dismissed
    await settle();
    expect(discardUploads).not.toHaveBeenCalled();
  });

  it("a replaced draft whose attempt was refused outright, or never sent, still has its upload deleted", async () => {
    const a = video("a.mp4");
    prefetchUpload(a, "post-video");
    const sentRefused = await composerAttempt(makeController(), a, [refused]);
    stashFailedPostDraft(draft("one", a));
    const b = video("b.mp4");
    prefetchUpload(b, "post-video");
    await composerAttempt(makeController(), b, [], "upload");
    const bKey = await keyOf(b);
    stashFailedPostDraft(draft("two", b)); // gives up "one"
    dropFailedPostDraft("two"); // gives up "two"
    await settle();
    expect(discardUploads).toHaveBeenCalledWith(sentRefused.keys());
    expect(discardUploads).toHaveBeenCalledWith([bKey]);
  });
});

describe("submitCreatePost pins from the fact of sending", () => {
  it("pins before the first fetch, and not at all when aborted before sending", async () => {
    let pinnedAtFetch: boolean | null = null;
    await submitCreatePost(new FormData(), {
      uploadKeys: ["post-video/u1/x.mp4"],
      fetchImpl: (async () => {
        pinnedAtFetch = isUploadKeyPinned("post-video/u1/x.mp4");
        return new Response(JSON.stringify({ error: null }), { status: 200 });
      }) as typeof fetch,
    });
    expect(pinnedAtFetch).toBe(true);
    expect(isUploadKeyPinned("post-video/u1/x.mp4")).toBe(true); // posted: kept

    const aborted = new AbortController();
    aborted.abort();
    const fetchImpl = vi.fn();
    await submitCreatePost(new FormData(), { signal: aborted.signal, uploadKeys: ["post-video/u1/y.mp4"], fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(isUploadKeyPinned("post-video/u1/y.mp4")).toBe(false);
  });

  it("a diagnostics callback that throws changes nothing", async () => {
    const answer = await submitCreatePost(new FormData(), {
      uploadKeys: ["post-video/u1/z.mp4"],
      onTry: () => {
        throw new Error("x");
      },
      fetchImpl: (async () => new Response(JSON.stringify({ error: "moderation" }), { status: 200 })) as typeof fetch,
    });
    expect(answer).toMatchObject({ kind: "error", code: "moderation", outcome: "no_post" });
    expect(isUploadKeyPinned("post-video/u1/z.mp4")).toBe(false);
  });
});

describe("PostComposer wires it (source guard)", () => {
  it("passes the upload keys to submitCreatePost", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(__dirname, "..", "components", "post-composer.tsx"), "utf8");
    expect(src).toMatch(/submitCreatePost\(fd, \{\s*signal,\s*uploadKeys: media\.keys \?\? \[\],/);
  });

  it("only the post composer (and its failed draft) hands taken uploads back; every other composer keeps them taken", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const { join } = await import("node:path");
    const root = join(__dirname, "..");
    const users = (readdirSync(root, { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".test.ts") && !/^generated[\\/]/.test(f))
      .filter((f) => /\breleaseUploads\(/.test(readFileSync(join(root, f), "utf8")))
      .map((f) => f.replace(/\\/g, "/"))
      .sort();
    expect(users).toEqual(["components/post-composer.tsx", "lib/failed-post-draft.ts", "lib/upload-client.ts"]);
  }, 30_000);
});

describe("pendingUploadPhase (lease-timeout diagnostics)", () => {
  it("names where an unfinished upload is, coarse words only", async () => {
    expect(pendingUploadPhase([])).toBe("no-files");
    let open!: () => void;
    putGate = new Promise<void>((r) => (open = r));
    const file = video("secret-name.mp4");
    prefetchUpload(file, "post-video");
    await settle();
    expect(pendingUploadPhase([file])).toBe("upload-put");
    open();
    await settle();
    expect(pendingUploadPhase([file])).toBe("uploads-settled");
  });
});
