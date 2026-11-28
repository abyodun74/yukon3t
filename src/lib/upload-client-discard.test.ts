import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Lost-media risk (Sentry "media_upload_failed:post:timeout:timeout", 2026-11): a post attempt whose outcome is unknown
// may have created the post, so none of its uploads may be deleted from the page afterwards, whichever way the draft
// is abandoned (attachment removed or replaced, composer closed, draft replaced or its failed card dismissed), and
// even after a later attempt of the same draft is refused. These drive upload-client.ts / failed-post-draft.ts the way
// PostComposer does (eager upload, submit takes it, failure hands it back) against a fake presign route and R2.

const discardUploads = vi.hoisted(() => vi.fn(async (keys: string[]) => ({ error: null, count: keys.length })));

vi.mock("@/app/actions/media", () => ({
  startMultipartUpload: vi.fn(),
  completeMultipartUpload: vi.fn(),
  abortMultipartUpload: vi.fn(async () => ({ error: null })),
  discardUploads: (keys: string[]) => discardUploads(keys),
  requestPrivateAvatarUpload: vi.fn(),
}));
vi.mock("@/app/actions/view-once", () => ({ requestViewOnceUpload: vi.fn() }));

import {
  discardUpload,
  markUploadsOutcomeUnknown,
  pendingUploadPhase,
  prefetchUpload,
  releaseUploads,
  uploadFileDirect,
} from "@/lib/upload-client";
import { pinForCreatePost, resetUploadPinsForTests } from "@/lib/upload-pins";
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

/** One composer attempt: takes the file's upload, sends createPost, then fails with `outcome`. */
async function failedAttempt(file: File, outcome: "unknown" | "no_post_first_try") {
  const result = await uploadFileDirect(file, "post-video");
  if (!result.ok) throw new Error("upload should succeed");
  const pin = pinForCreatePost([result.key]);
  pin.settle(outcome === "no_post_first_try");
  releaseUploads([file]);
  if (outcome === "unknown") markUploadsOutcomeUnknown([file]);
  await settle();
  return result.key;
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

describe("discarding the uploads of an abandoned post draft", () => {
  it("a definitive refusal still lets removing the attachment delete its upload", async () => {
    const file = video();
    prefetchUpload(file, "post-video");
    const key = await failedAttempt(file, "no_post_first_try");
    discardUpload(file);
    await settle();
    expect(discardUploads).toHaveBeenCalledWith([key]);
  });

  it("unknown outcome: removing the attachment (or closing the composer) deletes nothing", async () => {
    const file = video();
    prefetchUpload(file, "post-video");
    await failedAttempt(file, "unknown");
    discardUpload(file);
    await settle();
    expect(discardUploads).not.toHaveBeenCalled();
  });

  it("unknown outcome sticks after the edited draft's next attempt is refused outright", async () => {
    const file = video();
    prefetchUpload(file, "post-video");
    const first = await failedAttempt(file, "unknown");
    const second = await failedAttempt(file, "no_post_first_try");
    expect(second).toBe(first); // the retry reused the stored upload
    discardUpload(file);
    await settle();
    expect(discardUploads).not.toHaveBeenCalled();
  });

  it("a key sent in a createPost still in flight is never deleted (a lease ran out, the stale request goes on)", async () => {
    const file = video();
    prefetchUpload(file, "post-video");
    const result = await uploadFileDirect(file, "post-video");
    if (!result.ok) throw new Error("upload should succeed");
    pinForCreatePost([result.key]); // never settles
    releaseUploads([file]); // what the lease timeout does, before any unknown marking lands
    discardUpload(file);
    await settle();
    expect(discardUploads).not.toHaveBeenCalled();
  });

  it("a newer failed draft replacing it, or dismissing its failed card, deletes nothing after an unknown outcome", async () => {
    const a = video("a.mp4");
    prefetchUpload(a, "post-video");
    await failedAttempt(a, "unknown");
    stashFailedPostDraft(draft("one", a));
    const b = video("b.mp4");
    prefetchUpload(b, "post-video");
    await failedAttempt(b, "unknown");
    stashFailedPostDraft(draft("two", b)); // replaces "one": its uploads are given up
    dropFailedPostDraft("two"); // the failed card is dismissed
    await settle();
    expect(discardUploads).not.toHaveBeenCalled();
  });

  it("a replaced draft whose attempt was refused outright still has its upload deleted", async () => {
    const a = video("a.mp4");
    prefetchUpload(a, "post-video");
    const key = await failedAttempt(a, "no_post_first_try");
    stashFailedPostDraft(draft("one", a));
    stashFailedPostDraft(draft("two", video("b.mp4")));
    await settle();
    expect(discardUploads).toHaveBeenCalledWith([key]);
  });
});

describe("PostComposer wires it (source guard)", () => {
  it("pins before createPost is sent and marks an unknown outcome when handing uploads back", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(__dirname, "..", "components", "post-composer.tsx"), "utf8");
    const pinAt = src.indexOf("pinForCreatePost(media.keys");
    const sendAt = src.indexOf("await submitCreatePost(fd, {");
    expect(pinAt).toBeGreaterThan(0);
    expect(sendAt).toBeGreaterThan(pinAt);
    expect(src).toMatch(/pin\.settle\(nothingStored\)/);
    expect(src).toMatch(/if \(failure\.outcome === "unknown"\) markUploadsOutcomeUnknown\(files\)/);
  });

  it("only the post composer (and its failed draft) hands taken uploads back; every other composer keeps them taken", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const { join } = await import("node:path");
    const root = join(__dirname, "..");
    const users = (readdirSync(root, { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".test.ts"))
      .filter((f) => /\breleaseUploads\(/.test(readFileSync(join(root, f), "utf8")))
      .map((f) => f.replace(/\\/g, "/"))
      .sort();
    expect(users).toEqual(["components/post-composer.tsx", "lib/failed-post-draft.ts", "lib/upload-client.ts"]);
  });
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
