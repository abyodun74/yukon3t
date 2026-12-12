import { describe, expect, it, vi } from "vitest";
import { buildOutboxFormData, executeOutboxItem, type ExecDeps } from "@/lib/post-outbox-exec";
import { PostOutbox, createMemoryStorage, type EnqueueInput, type ExecuteContext, type OutboxItem } from "@/lib/post-outbox";
import { createMemoryLock } from "@/lib/post-outbox-lock";
import { museEnqueueInput, postEnqueueInput, storyEnqueueInput } from "@/lib/post-outbox-enqueue";

vi.mock("@/app/actions/media", () => ({
  discardUploads: vi.fn(async () => ({ error: null })),
  requestPrivateAvatarUpload: vi.fn(),
}));
vi.mock("@/app/actions/view-once", () => ({ requestViewOnceUpload: vi.fn() }));

// The outbox's executor with mocked routes: the real PostOutbox (memory storage) drives it, the uploads and the create
// requests are fakes, so this proves the whole offline -> online hand-off: what is uploaded, what is never uploaded
// again, which names the create route receives, and how each answer is classified.

function fakeDeps(over: Partial<ExecDeps> = {}): ExecDeps & { uploaded: string[] } {
  const uploaded: string[] = [];
  return {
    uploaded,
    uploadFile: vi.fn(async (file: File, kind: string) => {
      uploaded.push(`${kind}:${file.name}`);
      return { ok: true as const, publicUrl: `https://cdn/${kind}/${file.name}`, key: `${kind}/${file.name}` };
    }),
    captureFrame: vi.fn(async () => ({ frame: new File(["f"], "frame.jpg", { type: "image/jpeg" }), reason: null, rawDuration: 5 })),
    submitStory: vi.fn(async () => ({ ok: true as const, json: { error: null }, attempts: 1 })),
    submitMuse: vi.fn(async () => ({ ok: true as const, json: { error: null }, attempts: 1 })),
    submitCollab: vi.fn(async () => ({ ok: true as const, json: { error: null }, attempts: 1 })),
    submitPost: vi.fn(async () => ({ kind: "ok" as const })),
    ...over,
  } as ExecDeps & { uploaded: string[] };
}

async function run(input: EnqueueInput, deps: ExecDeps, online = true) {
  const net = { online };
  const executed: string[] = [];
  const outbox = new PostOutbox({
    storage: null,
    lock: createMemoryLock(),
    execute: async (ctx: ExecuteContext) => {
      const result = await executeOutboxItem(ctx, deps);
      executed.push(result.type === "ok" ? "ok" : `${result.type}:${result.code}`);
      return result;
    },
    isOnline: () => net.online,
    random: () => 1,
    setTimer: () => 0,
    clearTimer: () => {},
  });
  await outbox.setUser("u1");
  const saved = await outbox.enqueue(input);
  await outbox.whenIdle();
  await outbox.whenIdle();
  return { outbox, executed, net, saved };
}

const imageStory = () =>
  storyEnqueueInput({ file: new File(["i"], "pic.jpg", { type: "image/jpeg" }), mediaType: "IMAGE", caption: "hi", clientRequestId: "key-story-1" });

describe("Story", () => {
  it("uploads the photo and posts it with the stored key and the names the route reads", async () => {
    const deps = fakeDeps();
    const { executed, outbox } = await run(imageStory(), deps);
    expect(executed).toEqual(["ok"]);
    expect(deps.uploaded).toEqual(["story-image:pic.jpg"]);
    const fd = (deps.submitStory as ReturnType<typeof vi.fn>).mock.calls[0][0] as FormData;
    expect(fd.get("clientRequestId")).toBe("key-story-1");
    expect(fd.get("mediaType")).toBe("IMAGE");
    expect(fd.get("mediaUrl")).toBe("https://cdn/story-image/pic.jpg");
    expect(fd.get("caption")).toBe("hi");
    expect(outbox.getSnapshot().items).toHaveLength(0);
  });

  it("a video: uploads it, makes its poster frame from the stored file and uploads that", async () => {
    const deps = fakeDeps();
    const input = storyEnqueueInput({
      file: new File(["v"], "clip.mp4", { type: "video/mp4" }),
      mediaType: "VIDEO",
      caption: "",
      durationSeconds: 12.4,
      clientRequestId: "key-story-2",
    });
    const { executed } = await run(input, deps);
    expect(executed).toEqual(["ok"]);
    expect(deps.uploaded).toEqual(["story-video:clip.mp4", "video-thumb:frame.jpg"]);
    const fd = (deps.submitStory as ReturnType<typeof vi.fn>).mock.calls[0][0] as FormData;
    expect(fd.get("mediaUrl")).toBe("https://cdn/story-video/clip.mp4");
    expect(fd.get("mediaThumbnailUrl")).toBe("https://cdn/video-thumb/frame.jpg");
    expect(fd.get("videoDurationSeconds")).toBe("12");
  });

  it("an upload that already finished online is not uploaded again", async () => {
    const deps = fakeDeps();
    const input = storyEnqueueInput({
      file: new File(["v"], "clip.mp4", { type: "video/mp4" }),
      mediaType: "VIDEO",
      uploadedMediaUrl: "https://cdn/already/clip.mp4",
      uploadedThumbUrl: "https://cdn/already/frame.jpg",
      caption: "",
      clientRequestId: "key-story-3",
    });
    await run(input, deps);
    expect(deps.uploaded).toEqual([]);
    const fd = (deps.submitStory as ReturnType<typeof vi.fn>).mock.calls[0][0] as FormData;
    expect(fd.get("mediaUrl")).toBe("https://cdn/already/clip.mp4");
    expect(fd.get("mediaThumbnailUrl")).toBe("https://cdn/already/frame.jpg");
  });

  it("a video already uploaded but with no frame keeps its bytes for the frame and does not upload the video again", async () => {
    const deps = fakeDeps();
    const input = storyEnqueueInput({
      file: new File(["v"], "clip.mp4", { type: "video/mp4" }),
      mediaType: "VIDEO",
      uploadedMediaUrl: "https://cdn/already/clip.mp4",
      caption: "",
      clientRequestId: "key-story-4",
    });
    await run(input, deps);
    expect(deps.uploaded).toEqual(["video-thumb:frame.jpg"]);
  });

  it("a frame that cannot be made is a refusal (a Story needs one), not a connection retry", async () => {
    const deps = fakeDeps({ captureFrame: vi.fn(async () => ({ frame: null, reason: "timeout", rawDuration: null }) as never) });
    const input = storyEnqueueInput({ file: new File(["v"], "clip.mp4", { type: "video/mp4" }), mediaType: "VIDEO", caption: "", clientRequestId: "key-story-5" });
    const { executed, outbox } = await run(input, deps);
    expect(executed).toEqual(["hard:frameFailed"]);
    expect(outbox.getSnapshot().items[0]).toMatchObject({ state: "failed", errorCode: "frameFailed" });
    expect(deps.submitStory).not.toHaveBeenCalled();
  });

  it("an upload that fails for the connection is retried later, one the storage refuses is parked", async () => {
    const network = fakeDeps({ uploadFile: vi.fn(async () => ({ ok: false as const, error: "network" })) });
    const a = await run(imageStory(), network);
    expect(a.executed).toEqual(["retry:network"]);
    expect(a.outbox.getSnapshot().items[0]).toMatchObject({ state: "queued", errorCode: "network" });

    const rejected = fakeDeps({ uploadFile: vi.fn(async () => ({ ok: false as const, error: "storage_rejected" })) });
    const b = await run(imageStory(), rejected);
    expect(b.executed).toEqual(["hard:storage_rejected"]);
    expect(b.outbox.getSnapshot().items[0].state).toBe("failed");
  });

  it("classifies the create answer: a refusal is parked, a server error is retried", async () => {
    const refused = fakeDeps({ submitStory: vi.fn(async () => ({ ok: false as const, code: "moderation", json: null, attempts: 1 })) });
    expect((await run(imageStory(), refused)).executed).toEqual(["hard:moderation"]);
    const retry = fakeDeps({ submitStory: vi.fn(async () => ({ ok: false as const, code: "server_error", json: null, attempts: 5 })) });
    expect((await run(imageStory(), retry)).executed).toEqual(["retry:server_error"]);
    const signedOut = fakeDeps({ submitStory: vi.fn(async () => ({ ok: false as const, code: "unauthorized", json: null, attempts: 1 })) });
    expect((await run(imageStory(), signedOut)).executed).toEqual(["hard:unauthorized"]);
  });

  it("nothing is sent while the device is offline", async () => {
    const deps = fakeDeps();
    const { executed } = await run(imageStory(), deps, false);
    expect(executed).toEqual([]);
    expect(deps.uploadFile).not.toHaveBeenCalled();
    expect(deps.submitStory).not.toHaveBeenCalled();
  });
});

describe("Muse", () => {
  it("uploads video, frame and custom sound, then posts with the route's field names", async () => {
    const deps = fakeDeps();
    const input = museEnqueueInput({
      video: new File(["v"], "m.mp4", { type: "video/mp4" }),
      audio: new File(["a"], "s.mp3", { type: "audio/mpeg" }),
      caption: "yo",
      durationSeconds: 30,
      clientRequestId: "key-muse-1",
    });
    const { executed } = await run(input, deps);
    expect(executed).toEqual(["ok"]);
    const fd = (deps.submitMuse as ReturnType<typeof vi.fn>).mock.calls[0][0] as FormData;
    expect(fd.get("clientRequestId")).toBe("key-muse-1");
    expect(fd.get("videoUrl")).toBe("https://cdn/muse-video/m.mp4");
    expect(fd.get("videoThumbnailUrl")).toBe("https://cdn/video-thumb/frame.jpg");
    expect(fd.get("audioUrl")).toBe("https://cdn/muse-audio/s.mp3");
    expect(fd.get("videoDurationSeconds")).toBe("30");
    expect(fd.get("caption")).toBe("yo");
  });

  it("a poster frame that cannot be made does not stop a Muse", async () => {
    const deps = fakeDeps({ captureFrame: vi.fn(async () => ({ frame: null, reason: "timeout", rawDuration: null }) as never) });
    const input = museEnqueueInput({ video: new File(["v"], "m.mp4", { type: "video/mp4" }), caption: "", durationSeconds: 9, clientRequestId: "key-muse-2" });
    expect((await run(input, deps)).executed).toEqual(["ok"]);
    const fd = (deps.submitMuse as ReturnType<typeof vi.fn>).mock.calls[0][0] as FormData;
    expect(fd.get("videoThumbnailUrl")).toBeNull();
  });
});

describe("Feed / Circle post", () => {
  const entries = (): [string, string][] => [
    ["content", "hello world"],
    ["visibility", "PUBLIC"],
    ["circleId", "c1"],
    ["clientRequestId", "stale-key"],
    ["mediaType", "stale"],
  ];

  it("images: uploaded in order, merged with already-uploaded URL images, one key", async () => {
    const deps = fakeDeps();
    const input = postEnqueueInput({
      entries: entries(),
      mediaType: "IMAGE",
      images: [new File(["1"], "a.webp"), new File(["2"], "b.webp")],
      urlImages: ["https://other/x.jpg"],
      video: null,
      videoDurationSeconds: null,
      nativeVideo: null,
      gifUrl: null,
      embedUrl: null,
      label: "hello world",
      destination: "circle",
      clientRequestId: "key-post-1",
    });
    expect(input.fields.some(([k]) => k === "clientRequestId")).toBe(false);
    const { executed } = await run(input, deps);
    expect(executed).toEqual(["ok"]);
    const [fd, , keys] = (deps.submitPost as ReturnType<typeof vi.fn>).mock.calls[0] as [FormData, AbortSignal, string[]];
    expect(fd.get("clientRequestId")).toBe("key-post-1");
    expect(fd.get("content")).toBe("hello world");
    expect(fd.get("circleId")).toBe("c1");
    expect(fd.get("mediaType")).toBe("IMAGE");
    expect(JSON.parse(String(fd.get("mediaUrls")))).toEqual(["https://cdn/post-image/a.webp", "https://cdn/post-image/b.webp", "https://other/x.jpg"]);
    expect([...fd.keys()].some((k) => k.startsWith("__"))).toBe(false);
    expect(keys).toEqual(["post-image/a.webp", "post-image/b.webp"]);
  });

  it("images that finished uploading before the failure are not uploaded again", async () => {
    const deps = fakeDeps();
    const input = postEnqueueInput({
      entries: entries(),
      mediaType: "IMAGE",
      images: [new File(["1"], "a.webp"), new File(["2"], "b.webp")],
      urlImages: [],
      video: null,
      videoDurationSeconds: null,
      nativeVideo: null,
      gifUrl: null,
      embedUrl: null,
      uploaded: { imageUrls: ["https://cdn/done/a.webp", "https://cdn/done/b.webp"] },
      label: "x",
      destination: "feed",
      clientRequestId: "key-post-2",
    });
    await run(input, deps);
    expect(deps.uploaded).toEqual([]);
    const fd = (deps.submitPost as ReturnType<typeof vi.fn>).mock.calls[0][0] as FormData;
    expect(JSON.parse(String(fd.get("mediaUrls")))).toEqual(["https://cdn/done/a.webp", "https://cdn/done/b.webp"]);
  });

  it("a video post: video + frame + duration; a text post has empty mediaUrls", async () => {
    const deps = fakeDeps();
    const video = postEnqueueInput({
      entries: entries(),
      mediaType: "VIDEO",
      images: [],
      urlImages: [],
      video: new File(["v"], "v.mp4", { type: "video/mp4" }),
      videoDurationSeconds: 20,
      nativeVideo: null,
      gifUrl: null,
      embedUrl: null,
      label: "x",
      destination: "feed",
      clientRequestId: "key-post-3",
    });
    await run(video, deps);
    const fd = (deps.submitPost as ReturnType<typeof vi.fn>).mock.calls[0][0] as FormData;
    expect(fd.get("videoUrl")).toBe("https://cdn/post-video/v.mp4");
    expect(fd.get("videoThumbnailUrl")).toBe("https://cdn/video-thumb/frame.jpg");
    expect(fd.get("videoDurationSeconds")).toBe("20");

    const text = postEnqueueInput({
      entries: entries(),
      mediaType: "NONE",
      images: [],
      urlImages: [],
      video: null,
      videoDurationSeconds: null,
      nativeVideo: null,
      gifUrl: null,
      embedUrl: null,
      label: "x",
      destination: "feed",
      clientRequestId: "key-post-4",
    });
    const deps2 = fakeDeps();
    await run(text, deps2);
    const fd2 = (deps2.submitPost as ReturnType<typeof vi.fn>).mock.calls[0][0] as FormData;
    expect(fd2.get("mediaType")).toBe("NONE");
    expect(fd2.get("mediaUrls")).toBe("[]");
  });

  it("a new-device check cannot be answered from the outbox: parked with its own code", async () => {
    const deps = fakeDeps({ submitPost: vi.fn(async () => ({ kind: "device" as const, challengeId: "c" })) });
    const input = postEnqueueInput({
      entries: entries(), mediaType: "NONE", images: [], urlImages: [], video: null, videoDurationSeconds: null,
      nativeVideo: null, gifUrl: null, embedUrl: null, label: "x", destination: "feed", clientRequestId: "key-post-5",
    });
    expect((await run(input, deps)).executed).toEqual(["hard:device_check"]);
  });

  it("retryable and refused create answers", async () => {
    const mk = (answer: Awaited<ReturnType<ExecDeps["submitPost"]>>) => fakeDeps({ submitPost: vi.fn(async () => answer) });
    const input = () =>
      postEnqueueInput({
        entries: entries(), mediaType: "NONE", images: [], urlImages: [], video: null, videoDurationSeconds: null,
        nativeVideo: null, gifUrl: null, embedUrl: null, label: "x", destination: "feed", clientRequestId: "key-post-6",
      });
    expect((await run(input(), mk({ kind: "error", code: "timeout", outcome: "unknown", retryable: true }))).executed).toEqual(["retry:timeout"]);
    expect((await run(input(), mk({ kind: "error", code: "moderation", outcome: "no_post", retryable: false }))).executed).toEqual(["hard:moderation"]);
  });
});

describe("Collab", () => {
  it("posts every stored entry, repeated values included, with the stored key", async () => {
    const deps = fakeDeps();
    const input: EnqueueInput = {
      kind: "collab",
      destination: "collab",
      label: "t",
      fields: [["title", "t"], ["countries", "NG"], ["countries", "GH"], ["visibility", "PUBLIC"]],
      uploads: [],
      clientRequestId: "key-collab-1",
    };
    await run(input, deps);
    const fd = (deps.submitCollab as ReturnType<typeof vi.fn>).mock.calls[0][0] as FormData;
    expect(fd.getAll("countries")).toEqual(["NG", "GH"]);
    expect(fd.get("clientRequestId")).toBe("key-collab-1");
  });
});

describe("buildOutboxFormData", () => {
  it("never lets a stored entry override the key", () => {
    const item = { kind: "collab", fields: [["clientRequestId", "evil"]], uploads: [], clientRequestId: "real" } as unknown as OutboxItem;
    expect(buildOutboxFormData(item).fd.get("clientRequestId")).toBe("real");
  });
});

describe("offline, then online", () => {
  it("is saved offline with no network call, then uploaded and posted once when the network returns", async () => {
    const deps = fakeDeps();
    const net = { online: false };
    const outbox = new PostOutbox({
      storage: null,
      lock: createMemoryLock(),
      execute: (ctx) => executeOutboxItem(ctx, deps),
      isOnline: () => net.online,
      setTimer: () => 0,
      clearTimer: () => {},
    });
    await outbox.setUser("u1");
    await outbox.enqueue(imageStory());
    await outbox.whenIdle();
    expect(deps.uploadFile).not.toHaveBeenCalled();
    expect(outbox.getSnapshot().items[0]).toMatchObject({ state: "queued" });

    net.online = true;
    outbox.wake({ resetBackoff: true });
    await outbox.whenIdle();
    await outbox.whenIdle();
    expect(deps.uploadFile).toHaveBeenCalledTimes(1);
    expect(deps.submitStory).toHaveBeenCalledTimes(1);
    expect(outbox.getSnapshot().items).toHaveLength(0);
    // the memory storage is empty again
    expect(createMemoryStorage().size).toBe(0);
  });
});
