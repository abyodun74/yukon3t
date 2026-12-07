import { beforeEach, describe, expect, it, vi } from "vitest";

// createMuse against a mocked database (owner decision 2026-12-07): the only automatic check is the CSAM check on the
// still frame. sexual/minors rejects the Muse and deletes its upload; nothing else is checked or held, and the caption
// is never sent anywhere.

const ME = "cme00000000001";
const user = { id: ME, name: "Me", isAdmin: false };
const csamMediaChecks = vi.fn();
const museCreate = vi.fn();
const auditCreate = vi.fn();
const deleteOwnedUploads = vi.fn();
const notifySubscribers = vi.fn();
const createStreamCopy = vi.fn();

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth-guards", () => ({ requireVerifiedUser: async () => user, requireVerifiedViewer: async () => user }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => true }));
vi.mock("@/lib/moderation", () => ({
  csamMediaChecks: (a: unknown) => csamMediaChecks(a),
  CSAM_MODERATION_CATEGORIES: new Set(["sexual/minors"]),
}));
vi.mock("@/lib/storage", () => ({
  MEDIA_LIMITS: { "muse-video": 1, "video-thumb": 1, "muse-audio": 1 },
  MAX_STORY_VIDEO_SECONDS: 60,
  STORY_LIFETIME_MS: 86_400_000,
  verifyUploadedSize: async () => true,
  keyFromPublicUrl: (url: string) => url.split("/").pop(),
}));
vi.mock("@/lib/owned-uploads", () => ({ deleteOwnedUploads: (...a: unknown[]) => deleteOwnedUploads(...a) }));
vi.mock("@/lib/cloudflare-stream", () => ({
  isStreamConfigured: () => true,
  createStreamCopy: (...a: unknown[]) => createStreamCopy(...a),
}));
vi.mock("@/lib/notify-subscribers", () => ({ notifySubscribers: (...a: unknown[]) => notifySubscribers(...a) }));
vi.mock("@/lib/notify-push", () => ({ pushActivityNotification: vi.fn() }));
vi.mock("@/lib/realtime-server", () => ({ publishEvent: vi.fn() }));
vi.mock("@/lib/error-tracking", () => ({ captureError: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    muse: { create: (...a: unknown[]) => museCreate(...a) },
    auditLog: { create: (...a: unknown[]) => auditCreate(...a) },
  },
}));

const { createMuse } = await import("./muse");

const VIDEO = "https://media.example/u/m.mp4";
const FRAME = "https://media.example/u/m.jpg";

function form(fields: Record<string, string> = {}) {
  const fd = new FormData();
  fd.set("videoUrl", VIDEO);
  fd.set("videoThumbnailUrl", FRAME);
  fd.set("videoDurationSeconds", "20");
  fd.set("caption", "my clip");
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

const ok = (source: string) => ({ source, result: { allowed: true, flaggedCategories: [] } });
const flagged = (source: string, ...categories: string[]) => ({ source, result: { allowed: false, flaggedCategories: categories } });

beforeEach(() => {
  vi.clearAllMocks();
  museCreate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: "cmuse1", ...data }));
  auditCreate.mockResolvedValue({});
  csamMediaChecks.mockResolvedValue([ok("video frame")]);
});

describe("createMuse: the CSAM check is the only automatic check", () => {
  it("publishes a clean Muse, checking only the frame", async () => {
    expect(await createMuse(form())).toEqual({ error: null, museId: "cmuse1" });
    expect(csamMediaChecks).toHaveBeenCalledWith({ thumbnailUrl: FRAME });
    expect(museCreate.mock.calls[0][0].data.moderationStatus).toBe("PUBLISHED");
    expect(deleteOwnedUploads).not.toHaveBeenCalled();
    expect(notifySubscribers).toHaveBeenCalled();
  });

  it("never holds: a frame flagged for anything but sexual/minors still publishes", async () => {
    csamMediaChecks.mockResolvedValue([flagged("video frame", "violence/graphic", "sexual")]);
    expect(await createMuse(form())).toEqual({ error: null, museId: "cmuse1" });
    expect(museCreate.mock.calls[0][0].data.moderationStatus).toBe("PUBLISHED");
    expect(auditCreate).not.toHaveBeenCalled();
    expect(notifySubscribers).toHaveBeenCalled();
  });

  it("a long Muse publishes at once, with no long-video review or Stream copy", async () => {
    expect(await createMuse(form({ videoDurationSeconds: "200" }))).toEqual({ error: null, museId: "cmuse1" });
    const data = museCreate.mock.calls[0][0].data;
    expect(data.moderationStatus).toBe("PUBLISHED");
    expect(data.videoLongReviewNeeded).toBeUndefined();
    expect(createStreamCopy).not.toHaveBeenCalled();
  });

  it("rejects sexual content involving minors at once and deletes the upload (the one automatic deletion)", async () => {
    csamMediaChecks.mockResolvedValue([flagged("video frame", "sexual", "sexual/minors")]);
    expect(await createMuse(form())).toEqual({ error: "moderation" });
    expect(museCreate).not.toHaveBeenCalled();
    expect(deleteOwnedUploads).toHaveBeenCalledWith([VIDEO, FRAME], ME);
    expect(auditCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: "CONTENT_REMOVED", performedBy: "system:media-moderation-reject" }),
    });
  });

  it("an API failure is never a rejection", async () => {
    csamMediaChecks.mockResolvedValue([
      { source: "video frame", result: { allowed: true, flaggedCategories: ["moderation_api_error"], apiError: "unavailable" } },
    ]);
    expect(await createMuse(form())).toEqual({ error: null, museId: "cmuse1" });
  });

  it("an embed Muse is published with its caption unchecked", async () => {
    const fd = new FormData();
    fd.set("mediaType", "EMBED");
    fd.set("embedUrl", "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    fd.set("caption", "caption");
    expect(await createMuse(fd)).toEqual({ error: null, museId: "cmuse1" });
    expect(museCreate.mock.calls[0][0].data.moderationStatus).toBe("PUBLISHED");
    expect(csamMediaChecks).not.toHaveBeenCalled();
    expect(notifySubscribers).toHaveBeenCalled();
  });

  it("accepts an embed Muse with no duration (share-target-gate sends none)", async () => {
    const fd = new FormData();
    fd.set("mediaType", "EMBED");
    fd.set("embedUrl", "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    expect(await createMuse(fd)).toEqual({ error: null, museId: "cmuse1" });
    expect(museCreate.mock.calls[0][0].data).toMatchObject({ mediaType: "EMBED", moderationStatus: "PUBLISHED" });
  });

  it("still refuses a video Muse with no duration", async () => {
    const fd = form();
    fd.delete("videoDurationSeconds");
    expect(await createMuse(fd)).toEqual({ error: "invalid" });
    expect(museCreate).not.toHaveBeenCalled();
  });
});
