import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@/generated/prisma/client";

const ME = "cme00000000001";
const collabCreate = vi.fn();
const collabFind = vi.fn();
const convCreate = vi.fn();
const convDelete = vi.fn();
const checkRateLimit = vi.fn(async () => true);
const notifySubscribers = vi.fn();

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth-guards", () => ({ requireVerifiedUser: async () => ({ id: ME }) }));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: (...a: unknown[]) => checkRateLimit(...(a as [])),
  rateLimitRetryAfterMs: () => 6000,
}));
const updateCollabEmbedding = vi.fn(async (..._a: unknown[]) => {});
vi.mock("@/lib/embeddings", () => ({ updateCollabEmbedding: (...a: unknown[]) => updateCollabEmbedding(...a) }));
vi.mock("@/lib/error-tracking", () => ({ captureError: vi.fn(async () => {}) }));
vi.mock("@/lib/notify-subscribers", () => ({ notifySubscribers: (...a: unknown[]) => notifySubscribers(...a) }));
vi.mock("@/lib/collab-invites-server", () => ({ expandCircleInvites: vi.fn(), getAcceptedConnectionIds: async () => new Set() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    collabBoardPost: { create: (...a: unknown[]) => collabCreate(...a), findUnique: (...a: unknown[]) => collabFind(...a) },
    conversation: { create: (...a: unknown[]) => convCreate(...a), delete: (...a: unknown[]) => convDelete(...a) },
    collabInvite: { createMany: vi.fn() },
    notification: { createMany: vi.fn() },
  },
}));

const { createCollab } = await import("@/lib/collab-create-server");

function form(key: string | null, title = "Study group") {
  const fd = new FormData();
  fd.set("title", title);
  fd.set("description", "We study together every week.");
  fd.set("type", "STUDY");
  fd.set("visibility", "PUBLIC");
  fd.set("worldwide", "on");
  if (key) fd.set("clientRequestId", key);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  checkRateLimit.mockResolvedValue(true);
  collabFind.mockResolvedValue(null);
  convCreate.mockResolvedValue({ id: "cconv1" });
  convDelete.mockResolvedValue({});
  collabCreate.mockResolvedValue({ id: "ccollab1" });
});

describe("createCollab", () => {
  it("a repeated key answers success with the original: no conversation, no row, no limiter, no notification", async () => {
    collabFind.mockResolvedValue({ id: "ccollab-original" });
    expect(await createCollab(form("req-12345678"))).toEqual({ error: null, collabId: "ccollab-original" });
    expect(convCreate).not.toHaveBeenCalled();
    expect(collabCreate).not.toHaveBeenCalled();
    expect(checkRateLimit).not.toHaveBeenCalled();
    expect(notifySubscribers).not.toHaveBeenCalled();
  });

  it("creates once, stores the key, uses the collabCreate bucket and notifies", async () => {
    const result = await createCollab(form("req-12345678"));
    expect(result).toEqual({ error: null, collabId: "ccollab1" });
    expect(collabCreate.mock.calls[0][0].data.clientRequestId).toBe("req-12345678");
    expect(checkRateLimit).toHaveBeenCalledWith("collabCreate", ME);
    expect(notifySubscribers).toHaveBeenCalledTimes(1);
  });

  it("a limiter refusal says how long to wait and creates nothing", async () => {
    checkRateLimit.mockResolvedValueOnce(false);
    expect(await createCollab(form("req-12345678"))).toEqual({ error: "rate_limited", retryAfterMs: 6000 });
    expect(convCreate).not.toHaveBeenCalled();
  });

  it("invalid fields come back by name and create nothing", async () => {
    const result = await createCollab(form("req-12345678", ""));
    expect(result).toMatchObject({ error: "invalid" });
    expect(Array.isArray((result as { fields: string[] }).fields)).toBe(true);
    expect(convCreate).not.toHaveBeenCalled();
  });

  it("losing a race on the unique returns the winner and removes the spare conversation without notifying", async () => {
    collabCreate.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "x" }));
    collabFind.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "ccollab-winner" });
    expect(await createCollab(form("req-12345678"))).toEqual({ error: null, collabId: "ccollab-winner" });
    expect(convDelete).toHaveBeenCalledWith({ where: { id: "cconv1" } });
    expect(notifySubscribers).not.toHaveBeenCalled();
  });

  it("any other write failure throws (the route answers 500, the client retries with the same key) and removes the spare conversation", async () => {
    collabCreate.mockRejectedValueOnce(new Error("db down"));
    await expect(createCollab(form("req-12345678"))).rejects.toThrow("db down");
    expect(convDelete).toHaveBeenCalled();
  });
});

describe("createCollab post-create steps", () => {
  it("embedding or notification failures after the Collab exists are still success", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    updateCollabEmbedding.mockRejectedValueOnce(new Error("embeddings down"));
    notifySubscribers.mockRejectedValueOnce(new Error("push down"));
    expect(await createCollab(form("req-12345678"))).toEqual({ error: null, collabId: "ccollab1" });
    expect(collabCreate).toHaveBeenCalledTimes(1);
  });
});
