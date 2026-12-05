import { beforeEach, describe, expect, it, vi } from "vitest";

// Phase 3 of private chat media (CLAUDE.md "Private chat media"): sendToConversations, the "Send to friends" path of
// share-in and the share sheets, takes the sender's own chat-bucket keys while CHAT_MEDIA_PRIVATE=all, writes every
// destination's message as PRIVATE pointing at the SAME object, moderates through a presigned GET, and refuses a
// mismatch (a page from before the switch) as `mode_changed` with its uploads deleted. A Muse share stays PUBLIC_REF.

const ME = "cme00000000001";
const D1 = "cdst0000000001";
const D2 = "cdst0000000002";
const UUID = "123e4567-e89b-12d3-a456-426614174000";
const UUID2 = "223e4567-e89b-12d3-a456-426614174000";
const PHOTO = `chat/${ME}/${UUID}.jpg`;
const VIDEO = `chat/${ME}/${UUID}.mp4`;
const FRAME = `chat-thumb/${ME}/${UUID2}.jpg`;
const PUBLIC_PHOTO = `https://media.example/post-image/${ME}/${UUID}.jpg`;

const user = { id: ME, name: "Me", isAdmin: false };
let privateRequired = true;
const created: Record<string, unknown>[] = [];
const moderateChatImage = vi.fn();
const checkPrivateChatUpload = vi.fn();
const deleteOwnedChatUploads = vi.fn();
const deleteOwnedUploads = vi.fn();
const presignChatModerationUrl = vi.fn(async (k: string) => `https://r2.example/${k}?sig=1`);
let muse: Record<string, unknown> | null = null;

vi.mock("@/lib/auth-guards", () => ({ requireVerifiedUser: async () => user }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => true }));
vi.mock("@/lib/moderation", () => ({ moderateChatImage: (u: string) => moderateChatImage(u) }));
vi.mock("@/lib/storage", () => ({
  MEDIA_LIMITS: { "message-image": 100, "message-video": 100, "message-audio": 100 },
  verifyUploadedSize: async () => true,
  keyFromPublicUrl: (url: string) => (url.startsWith("https://media.example/") ? url.slice("https://media.example/".length) : null),
}));
vi.mock("@/lib/owned-uploads", () => ({ deleteOwnedUploads: (...a: unknown[]) => deleteOwnedUploads(...a) }));
vi.mock("@/lib/video-thumbnail-check", () => ({ checkVideoThumbnail: async () => "ok" }));
vi.mock("@/lib/blocks", () => ({ isBlockedEitherWay: async () => false }));
vi.mock("@/lib/after-message-sent", () => ({ afterMessageSent: vi.fn() }));
vi.mock("@/lib/share-to-chats-server", () => ({
  sendToEachChat: async ({ targetIds, send }: { targetIds: string[]; send: (t: unknown) => Promise<string | null> }) => {
    let sent = 0;
    let failed = 0;
    for (const id of targetIds) {
      if ((await send({ id, members: [{ userId: ME }, { userId: `cpeer${id.slice(5)}` }] })) === null) sent++;
      else failed++;
    }
    return { sent, failed, rateLimited: false };
  },
}));
vi.mock("@/lib/non-e2ee-message", () => ({
  createNonE2eeMessage: async (data: Record<string, unknown>) => {
    created.push(data);
    return { error: null, message: { id: `cmsg${created.length}` } };
  },
}));
vi.mock("@/lib/chat-media-send", async (importOriginal) => ({
  privateKeyShapeRefusal: (await importOriginal<typeof import("@/lib/chat-media-send")>()).privateKeyShapeRefusal,
  privateChatMediaRequired: () => privateRequired,
  checkPrivateChatUpload: (...a: unknown[]) => checkPrivateChatUpload(...a),
  deleteOwnedChatUploads: (...a: unknown[]) => deleteOwnedChatUploads(...a),
  presignChatModerationUrl: (k: string) => presignChatModerationUrl(k),
}));
vi.mock("@/lib/prisma", () => {
  const prisma = {
    muse: { findUnique: async () => muse, update: async () => ({ shareCount: 1 }) },
    museShare: { create: async () => ({}) },
    notification: { create: async () => ({}) },
    $transaction: async (ops: unknown[]) => Promise.all(ops),
  };
  return { prisma };
});
vi.mock("@/lib/collab-visibility-server", () => ({ collabHiddenFromViewer: async () => false }));

const { sendToConversations, shareMuseToConversations } = await import("./share-to-chats");

function form(fields: Record<string, string>, targets = [D1, D2]) {
  const fd = new FormData();
  for (const id of targets) fd.append("conversationIds", id);
  fd.set("content", fields.content ?? "");
  for (const [k, v] of Object.entries(fields)) if (k !== "content") fd.set(k, v);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  created.length = 0;
  privateRequired = true;
  muse = null;
  moderateChatImage.mockResolvedValue({ allowed: true, flaggedCategories: [] });
  checkPrivateChatUpload.mockImplementation(async ({ key }: { key: string }) => ({
    ok: true,
    contentType: key.endsWith(".mp4") ? "video/mp4" : "image/jpeg",
    size: 10,
  }));
});

describe("sendToConversations with CHAT_MEDIA_PRIVATE=all", () => {
  it("a shared photo goes to every chat as a PRIVATE row pointing at the same key, moderated by a presigned GET", async () => {
    const r = await sendToConversations(form({ mediaType: "IMAGE", mediaKey: PHOTO, content: "look" }));
    expect(r).toMatchObject({ error: null, sent: 2, failed: 0 });
    expect(created).toHaveLength(2);
    for (const row of created) {
      expect(row).toMatchObject({ mediaType: "IMAGE", mediaStorage: "PRIVATE", mediaKey: PHOTO, mediaContentType: "image/jpeg" });
      expect(row.mediaUrl).toBeUndefined();
    }
    expect(checkPrivateChatUpload).toHaveBeenCalledWith({ key: PHOTO, purpose: "chat", mediaType: "IMAGE", ownerId: ME });
    expect(moderateChatImage).toHaveBeenCalledWith(`https://r2.example/${PHOTO}?sig=1`);
  });

  it("a shared video carries its frame key; the frame is what is moderated", async () => {
    const r = await sendToConversations(form({ mediaType: "VIDEO", mediaKey: VIDEO, mediaThumbnailKey: FRAME }));
    expect(r.error).toBeNull();
    expect(created[0]).toMatchObject({ mediaStorage: "PRIVATE", mediaKey: VIDEO, mediaThumbnailKey: FRAME, mediaContentType: "video/mp4" });
    expect(checkPrivateChatUpload).toHaveBeenCalledWith({ key: FRAME, purpose: "chat-thumb", mediaType: "FRAME", ownerId: ME });
    expect(moderateChatImage).toHaveBeenCalledWith(`https://r2.example/${FRAME}?sig=1`);
  });

  it("a page from before the switch (public URL) is refused as mode_changed, its upload deleted, nothing sent", async () => {
    const r = await sendToConversations(form({ mediaType: "IMAGE", mediaUrl: PUBLIC_PHOTO }));
    expect(r).toEqual({ error: "mode_changed", privateMedia: true });
    expect(deleteOwnedUploads).toHaveBeenCalledWith([PUBLIC_PHOTO], ME);
    expect(created).toHaveLength(0);
  });

  it("keys while the switch is not all are refused the same way (privateMedia false), the keys deleted", async () => {
    privateRequired = false;
    const r = await sendToConversations(form({ mediaType: "IMAGE", mediaKey: PHOTO }));
    expect(r).toEqual({ error: "mode_changed", privateMedia: false });
    expect(deleteOwnedChatUploads).toHaveBeenCalledWith([PHOTO], ME);
    expect(created).toHaveLength(0);
  });

  it("malformed key sets: invalid / frame_required, keys deleted", async () => {
    expect((await sendToConversations(form({ mediaType: "VIDEO", mediaKey: VIDEO }))).error).toBe("frame_required");
    expect((await sendToConversations(form({ mediaType: "IMAGE", mediaKey: PHOTO, mediaUrl: PUBLIC_PHOTO }))).error).toBe("invalid");
    expect((await sendToConversations(form({ mediaType: "NONE", mediaKey: PHOTO, content: "x" }))).error).toBe("invalid");
    expect(deleteOwnedChatUploads).toHaveBeenCalledTimes(3);
    expect(created).toHaveLength(0);
  });

  it("a flagged photo is refused with its object deleted; a storage refusal too", async () => {
    moderateChatImage.mockResolvedValue({ allowed: false, flaggedCategories: ["sexual"] });
    expect((await sendToConversations(form({ mediaType: "IMAGE", mediaKey: PHOTO }))).error).toBe("moderation");
    expect(deleteOwnedChatUploads).toHaveBeenCalledWith([PHOTO], ME);
    checkPrivateChatUpload.mockResolvedValueOnce({ ok: false, reason: "too_large" });
    expect((await sendToConversations(form({ mediaType: "IMAGE", mediaKey: PHOTO }))).error).toBe("too_large");
    expect(created).toHaveLength(0);
  });

  it("text-only shares (a link) are untouched by the switch", async () => {
    const r = await sendToConversations(form({ content: "https://yukon3t.com/p/abc" }));
    expect(r.error).toBeNull();
    expect(created[0].mediaStorage).toBeUndefined();
  });
});

describe("sendToConversations with the switch off: public URLs as before", () => {
  it("stores the URL with no storage mode", async () => {
    privateRequired = false;
    const r = await sendToConversations(form({ mediaType: "IMAGE", mediaUrl: PUBLIC_PHOTO }));
    expect(r.error).toBeNull();
    expect(created[0]).toMatchObject({ mediaUrl: PUBLIC_PHOTO });
    expect(created[0].mediaStorage).toBeUndefined();
    expect(moderateChatImage).toHaveBeenCalledWith(PUBLIC_PHOTO);
  });
});

describe("shareMuseToConversations", () => {
  it("points at the Muse's own public file as PUBLIC_REF (no copy), whatever the switch says", async () => {
    muse = {
      authorId: "cauthor0000001",
      moderationStatus: "PUBLISHED",
      mediaType: "VIDEO",
      videoUrl: "https://media.example/muse-video/cauthor0000001/m.mp4",
      videoThumbnailUrl: "https://media.example/video-thumb/cauthor0000001/t.jpg",
    };
    const r = await shareMuseToConversations("cmuse000000001", [D1]);
    expect(r.error).toBeNull();
    expect(created[0]).toMatchObject({
      mediaStorage: "PUBLIC_REF",
      mediaUrl: "https://media.example/muse-video/cauthor0000001/m.mp4",
    });
    expect(created[0].mediaKey).toBeUndefined();
  });
});
