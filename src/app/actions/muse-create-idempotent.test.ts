import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@/generated/prisma/client";

// A repeat of createMuse with the same clientRequestId returns the Muse already made: no second row, no limiter use,
// no second notification, no second CSAM check.

const ME = "cme00000000001";
const user = { id: ME, name: "Me", isAdmin: false };
const museCreate = vi.fn();
const museFind = vi.fn();
const checkRateLimit = vi.fn(async (..._a: unknown[]) => true);
const csamMediaChecks = vi.fn(async (..._a: unknown[]) => [{ source: "video frame", result: { allowed: true, flaggedCategories: [] } }]);
const notifySubscribers = vi.fn();
const deleteOwnedUploads = vi.fn();

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth-guards", () => ({ requireVerifiedUser: async () => user, requireVerifiedViewer: async () => user }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: (...a: unknown[]) => checkRateLimit(...(a as [])) }));
vi.mock("@/lib/moderation", () => ({
  csamMediaChecks: (a: unknown) => csamMediaChecks(a as never),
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
vi.mock("@/lib/cloudflare-stream", () => ({ isStreamConfigured: () => false, createStreamCopy: vi.fn() }));
vi.mock("@/lib/notify-subscribers", () => ({ notifySubscribers: (...a: unknown[]) => notifySubscribers(...a) }));
vi.mock("@/lib/notify-push", () => ({ pushActivityNotification: vi.fn() }));
vi.mock("@/lib/realtime-server", () => ({ publishEvent: vi.fn() }));
vi.mock("@/lib/error-tracking", () => ({ captureError: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    muse: { create: (...a: unknown[]) => museCreate(...a), findUnique: (...a: unknown[]) => museFind(...a) },
    auditLog: { create: vi.fn() },
  },
}));

const { createMuse } = await import("./muse");

function form(key: string | null) {
  const fd = new FormData();
  fd.set("videoUrl", "https://media.example/u/m.mp4");
  fd.set("videoThumbnailUrl", "https://media.example/u/m.jpg");
  fd.set("videoDurationSeconds", "20");
  fd.set("caption", "my clip");
  if (key) fd.set("clientRequestId", key);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  checkRateLimit.mockResolvedValue(true);
  museFind.mockResolvedValue(null);
  museCreate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: "cmuse1", ...data }));
});

describe("createMuse idempotency", () => {
  it("stores the key on the new Muse and uses the museCreate bucket", async () => {
    expect(await createMuse(form("req-12345678"))).toEqual({ error: null, museId: "cmuse1" });
    expect(museCreate.mock.calls[0][0].data.clientRequestId).toBe("req-12345678");
    expect(checkRateLimit).toHaveBeenCalledWith("museCreate", ME);
  });

  it("a repeated key answers success with the original: no row, no limiter, no check, no notification", async () => {
    museFind.mockResolvedValue({ id: "cmuse-original" });
    expect(await createMuse(form("req-12345678"))).toEqual({ error: null, museId: "cmuse-original" });
    expect(museFind).toHaveBeenCalledWith(expect.objectContaining({ where: { authorId_clientRequestId: { authorId: ME, clientRequestId: "req-12345678" } } }));
    expect(museCreate).not.toHaveBeenCalled();
    expect(checkRateLimit).not.toHaveBeenCalled();
    expect(csamMediaChecks).not.toHaveBeenCalled();
    expect(notifySubscribers).not.toHaveBeenCalled();
    expect(deleteOwnedUploads).not.toHaveBeenCalled();
  });

  it("a key lookup is skipped without a key (no clientRequestId still posts)", async () => {
    expect(await createMuse(form(null))).toEqual({ error: null, museId: "cmuse1" });
    expect(museFind).not.toHaveBeenCalled();
  });

  it("losing a race on the unique returns the winner's Muse and keeps the uploads", async () => {
    const p2002 = new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "x" });
    museCreate.mockRejectedValueOnce(p2002);
    museFind.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "cmuse-winner" });
    expect(await createMuse(form("req-12345678"))).toEqual({ error: null, museId: "cmuse-winner" });
    expect(deleteOwnedUploads).not.toHaveBeenCalled();
    expect(notifySubscribers).not.toHaveBeenCalled();
  });

  it("a database failure is server_error and keeps the uploads, so a retry with the same key still works", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    museCreate.mockRejectedValueOnce(new Error("db down"));
    expect(await createMuse(form("req-12345678"))).toEqual({ error: "server_error" });
    expect(deleteOwnedUploads).not.toHaveBeenCalled();
  });

  it("a limiter refusal is rate_limited", async () => {
    checkRateLimit.mockResolvedValueOnce(false);
    expect(await createMuse(form("req-12345678"))).toMatchObject({ error: "rate_limited" });
    expect(museCreate).not.toHaveBeenCalled();
  });
});

describe("createMuse post-create steps", () => {
  it("a notification failure after the row exists is still success (and is not retried into a duplicate)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    notifySubscribers.mockRejectedValueOnce(new Error("push down"));
    expect(await createMuse(form("req-12345678"))).toEqual({ error: null, museId: "cmuse1" });
    expect(museCreate).toHaveBeenCalledTimes(1);
  });
});
