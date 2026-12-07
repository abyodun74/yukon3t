import { beforeEach, describe, expect, it, vi } from "vitest";

// createPost (actions/circles.ts) for photo/video posts against a mocked database and storage. Since 2026-12-07 the only
// automatic check is for child sexual abuse material (sexual/minors on each photo / the video frame): a post is
// published at once or rejected, never held, and a failure on our side is never reported as a content rejection.

const ME = "cme00000000001";
const R2 = "https://media.example.com";
const VIDEO_URL = `${R2}/post-video/${ME}/v1.mp4`;
const THUMB_URL = `${R2}/video-thumb/${ME}/t1.jpg`;

type Check = { source: string; result: { allowed: boolean; flaggedCategories: string[]; apiError?: string } };

const user = { id: ME, email: "me@example.com", isAdmin: false };
const csamMediaChecks = vi.fn<(input: unknown) => Promise<Check[]>>();
const checkUploadedSize = vi.fn<(input: { key: string }) => Promise<string>>();
const deleteOwnedObject = vi.fn();
const postCreate = vi.fn();
const auditLogCreate = vi.fn();
const afterPostCreated = vi.fn();
const createStreamCopy = vi.fn();

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/auth-guards", () => ({ requireVerifiedUser: async () => user, requireUser: async () => user }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => true }));
vi.mock("@/lib/device-id", () => ({ getDeviceId: async () => null, getDeviceLabel: async () => "test" }));
vi.mock("@/lib/device-trust", () => ({
  evaluateDevice: async () => ({ status: "known" }),
  trustDevice: vi.fn(),
  touchKnownDevice: vi.fn(),
}));
vi.mock("@/lib/device-challenge", () => ({ createDeviceChallenge: vi.fn(), verifyDeviceChallenge: vi.fn() }));
vi.mock("@/lib/moderation", () => ({
  moderateImage: vi.fn(),
  csamMediaChecks: (input: unknown) => csamMediaChecks(input),
  CSAM_MODERATION_CATEGORIES: new Set(["sexual/minors"]),
}));
vi.mock("@/lib/storage", async () => {
  const actual = await vi.importActual<typeof import("@/lib/storage")>("@/lib/storage");
  return {
    MEDIA_LIMITS: { "post-image": 1, "post-video": 1, "video-thumb": 1, "circle-cover": 1 },
    verifyUploadedSize: vi.fn(),
    checkUploadedSize: (input: { key: string }) => checkUploadedSize(input),
    worstUploadedSizeCheck: actual.worstUploadedSizeCheck,
    deleteObject: vi.fn(),
    deleteOwnedObject: (...a: unknown[]) => deleteOwnedObject(...a),
    keyFromPublicUrl: (url: string) => (url.startsWith(R2) ? url.slice(R2.length + 1) : null),
  };
});
vi.mock("@/lib/cloudflare-stream", () => ({
  isStreamConfigured: () => true,
  createStreamCopy: (url: string) => createStreamCopy(url),
}));
vi.mock("@/lib/feed-category", () => ({
  classifyPostCategory: async () => ({ category: "GENERAL", embedding: null }),
}));
vi.mock("@/lib/post-created", () => ({ afterPostCreated: (a: unknown) => afterPostCreated(a) }));
vi.mock("@/lib/notify-subscribers", () => ({ notifySubscribers: vi.fn() }));
vi.mock("@/lib/embeddings", () => ({ updateCircleEmbedding: vi.fn() }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/realtime-server", () => ({ publishEvent: vi.fn(), notifyBadgeChange: vi.fn() }));
vi.mock("@/lib/notify-push", () => ({ pushActivityNotification: vi.fn() }));
vi.mock("@/lib/blocks", () => ({ isBlockedWithAny: async () => false }));
vi.mock("@/lib/error-tracking", () => ({ captureError: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    post: {
      findUnique: async () => null,
      create: (args: { data: Record<string, unknown> }) => postCreate(args),
    },
    auditLog: { create: (args: unknown) => auditLogCreate(args) },
    $transaction: async (ops: unknown) => (Array.isArray(ops) ? Promise.all(ops) : ops),
  },
}));

const { createPost } = await import("@/app/actions/circles");

function videoPost(over: Record<string, string> = {}) {
  const fd = new FormData();
  fd.set("content", "my screen recording");
  fd.set("mediaType", "VIDEO");
  fd.set("videoUrl", VIDEO_URL);
  fd.set("videoThumbnailUrl", THUMB_URL);
  fd.set("videoDurationSeconds", "20");
  for (const [k, v] of Object.entries(over)) fd.set(k, v);
  return fd;
}

const clean = (): Check[] => [{ source: "video frame", result: { allowed: true, flaggedCategories: [] } }];

beforeEach(() => {
  vi.clearAllMocks();
  checkUploadedSize.mockResolvedValue("ok");
  csamMediaChecks.mockResolvedValue(clean());
  postCreate.mockImplementation(async ({ data }) => ({ id: "cpost0000000001", ...data }));
  createStreamCopy.mockResolvedValue("stream-uid");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("createPost: the CSAM check is the only automatic check", () => {
  it("publishes a clean video at once, checking only the frame (never the caption)", async () => {
    const result = await createPost(videoPost());
    expect(result).toEqual({ error: null });
    expect(csamMediaChecks).toHaveBeenCalledWith({ imageUrls: [], thumbnailUrl: THUMB_URL });
    expect(postCreate.mock.calls[0][0].data.moderationStatus).toBe("PUBLISHED");
    expect(auditLogCreate).not.toHaveBeenCalled();
    expect(deleteOwnedObject).not.toHaveBeenCalled();
  });

  it("never holds: a frame flagged for anything but sexual/minors still publishes", async () => {
    csamMediaChecks.mockResolvedValue([
      { source: "video frame", result: { allowed: false, flaggedCategories: ["violence", "sexual"] } },
    ]);
    const result = await createPost(videoPost());
    expect(result).toEqual({ error: null });
    expect(postCreate.mock.calls[0][0].data.moderationStatus).toBe("PUBLISHED");
    expect(auditLogCreate).not.toHaveBeenCalled();
    expect(afterPostCreated).toHaveBeenCalledWith(expect.objectContaining({ moderationStatus: "PUBLISHED" }));
  });

  it("a long video publishes at once: no long-video review, no Stream copy, no review columns", async () => {
    const result = await createPost(videoPost({ videoDurationSeconds: "1200" }));
    expect(result).toEqual({ error: null });
    const data = postCreate.mock.calls[0][0].data;
    expect(data.moderationStatus).toBe("PUBLISHED");
    expect(data.videoLongReviewNeeded).toBeUndefined();
    expect(data.videoModeratedAt).toBeUndefined();
    expect(data.videoStreamUid).toBeUndefined();
    expect(createStreamCopy).not.toHaveBeenCalled();
  });

  it("a text post is not checked at all", async () => {
    const fd = new FormData();
    fd.set("content", "anything at all");
    expect(await createPost(fd)).toEqual({ error: null });
    expect(csamMediaChecks).not.toHaveBeenCalled();
    expect(postCreate.mock.calls[0][0].data.moderationStatus).toBe("PUBLISHED");
  });

  it("rejects and deletes at once sexual content involving minors, keeping only a record without media", async () => {
    csamMediaChecks.mockResolvedValue([
      { source: "video frame", result: { allowed: false, flaggedCategories: ["sexual/minors"] } },
    ]);
    const result = await createPost(videoPost());
    expect(result).toEqual({ error: "moderation" });
    expect(postCreate).not.toHaveBeenCalled();
    expect(deleteOwnedObject).toHaveBeenCalledWith(`post-video/${ME}/v1.mp4`, ME);
    expect(deleteOwnedObject).toHaveBeenCalledWith(`video-thumb/${ME}/t1.jpg`, ME);
    expect(auditLogCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        targetId: ME,
        action: "CONTENT_REMOVED",
        performedBy: "system:media-moderation-reject",
        reason: expect.stringContaining("video frame: sexual/minors"),
      }),
    });
    expect(auditLogCreate.mock.calls[0][0].data.reason).not.toContain("post:");
  });

  it("a moderation API failure is not a rejection: the post goes through (fails open)", async () => {
    csamMediaChecks.mockResolvedValue([
      { source: "video frame", result: { allowed: true, flaggedCategories: ["moderation_api_error"], apiError: "unavailable" } },
    ]);
    const result = await createPost(videoPost());
    expect(result).toEqual({ error: null });
    expect(postCreate.mock.calls[0][0].data.moderationStatus).toBe("PUBLISHED");
  });
});

describe("createPost: upload check", () => {
  it("R2 unreachable: a retry message, nothing deleted, no moderation verdict", async () => {
    checkUploadedSize.mockImplementation(async ({ key }) => (key.startsWith("post-video") ? "unavailable" : "ok"));
    const result = await createPost(videoPost());
    expect(result).toEqual({ error: "upload_check_failed" });
    expect(deleteOwnedObject).not.toHaveBeenCalled();
    expect(csamMediaChecks).not.toHaveBeenCalled();
    expect(postCreate).not.toHaveBeenCalled();
  });

  it("upload not found (never finished): the same retry message", async () => {
    checkUploadedSize.mockImplementation(async ({ key }) => (key.startsWith("video-thumb") ? "missing" : "ok"));
    expect(await createPost(videoPost())).toEqual({ error: "upload_check_failed" });
  });

  it("a real size problem is still too_large, and the uploads are cleaned up", async () => {
    checkUploadedSize.mockImplementation(async ({ key }) => (key.startsWith("post-video") ? "too_large" : "unavailable"));
    expect(await createPost(videoPost())).toEqual({ error: "too_large" });
    expect(deleteOwnedObject).toHaveBeenCalled();
  });
});
