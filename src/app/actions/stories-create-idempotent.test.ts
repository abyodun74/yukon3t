import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@/generated/prisma/client";

// A repeat of createStory with the same clientRequestId returns the Story already made: no second row, no limiter
// use, no check, no second notification; a failed write keeps the uploads so the same key can be sent again.

const ME = "cme00000000001";
const user = { id: ME, name: "Me", isAdmin: false };
const IMAGE = "https://media.example/story-image/cme00000000001/a.jpg";
const storyCreate = vi.fn();
const storyFind = vi.fn();
const notifySubscribers = vi.fn();
const deleteOwnedUploads = vi.fn();
const csamMediaChecks = vi.fn(async (..._a: unknown[]) => []);

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth-guards", () => ({ requireVerifiedUser: async () => user, requireVerifiedViewer: async () => user }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => true }));
vi.mock("@/lib/moderation", () => ({ csamMediaChecks: (a: unknown) => csamMediaChecks(a as never) }));
vi.mock("@/lib/storage", () => ({
  MEDIA_LIMITS: { "story-image": 1, "story-video": 1 },
  STORY_LIFETIME_MS: 86_400_000,
  MAX_STORY_VIDEO_SECONDS: 120,
  storyVideoOverCap: () => false,
  verifyUploadedSize: async () => true,
  keyFromPublicUrl: (url: string) => url.replace("https://media.example/", ""),
}));
vi.mock("@/lib/video-thumbnail-check", () => ({ checkVideoThumbnail: async () => "ok" }));
vi.mock("@/lib/video-duration-server", () => ({ probeStoredVideoSeconds: async () => null }));
vi.mock("@/lib/owned-uploads", () => ({ deleteOwnedUploads: (...a: unknown[]) => deleteOwnedUploads(...a) }));
vi.mock("@/lib/notify-subscribers", () => ({ notifySubscribers: (...a: unknown[]) => notifySubscribers(...a) }));
vi.mock("@/lib/error-tracking", () => ({ captureError: vi.fn() }));
vi.mock("@/lib/media-cleanup", () => ({ deleteMediaIfUnreferenced: vi.fn() }));
vi.mock("@/lib/realtime-server", () => ({ notifyBadgeChange: vi.fn(), publishEvent: vi.fn(), publishEvents: vi.fn() }));
vi.mock("@/lib/profile-access-server", () => ({ loadViewableStory: async () => null }));
vi.mock("@/lib/prisma", () => ({
  prisma: { story: { create: (a: unknown) => storyCreate(a), findUnique: (a: unknown) => storyFind(a) } },
}));

const { createStory } = await import("@/app/actions/stories");

function form(key: string | null) {
  const fd = new FormData();
  fd.set("mediaType", "IMAGE");
  fd.set("mediaUrl", IMAGE);
  if (key) fd.set("clientRequestId", key);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  storyFind.mockResolvedValue(null);
  storyCreate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: "cstory1", ...data }));
});

describe("createStory idempotency", () => {
  it("stores the key on the new Story and answers with its id", async () => {
    expect(await createStory(form("req-12345678"))).toEqual({ error: null, storyId: "cstory1" });
    expect(storyCreate.mock.calls[0][0].data.clientRequestId).toBe("req-12345678");
    expect(notifySubscribers).toHaveBeenCalledTimes(1);
  });

  it("a repeated key answers success with the original and does nothing else", async () => {
    storyFind.mockResolvedValue({ id: "cstory-original" });
    expect(await createStory(form("req-12345678"))).toEqual({ error: null, storyId: "cstory-original" });
    expect(storyFind).toHaveBeenCalledWith(expect.objectContaining({ where: { authorId_clientRequestId: { authorId: ME, clientRequestId: "req-12345678" } } }));
    expect(storyCreate).not.toHaveBeenCalled();
    expect(csamMediaChecks).not.toHaveBeenCalled();
    expect(notifySubscribers).not.toHaveBeenCalled();
    expect(deleteOwnedUploads).not.toHaveBeenCalled();
  });

  it("two items of a batch with different keys are two Stories", async () => {
    await createStory(form("req-aaaaaaaa"));
    await createStory(form("req-bbbbbbbb"));
    expect(storyCreate).toHaveBeenCalledTimes(2);
    expect(storyCreate.mock.calls.map((c) => c[0].data.clientRequestId)).toEqual(["req-aaaaaaaa", "req-bbbbbbbb"]);
  });

  it("losing a race on the unique returns the winner's Story, keeping uploads and not notifying", async () => {
    storyCreate.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "x" }));
    storyFind.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "cstory-winner" });
    expect(await createStory(form("req-12345678"))).toEqual({ error: null, storyId: "cstory-winner" });
    expect(deleteOwnedUploads).not.toHaveBeenCalled();
    expect(notifySubscribers).not.toHaveBeenCalled();
  });

  it("a write failure is server_error and keeps the uploads for a retry with the same key", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    storyCreate.mockRejectedValueOnce(new Error("db down"));
    expect(await createStory(form("req-12345678"))).toEqual({ error: "server_error" });
    expect(deleteOwnedUploads).not.toHaveBeenCalled();
  });
});

describe("createStory post-create steps", () => {
  it("a notification failure after the row exists is still success", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    notifySubscribers.mockRejectedValueOnce(new Error("push down"));
    expect(await createStory(form("req-12345678"))).toEqual({ error: null, storyId: "cstory1" });
    expect(storyCreate).toHaveBeenCalledTimes(1);
  });
});
