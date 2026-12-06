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
// CHAT_MEDIA_PRIVATE=all (Phase 3): every chat, not only a secret one.
let allChats = false;
let groupChat = false;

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
vi.mock("@/lib/chat-media-send", async (importOriginal) => ({
  privateKeyShapeRefusal: (await importOriginal<typeof import("@/lib/chat-media-send")>()).privateKeyShapeRefusal,
  privateChatMediaRequired: (secret: boolean) => privateRequired && (allChats || secret),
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
        isGroup: groupChat,
        members: [
          { userId: ME, e2eeEnabledAt: secretChat ? new Date() : null },
          { userId: BO, e2eeEnabledAt: secretChat ? new Date() : null },
          ...(groupChat ? [{ userId: "cthird00000001", e2eeEnabledAt: null }] : []),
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
  allChats = false;
  groupChat = false;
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

  it("checks a video and its frame side by side (one storage round trip), and still needs both to pass", async () => {
    const started: string[] = [];
    const release: Array<() => void> = [];
    checkPrivateChatUpload.mockImplementation(({ key }: { key: string }) => {
      started.push(key);
      return new Promise((resolve) =>
        release.push(() => resolve({ ok: true, contentType: key.endsWith(".mp4") ? "video/mp4" : "image/jpeg", size: 10 })),
      );
    });
    const sending = sendMessage(form({ mediaType: "VIDEO", mediaKey: VIDEO, mediaThumbnailKey: FRAME }));
    await vi.waitFor(() => expect(started).toEqual([VIDEO, FRAME])); // both HEADs in flight before either answered
    release.forEach((r) => r());
    expect((await sending).error).toBeNull();
    expect(moderateChatImage).toHaveBeenCalledWith(`https://r2.example/${FRAME}?sig=1`);

    // A frame refused while the video passes: no message, both uploads deleted, the frame's reason.
    checkPrivateChatUpload.mockImplementation(async ({ key }: { key: string }) =>
      key === FRAME ? { ok: false, reason: "too_large" } : { ok: true, contentType: "video/mp4", size: 10 },
    );
    const r = await sendMessage(form({ mediaType: "VIDEO", mediaKey: VIDEO, mediaThumbnailKey: FRAME }));
    expect(r.error).toBe("too_large");
    expect(deleteOwnedChatUploads).toHaveBeenCalledWith([VIDEO, FRAME], ME);
    expect(messageCreate).toHaveBeenCalledTimes(1);

    // Both refused: the video's refusal is the one reported (as when they ran one after the other).
    checkPrivateChatUpload.mockImplementation(async ({ key }: { key: string }) =>
      key === FRAME ? { ok: false, reason: "too_large" } : { ok: false, reason: "invalid" },
    );
    expect((await sendMessage(form({ mediaType: "VIDEO", mediaKey: VIDEO, mediaThumbnailKey: FRAME }))).error).toBe("invalid");
    expect(messageCreate).toHaveBeenCalledTimes(1);
    expect(moderateChatImage).toHaveBeenCalledTimes(1); // nothing refused is ever moderated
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
    // The composer is told where this chat's files go now (privateMedia), so its next send uploads the right way.
    expect(r).toMatchObject({ privateMedia: true });
    expect(deleteOwnedUploads).toHaveBeenCalled();
    expect(messageCreate).not.toHaveBeenCalled();
  });

  it("a chat that is not secret (any more) with keys is refused as a mode change, the keys deleted", async () => {
    secretChat = false;
    const r = await sendMessage(form({ mediaType: "IMAGE", mediaKey: PHOTO }));
    expect(r.error).toBe("not_a_secret_chat");
    expect(r).toMatchObject({ privateMedia: false });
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

describe("Phase 3, CHAT_MEDIA_PRIVATE=all: every chat's new files are private", () => {
  beforeEach(() => {
    allChats = true;
    secretChat = false;
  });

  it("a normal 1:1 stores a photo, a video with its frame, and a voice note as PRIVATE keys", async () => {
    expect((await sendMessage(form({ mediaType: "IMAGE", mediaKey: PHOTO }))).error).toBeNull();
    expect((await sendMessage(form({ mediaType: "VIDEO", mediaKey: VIDEO, mediaThumbnailKey: FRAME }))).error).toBeNull();
    expect((await sendMessage(form({ mediaType: "AUDIO", mediaKey: NOTE }))).error).toBeNull();
    const rows = messageCreate.mock.calls.map((c) => c[0].data);
    expect(rows.map((d) => d.mediaStorage)).toEqual(["PRIVATE", "PRIVATE", "PRIVATE"]);
    expect(rows.every((d) => d.mediaUrl === undefined && d.mediaThumbnailUrl === undefined)).toBe(true);
    expect(rows[1]).toMatchObject({ mediaKey: VIDEO, mediaThumbnailKey: FRAME, mediaContentType: "video/mp4" });
    expect(moderateChatImage).toHaveBeenCalledWith(`https://r2.example/${PHOTO}?sig=1`);
    expect(moderateChatImage).toHaveBeenCalledWith(`https://r2.example/${FRAME}?sig=1`);
  });

  it("a group stores its files as PRIVATE keys too", async () => {
    groupChat = true;
    expect((await sendMessage(form({ mediaType: "IMAGE", mediaKey: PHOTO }))).error).toBeNull();
    expect(messageCreate.mock.calls[0][0].data).toMatchObject({ mediaStorage: "PRIVATE", mediaKey: PHOTO });
  });

  it("a page from before the switch (public URL, any chat) is refused as a mode change with privateMedia, its upload deleted", async () => {
    for (const group of [false, true]) {
      groupChat = group;
      const r = await sendMessage(form({ mediaType: "IMAGE", mediaUrl: "https://media.example/u/p.jpg" }));
      expect(r).toMatchObject({ error: "plaintext_in_secret_chat", privateMedia: true });
    }
    const outbox = await sendMessage(form({ mediaType: "AUDIO", mediaUrl: "https://media.example/u/a.webm" }));
    expect(outbox).toMatchObject({ error: "plaintext_in_secret_chat", privateMedia: true });
    expect(deleteOwnedUploads).toHaveBeenCalledTimes(3);
    expect(messageCreate).not.toHaveBeenCalled();
  });

  it("a GIF and plain text are untouched by the switch", async () => {
    expect((await sendMessage(form({ mediaType: "GIF", mediaUrl: "https://media.giphy.com/media/abc/giphy.gif" }))).error).toBeNull();
    expect((await sendMessage(form({ content: "hello" }))).error).toBeNull();
    expect(messageCreate.mock.calls.every((c) => c[0].data.mediaStorage === undefined)).toBe(true);
  });

  it("secret chats stay private as in Phase 2", async () => {
    secretChat = true;
    expect((await sendMessage(form({ mediaType: "IMAGE", mediaKey: PHOTO }))).error).toBeNull();
    expect(messageCreate.mock.calls[0][0].data.mediaStorage).toBe("PRIVATE");
  });
});
