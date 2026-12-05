import { beforeEach, describe, expect, it, vi } from "vitest";

// Phase 2 of private chat media: the send-side rules for chat-bucket keys (src/lib/chat-media-send.ts).

const ME = "cme00000000001";
const OTHER = "cother0000001";
const UUID = "123e4567-e89b-12d3-a456-426614174000";

let bucket = true;
const heads = new Map<string, { size: number; contentType: string; etag: string } | null>();
let headThrows = false;
const deleteChatObject = vi.fn(async () => true);
const deleteChatMediaIfUnreferenced = vi.fn(async () => 0);

vi.mock("@/lib/storage", () => ({
  MEDIA_LIMITS: { "chat-image": 1000, "chat-video": 5000, "chat-audio": 500, "chat-thumb": 100 },
  isChatBucketConfigured: () => bucket,
  isChatKeyOwnedBy: (key: string, purpose: string, owner: string) => {
    const p = key.split("/");
    return p.length === 3 && p[0] === purpose && p[1] === owner && /^[0-9a-f-]{36}\.[a-z0-9]+$/.test(p[2]);
  },
  validateContentType: (kind: string, type: string) =>
    (
      ({
        "chat-image": { "image/jpeg": "jpg", "image/gif": "gif" },
        "chat-video": { "video/mp4": "mp4", "video/quicktime": "mov" },
        "chat-audio": { "audio/webm": "webm" },
        "chat-thumb": { "image/jpeg": "jpg" },
      }) as Record<string, Record<string, string>>
    )[kind]?.[type] ?? null,
  headChatObject: async (key: string) => {
    if (headThrows) throw new Error("r2 down");
    return heads.get(key) ?? null;
  },
  deleteChatObject: (...a: unknown[]) => (deleteChatObject as (...x: unknown[]) => Promise<boolean>)(...a),
  presignChatGet: async (key: string, o: { expiresIn: number; cacheControl: string }) => `https://r2/${key}?e=${o.expiresIn}&c=${o.cacheControl}`,
}));
vi.mock("@/lib/chat-media-cleanup", () => ({
  deleteChatMediaIfUnreferenced: (...a: unknown[]) => (deleteChatMediaIfUnreferenced as (...x: unknown[]) => Promise<number>)(...a),
}));

const { privateChatMediaRequired, checkPrivateChatUpload, deleteOwnedChatUploads, presignChatModerationUrl, privateKeyShapeRefusal } =
  await import("@/lib/chat-media-send");

const photoKey = `chat/${ME}/${UUID}.jpg`;
const videoKey = `chat/${ME}/${UUID}.mp4`;
const frameKey = `chat-thumb/${ME}/${UUID}.jpg`;

beforeEach(() => {
  vi.clearAllMocks();
  bucket = true;
  headThrows = false;
  heads.clear();
  delete process.env.CHAT_MEDIA_PRIVATE;
});

describe("privateChatMediaRequired", () => {
  it("is false by default, whatever the chat", () => {
    expect(privateChatMediaRequired(true)).toBe(false);
    expect(privateChatMediaRequired(false)).toBe(false);
  });

  it("secret: only a secret chat, and only with the bucket", () => {
    process.env.CHAT_MEDIA_PRIVATE = "secret";
    expect(privateChatMediaRequired(true)).toBe(true);
    expect(privateChatMediaRequired(false)).toBe(false);
    bucket = false;
    expect(privateChatMediaRequired(true)).toBe(false);
  });

  it("all: every chat (Phase 3), still only with the bucket", () => {
    process.env.CHAT_MEDIA_PRIVATE = "all";
    expect(privateChatMediaRequired(true)).toBe(true);
    expect(privateChatMediaRequired(false)).toBe(true);
    bucket = false;
    expect(privateChatMediaRequired(false)).toBe(false);
    expect(privateChatMediaRequired(true)).toBe(false);
  });

  it("an unknown value is off", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    process.env.CHAT_MEDIA_PRIVATE = "yes";
    expect(privateChatMediaRequired(true)).toBe(false);
  });
});

describe("checkPrivateChatUpload", () => {
  it("accepts the sender's own file of an allowed type and returns the stored type", async () => {
    heads.set(photoKey, { size: 10, contentType: "image/jpeg", etag: "e" });
    expect(await checkPrivateChatUpload({ key: photoKey, purpose: "chat", mediaType: "IMAGE", ownerId: ME })).toEqual({
      ok: true,
      contentType: "image/jpeg",
      size: 10,
    });
    expect(deleteChatObject).not.toHaveBeenCalled();
  });

  it("refuses someone else's key without asking storage", async () => {
    const r = await checkPrivateChatUpload({ key: photoKey, purpose: "chat", mediaType: "IMAGE", ownerId: OTHER });
    expect(r).toEqual({ ok: false, reason: "invalid" });
    expect(deleteChatObject).not.toHaveBeenCalled();
  });

  it("refuses a frame key as a main file and the reverse", async () => {
    expect((await checkPrivateChatUpload({ key: frameKey, purpose: "chat", mediaType: "IMAGE", ownerId: ME })).ok).toBe(false);
    expect((await checkPrivateChatUpload({ key: photoKey, purpose: "chat-thumb", mediaType: "FRAME", ownerId: ME })).ok).toBe(false);
    expect((await checkPrivateChatUpload({ key: photoKey, purpose: "chat", mediaType: "FRAME", ownerId: ME })).ok).toBe(false);
  });

  it("deletes and refuses an empty or oversized object", async () => {
    heads.set(photoKey, { size: 0, contentType: "image/jpeg", etag: "e" });
    expect(await checkPrivateChatUpload({ key: photoKey, purpose: "chat", mediaType: "IMAGE", ownerId: ME })).toEqual({
      ok: false,
      reason: "too_large",
    });
    heads.set(photoKey, { size: 1001, contentType: "image/jpeg", etag: "e" });
    expect((await checkPrivateChatUpload({ key: photoKey, purpose: "chat", mediaType: "IMAGE", ownerId: ME })).ok).toBe(false);
    expect(deleteChatObject).toHaveBeenCalledTimes(2);
  });

  it("a video uses the video cap, a frame the small one", async () => {
    heads.set(videoKey, { size: 4000, contentType: "video/mp4", etag: "e" });
    expect((await checkPrivateChatUpload({ key: videoKey, purpose: "chat", mediaType: "VIDEO", ownerId: ME })).ok).toBe(true);
    heads.set(frameKey, { size: 101, contentType: "image/jpeg", etag: "e" });
    expect(await checkPrivateChatUpload({ key: frameKey, purpose: "chat-thumb", mediaType: "FRAME", ownerId: ME })).toEqual({
      ok: false,
      reason: "too_large",
    });
  });

  it("refuses (and deletes) a file whose stored type is not its kind's: a video declared as a photo", async () => {
    heads.set(videoKey, { size: 10, contentType: "video/mp4", etag: "e" });
    expect(await checkPrivateChatUpload({ key: videoKey, purpose: "chat", mediaType: "IMAGE", ownerId: ME })).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(deleteChatObject).toHaveBeenCalledWith(videoKey);
  });

  it("refuses a type that disagrees with the key's extension", async () => {
    heads.set(photoKey, { size: 10, contentType: "image/gif", etag: "e" });
    expect((await checkPrivateChatUpload({ key: photoKey, purpose: "chat", mediaType: "IMAGE", ownerId: ME })).ok).toBe(false);
  });

  it("a missing object is missing; a storage outage is unavailable and deletes nothing", async () => {
    expect(await checkPrivateChatUpload({ key: photoKey, purpose: "chat", mediaType: "IMAGE", ownerId: ME })).toEqual({
      ok: false,
      reason: "missing",
    });
    headThrows = true;
    expect(await checkPrivateChatUpload({ key: photoKey, purpose: "chat", mediaType: "IMAGE", ownerId: ME })).toEqual({
      ok: false,
      reason: "unavailable",
    });
    expect(deleteChatObject).not.toHaveBeenCalled();
  });
});

describe("deleteOwnedChatUploads", () => {
  it("deletes only the caller's own chat keys, and only through the reference check", async () => {
    await deleteOwnedChatUploads([photoKey, frameKey, `chat/${OTHER}/${UUID}.jpg`, "post-image/x/y.jpg", null, undefined], ME);
    expect(deleteChatMediaIfUnreferenced).toHaveBeenCalledWith([photoKey, frameKey]);
    expect(deleteChatObject).not.toHaveBeenCalled();
  });

  it("does nothing for nothing and never throws", async () => {
    await deleteOwnedChatUploads([], ME);
    expect(deleteChatMediaIfUnreferenced).not.toHaveBeenCalled();
    deleteChatMediaIfUnreferenced.mockRejectedValueOnce(new Error("db"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(deleteOwnedChatUploads([photoKey], ME)).resolves.toBeUndefined();
  });
});

describe("presignChatModerationUrl", () => {
  it("is a 5-minute, uncached link", async () => {
    expect(await presignChatModerationUrl(photoKey)).toBe(`https://r2/${photoKey}?e=300&c=no-store`);
  });
});

describe("privateKeyShapeRefusal (sendMessage and sendToConversations)", () => {
  it("no keys: nothing to say", () => {
    expect(privateKeyShapeRefusal({ mediaType: "IMAGE", mediaUrl: "https://x/a.jpg" })).toBeNull();
    expect(privateKeyShapeRefusal({ mediaType: "NONE" })).toBeNull();
  });

  it("keys on a file kind, a video with its frame: fine", () => {
    expect(privateKeyShapeRefusal({ mediaType: "IMAGE", mediaKey: photoKey })).toBeNull();
    expect(privateKeyShapeRefusal({ mediaType: "AUDIO", mediaKey: photoKey })).toBeNull();
    expect(privateKeyShapeRefusal({ mediaType: "VIDEO", mediaKey: videoKey, mediaThumbnailKey: frameKey })).toBeNull();
  });

  it("a video key without its frame: frame_required", () => {
    expect(privateKeyShapeRefusal({ mediaType: "VIDEO", mediaKey: videoKey })).toBe("frame_required");
  });

  it("everything else is invalid", () => {
    for (const input of [
      { mediaType: "IMAGE", mediaKey: photoKey, mediaUrl: "https://x/a.jpg" },
      { mediaType: "VIDEO", mediaKey: videoKey, mediaThumbnailKey: frameKey, mediaThumbnailUrl: "https://x/t.jpg" },
      { mediaType: "NONE", mediaKey: photoKey },
      { mediaType: "GIF", mediaKey: photoKey },
      { mediaType: "IMAGE", mediaKey: photoKey, mediaThumbnailKey: frameKey },
      { mediaType: "IMAGE", mediaThumbnailKey: frameKey },
      { mediaType: "VIDEO", mediaThumbnailKey: frameKey },
    ]) {
      expect(privateKeyShapeRefusal(input)).toBe("invalid");
    }
  });
});
