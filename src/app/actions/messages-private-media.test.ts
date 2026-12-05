import { beforeEach, describe, expect, it, vi } from "vitest";

// Phase 2 of private chat media: sendMessage in a SECRET chat stores a photo / video / voice note as chat-bucket keys
// (mediaStorage PRIVATE, no URL), moderates it through a presigned GET, and cleans up what it refuses. Everything else
// (a normal chat, the switch off) keeps writing public URLs exactly as before.

const ME = "cme00000000001";
const BO = "cbo00000000001";
const CONV = "cconv000000001";
const UUID = "123e4567-e89b-12d3-a456-426614174000";
const UUID2 = "223e4567-e89b-12d3-a456-426614174000";

const user = { id: ME, name: "Me", isAdmin: false };
let secretChat = true;
const moderateChatImage = vi.fn();
const messageCreate = vi.fn();
const findSent = vi.fn();
const deleteOwnedUploads = vi.fn();
const checkPrivateChatUpload = vi.fn();
const deleteOwnedChatUploads = vi.fn();
const presignChatModerationUrl = vi.fn(async (k: string) => `https://r2.example/${k}?sig=1`);
let privateRequired = true;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/auth-guards", () => ({ requireVerifiedUser: async () => user }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => true }));
vi.mock("@/lib/moderation", () => ({
  moderateText: vi.fn(),
  moderateMedia: vi.fn(),
  moderateImage: vi.fn(),
  moderateChatImage: (u: string) => moderateChatImage(u),
}));
vi.mock("@/lib/storage", () => ({
  MEDIA_LIMITS: { "message-image": 1, "message-video": 1, "message-audio": 1 },
  verifyUploadedSize: async () => true,
  keyFromPublicUrl: (url: string) => url.split("/").pop(),
}));
vi.mock("@/lib/chat-media-send", () => ({
  privateChatMediaRequired: (secret: boolean) => privateRequired && secret,
  checkPrivateChatUpload: (...a: unknown[]) => checkPrivateChatUpload(...a),
  deleteOwnedChatUploads: (...a: unknown[]) => deleteOwnedChatUploads(...a),
  presignChatModerationUrl: (k: string) => presignChatModerationUrl(k),
}));
vi.mock("@/lib/owned-uploads", () => ({ deleteOwnedUploads: (...a: unknown[]) => deleteOwnedUploads(...a) }));
vi.mock("@/lib/video-thumbnail-check", () => ({ checkVideoThumbnail: async () => "ok" }));
vi.mock("@/lib/media-cleanup", () => ({ deleteMediaIfUnreferenced: vi.fn() }));
vi.mock("@/lib/chat-media-cleanup", () => ({
  collectConversationMedia: vi.fn(),
  cleanUpDeletedChatMedia: vi.fn(),
  deleteChatMediaIfUnreferenced: vi.fn(),
}));
vi.mock("@/lib/embeddings", () => ({ updateConversationEmbedding: vi.fn() }));
vi.mock("@/lib/translation-server", () => ({ deleteTranslationsOf: vi.fn() }));
vi.mock("@/lib/view-once-media", () => ({ destroyViewOnceMedia: vi.fn() }));
vi.mock("@/lib/realtime-server", () => ({ publishEvent: vi.fn(), publishEvents: vi.fn(), notifyBadgeChange: vi.fn() }));
vi.mock("@/lib/after-message-sent", () => ({ afterMessageSent: vi.fn() }));
vi.mock("@/lib/non-e2ee-message", () => ({ createNonE2eeMessage: vi.fn() }));
vi.mock("@/lib/blocks", () => ({
  isBlockedEitherWay: async () => false,
  getBlockedEitherWayIds: async () => new Set<string>(),
  isBlockedWithAny: async () => false,
}));
vi.mock("@/lib/hidden-chats", () => ({ isMembershipLocked: async () => false, isConversationLocked: async () => false }));
vi.mock("@/lib/collab-chat-visibility-server", () => ({ collabChatHiddenFor: async () => false }));
vi.mock("@/lib/prisma", () => {
  const prisma = {
    conversationMember: { findUnique: async () => ({ hiddenAt: null }) },
    conversation: {
      findUnique: async () => ({
        isGroup: false,
        members: [
          { userId: ME, e2eeEnabledAt: secretChat ? new Date() : null },
          { userId: BO, e2eeEnabledAt: secretChat ? new Date() : null },
        ],
      }),
    },
    message: {
      create: (...a: unknown[]) => messageCreate(...a),
      findUnique: (...a: unknown[]) => findSent(...a),
    },
    $transaction: async (arg: unknown): Promise<unknown> => (typeof arg === "function" ? arg(prisma) : Promise.all(arg as unknown[])),
  };
  return { prisma };
});

const { sendMessage } = await import("./messages");

const PHOTO = `chat/${ME}/${UUID}.jpg`;
const VIDEO = `chat/${ME}/${UUID}.mp4`;
const FRAME = `chat-thumb/${ME}/${UUID2}.jpg`;
const NOTE = `chat/${ME}/${UUID}.webm`;

function form(fields: Record<string, string>) {
  const fd = new FormData();
  fd.set("conversationId", CONV);
  fd.set("content", "");
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  secretChat = true;
  privateRequired = true;
  moderateChatImage.mockResolvedValue({ allowed: true, flaggedCategories: [] });
  messageCreate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: "cmsg0000000001", ...data }));
  findSent.mockResolvedValue(null);
  checkPrivateChatUpload.mockImplementation(async ({ key }: { key: string }) => ({
    ok: true,
    contentType: key.endsWith(".mp4") ? "video/mp4" : key.endsWith(".webm") ? "audio/webm" : "image/jpeg",
    size: 10,
  }));
});

describe("sendMessage in a secret chat with private chat media", () => {
  it("stores a photo as a PRIVATE key with no URL, moderated through a presigned GET of the object", async () => {
    const r = await sendMessage(form({ mediaType: "IMAGE", mediaKey: PHOTO }));
    expect(r.error).toBeNull();
    const data = messageCreate.mock.calls[0][0].data;
    expect(data).toMatchObject({ mediaType: "IMAGE", mediaStorage: "PRIVATE", mediaKey: PHOTO, mediaContentType: "image/jpeg" });
    expect(data.mediaUrl).toBeUndefined();
    expect(data.mediaThumbnailUrl).toBeUndefined();
    expect(checkPrivateChatUpload).toHaveBeenCalledWith({ key: PHOTO, purpose: "chat", mediaType: "IMAGE", ownerId: ME });
    expect(moderateChatImage).toHaveBeenCalledWith(`https://r2.example/${PHOTO}?sig=1`);
    expect(deleteOwnedChatUploads).not.toHaveBeenCalled();
  });

  it("stores a video with its frame key, and moderates the frame (not the video)", async () => {
    const r = await sendMessage(form({ mediaType: "VIDEO", mediaKey: VIDEO, mediaThumbnailKey: FRAME }));
    expect(r.error).toBeNull();
    expect(messageCreate.mock.calls[0][0].data).toMatchObject({
      mediaStorage: "PRIVATE",
      mediaKey: VIDEO,
      mediaThumbnailKey: FRAME,
      mediaContentType: "video/mp4",
    });
    expect(checkPrivateChatUpload).toHaveBeenCalledWith({ key: FRAME, purpose: "chat-thumb", mediaType: "FRAME", ownerId: ME });
    expect(moderateChatImage).toHaveBeenCalledTimes(1);
    expect(moderateChatImage).toHaveBeenCalledWith(`https://r2.example/${FRAME}?sig=1`);
  });

  it("stores a voice note as a key (no frame, no moderation call)", async () => {
    const r = await sendMessage(form({ mediaType: "AUDIO", mediaKey: NOTE }));
    expect(r.error).toBeNull();
    expect(messageCreate.mock.calls[0][0].data).toMatchObject({ mediaStorage: "PRIVATE", mediaKey: NOTE, mediaContentType: "audio/webm" });
    expect(moderateChatImage).not.toHaveBeenCalled();
  });

  it("refuses a video without its frame key and deletes the upload", async () => {
    const r = await sendMessage(form({ mediaType: "VIDEO", mediaKey: VIDEO }));
    expect(r.error).toBe("frame_required");
    expect(deleteOwnedChatUploads).toHaveBeenCalledWith([VIDEO, undefined], ME);
    expect(messageCreate).not.toHaveBeenCalled();
  });

  it("refuses keys together with URLs, keys on a GIF / text message, a frame key on a photo", async () => {
    for (const fields of <Record<string, string>[]>[
      { mediaType: "IMAGE", mediaKey: PHOTO, mediaUrl: "https://media.example/u/p.jpg" },
      { mediaType: "NONE", mediaKey: PHOTO },
      { mediaType: "GIF", mediaKey: PHOTO },
      { mediaType: "IMAGE", mediaKey: PHOTO, mediaThumbnailKey: FRAME },
      { mediaType: "IMAGE", mediaThumbnailKey: FRAME },
    ]) {
      const r = await sendMessage(form(fields));
      expect(r.error).toBe("invalid");
    }
    expect(messageCreate).not.toHaveBeenCalled();
  });

  it("refuses a file the storage check rejects, and deletes the sender's uploads", async () => {
    checkPrivateChatUpload.mockResolvedValueOnce({ ok: false, reason: "too_large" });
    const r = await sendMessage(form({ mediaType: "IMAGE", mediaKey: PHOTO }));
    expect(r.error).toBe("too_large");
    expect(deleteOwnedChatUploads).toHaveBeenCalledWith([PHOTO], ME);
    expect(messageCreate).not.toHaveBeenCalled();
    checkPrivateChatUpload.mockResolvedValueOnce({ ok: false, reason: "invalid" });
    expect((await sendMessage(form({ mediaType: "IMAGE", mediaKey: PHOTO }))).error).toBe("invalid");
  });

  it("refuses a flagged photo with its object deleted", async () => {
    moderateChatImage.mockResolvedValue({ allowed: false, flaggedCategories: ["sexual"] });
    const r = await sendMessage(form({ mediaType: "IMAGE", mediaKey: PHOTO }));
    expect(r.error).toBe("moderation");
    expect(deleteOwnedChatUploads).toHaveBeenCalledWith([PHOTO], ME);
    expect(messageCreate).not.toHaveBeenCalled();
  });

  it("a secret chat with a PUBLIC URL (a stale composer) is refused as a mode change, the upload deleted", async () => {
    const r = await sendMessage(form({ mediaType: "IMAGE", mediaUrl: "https://media.example/u/p.jpg" }));
    expect(r.error).toBe("plaintext_in_secret_chat");
    expect(deleteOwnedUploads).toHaveBeenCalled();
    expect(messageCreate).not.toHaveBeenCalled();
  });

  it("a chat that is not secret (any more) with keys is refused as a mode change, the keys deleted", async () => {
    secretChat = false;
    const r = await sendMessage(form({ mediaType: "IMAGE", mediaKey: PHOTO }));
    expect(r.error).toBe("not_a_secret_chat");
    expect(deleteOwnedChatUploads).toHaveBeenCalledWith([PHOTO], ME);
    expect(messageCreate).not.toHaveBeenCalled();
  });

  it("keys while the switch is off are refused too (nothing private is written unless the owner turned it on)", async () => {
    privateRequired = false;
    const r = await sendMessage(form({ mediaType: "IMAGE", mediaKey: PHOTO }));
    expect(r.error).toBe("not_a_secret_chat");
    expect(messageCreate).not.toHaveBeenCalled();
  });

  it("a repeat of a stored send answers with that message and deletes only keys it doesn't use", async () => {
    findSent.mockResolvedValueOnce({
      id: "cmsg0000000009",
      conversationId: CONV,
      senderId: ME,
      content: "",
      mediaType: "IMAGE",
      mediaStorage: "PRIVATE",
      mediaUrl: null,
      mediaThumbnailUrl: null,
      mediaKey: PHOTO,
      mediaThumbnailKey: null,
      viewOnce: false,
      createdAt: new Date(),
      reactions: [],
      corrections: [],
      story: null,
      replyTo: null,
      checklist: null,
    });
    const fd = form({ mediaType: "IMAGE", mediaKey: `chat/${ME}/${UUID2}.jpg` });
    fd.set("clientRequestId", "request-0001");
    const r = await sendMessage(fd);
    expect(r.error).toBeNull();
    expect(deleteOwnedChatUploads).toHaveBeenCalledWith([`chat/${ME}/${UUID2}.jpg`], ME);
    expect(messageCreate).not.toHaveBeenCalled();
  });
});

describe("sendMessage with the switch off or in a normal chat: public URLs exactly as before", () => {
  it("a normal chat stores the URL, with no storage mode or key", async () => {
    secretChat = false;
    privateRequired = false;
    const r = await sendMessage(form({ mediaType: "IMAGE", mediaUrl: "https://media.example/u/p.jpg" }));
    expect(r.error).toBeNull();
    const data = messageCreate.mock.calls[0][0].data;
    expect(data.mediaUrl).toBe("https://media.example/u/p.jpg");
    expect(data.mediaStorage).toBeUndefined();
    expect(data.mediaKey).toBeUndefined();
    expect(checkPrivateChatUpload).not.toHaveBeenCalled();
    expect(moderateChatImage).toHaveBeenCalledWith("https://media.example/u/p.jpg");
  });

  it("a secret chat with the switch off still takes the public URL", async () => {
    privateRequired = false;
    const r = await sendMessage(form({ mediaType: "AUDIO", mediaUrl: "https://media.example/u/a.webm" }));
    expect(r.error).toBeNull();
    expect(messageCreate.mock.calls[0][0].data.mediaStorage).toBeUndefined();
  });
});
