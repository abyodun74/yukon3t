import { beforeEach, describe, expect, it, vi } from "vitest";

// Phase 2 of private chat media, the upload actions: chat-bucket kinds are minted only while CHAT_MEDIA_PRIVATE is on
// and the bucket is configured, never with a URL; multipart start/complete/abort follow the key to the chat bucket;
// the native video upload and discardUploads don't confuse the two buckets.

const ME = "cme00000000001";
const OTHER = "cother0000001";
const UUID = "123e4567-e89b-12d3-a456-426614174000";

let chatConfigured = true;
const createUploadUrl = vi.fn(async () => ({ uploadUrl: "https://pub/put", publicUrl: "https://pub/k", key: `post-image/${ME}/${UUID}.jpg`, headers: { "If-None-Match": "*" } }));
const createChatUploadUrl = vi.fn(async (a: { purpose: string; userId: string; ext: string; video: boolean }) => ({
  uploadUrl: "https://chat/put",
  key: `${a.purpose}/${a.userId}/${UUID}.${a.ext}`,
  headers: { "If-None-Match": "*" },
}));
const createChatMultipartUpload = vi.fn(async () => ({ key: `chat/${ME}/${UUID}.mp4`, uploadId: "u1", partSize: 16, partUrls: ["https://chat/p1"] }));
const completeChatMultipartUpload = vi.fn(async () => {});
const abortChatMultipartUpload = vi.fn(async () => {});
const completeMultipart = vi.fn(async () => {});
const abortMultipart = vi.fn(async () => {});
const createMultipartUpload = vi.fn(async () => ({ key: `post-video/${ME}/${UUID}.mp4`, uploadId: "p1", partSize: 16, partUrls: ["u"], publicUrl: "https://pub/v" }));
const recordUploads = vi.fn();
const deleteChatMediaIfUnreferenced = vi.fn<(keys?: unknown) => Promise<number>>(async () => 0);
const deleteOwnedObject = vi.fn(async () => true);

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth-guards", () => ({ requireVerifiedUser: async () => ({ id: ME }) }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => true }));
vi.mock("@/lib/moderation", () => ({ moderateImage: vi.fn() }));
vi.mock("@/lib/trust", () => ({ recomputeTrustScore: vi.fn() }));
vi.mock("@/lib/avatar-storage", () => ({ deleteStoredAvatar: vi.fn() }));
vi.mock("@/lib/fetch-remote-image", () => ({ fetchRemoteImage: vi.fn() }));
vi.mock("@/lib/upload-records", () => ({ findReferencedUrls: async () => new Set<string>(), recordUploads: (...a: unknown[]) => recordUploads(...a) }));
vi.mock("@/lib/chat-media-cleanup", () => ({ deleteChatMediaIfUnreferenced: (k: unknown) => deleteChatMediaIfUnreferenced(k) }));
vi.mock("@/lib/storage", () => ({
  isStorageConfigured: () => true,
  isChatBucketConfigured: () => chatConfigured,
  isChatUploadKind: (k: string) => k.startsWith("chat-"),
  isChatKeyOwnedBy: (key: string, purpose: string, owner: string) => {
    const p = key.split("/");
    return p.length === 3 && p[0] === purpose && p[1] === owner;
  },
  keyBelongsToOwner: (key: string, owner: string) => key.split("/")[1] === owner,
  validateContentType: (kind: string, type: string) =>
    (({ "chat-image:image/jpeg": "jpg", "chat-video:video/mp4": "mp4", "chat-thumb:image/jpeg": "jpg", "chat-audio:audio/webm": "webm" }) as Record<string, string>)[`${kind}:${type}`] ?? null,
  createUploadUrl: (...a: unknown[]) => (createUploadUrl as (...x: unknown[]) => unknown)(...a),
  createChatUploadUrl: (a: never) => createChatUploadUrl(a),
  createChatMultipartUpload: () => (createChatMultipartUpload as () => unknown)(),
  completeChatMultipartUpload: (a: unknown) => (completeChatMultipartUpload as (x: unknown) => Promise<void>)(a),
  abortChatMultipartUpload: (a: unknown) => (abortChatMultipartUpload as (x: unknown) => Promise<void>)(a),
  createMultipartUpload: () => createMultipartUpload(),
  createSinglePartUpload: vi.fn(),
  completeMultipartUpload: (a: unknown) => (completeMultipart as (x: unknown) => Promise<void>)(a),
  abortMultipartUpload: (a: unknown) => (abortMultipart as (x: unknown) => Promise<void>)(a),
  deleteOwnedObject: (...a: unknown[]) => (deleteOwnedObject as (...x: unknown[]) => Promise<boolean>)(...a),
  uploadBuffer: vi.fn(),
  isAvatarBucketConfigured: () => false,
  createAvatarUploadUrl: vi.fn(),
  avatarExtensionFor: vi.fn(),
  AVATAR_MAX_BYTES: 1,
  isPrivateKeyOwnedBy: () => false,
  deleteAvatarObject: vi.fn(),
  copyAvatarObject: vi.fn(),
  headAvatarObject: vi.fn(),
  presignAvatarGet: vi.fn(),
  publicUrlForKey: (k: string) => `https://pub/${k}`,
}));

const media = await import("./media");
const WRITE_ONCE = (await import("@/lib/write-once-upload")).WRITE_ONCE_UPLOAD_PROTOCOL;

beforeEach(() => {
  vi.clearAllMocks();
  chatConfigured = true;
  process.env.CHAT_MEDIA_PRIVATE = "secret";
});

describe("requestUploadUrls with chat kinds", () => {
  it("mints a key and write-once headers, never a URL, into the chat bucket", async () => {
    const r = await media.requestUploadUrls(
      [
        { kind: "chat-image", contentType: "image/jpeg" },
        { kind: "chat-thumb", contentType: "image/jpeg" },
        { kind: "chat-video", contentType: "video/mp4" },
      ],
      WRITE_ONCE,
    );
    expect(r.error).toBeNull();
    const items = (r as { items: Record<string, unknown>[] }).items;
    expect(items.map((i) => (i.key as string).split("/")[0])).toEqual(["chat", "chat-thumb", "chat"]);
    for (const i of items) {
      expect(i.error).toBeNull();
      expect("publicUrl" in i).toBe(false);
      expect(i.headers).toEqual({ "If-None-Match": "*" });
    }
    expect(createChatUploadUrl).toHaveBeenCalledWith(expect.objectContaining({ purpose: "chat", video: true, userId: ME }));
    expect(createUploadUrl).not.toHaveBeenCalled();
    // Phase 3: every chat key is recorded for the CHAT sweep (recordUploads stores chat-* kinds with bucket "chat").
    const recorded = recordUploads.mock.calls.flatMap((c) => c[0] as { key: string; kind: string }[]);
    expect(recorded.filter((x) => x.key.startsWith("chat")).map((x) => x.kind).sort()).toEqual(["chat-image", "chat-thumb", "chat-video"]);
  });

  it("is refused while the switch is off, and while the bucket is missing", async () => {
    process.env.CHAT_MEDIA_PRIVATE = "off";
    let r = await media.requestUploadUrls([{ kind: "chat-image", contentType: "image/jpeg" }], WRITE_ONCE);
    expect((r as { items: { error: string }[] }).items[0].error).toBe("not_configured");
    delete process.env.CHAT_MEDIA_PRIVATE;
    r = await media.requestUploadUrls([{ kind: "chat-image", contentType: "image/jpeg" }], WRITE_ONCE);
    expect((r as { items: { error: string }[] }).items[0].error).toBe("not_configured");
    process.env.CHAT_MEDIA_PRIVATE = "secret";
    chatConfigured = false;
    r = await media.requestUploadUrls([{ kind: "chat-image", contentType: "image/jpeg" }], WRITE_ONCE);
    expect((r as { items: { error: string }[] }).items[0].error).toBe("not_configured");
    expect(createChatUploadUrl).not.toHaveBeenCalled();
  });

  it("refuses a content type the kind doesn't allow", async () => {
    const r = await media.requestUploadUrls([{ kind: "chat-image", contentType: "video/mp4" }], WRITE_ONCE);
    expect((r as { items: { error: string }[] }).items[0].error).toBe("invalid");
  });

  it("a public kind still takes the public path with its URL", async () => {
    const r = await media.requestUploadUrls([{ kind: "post-image", contentType: "image/jpeg" }], WRITE_ONCE);
    const item = (r as { items: Record<string, unknown>[] }).items[0];
    expect(item.publicUrl).toBe("https://pub/k");
    expect(createChatUploadUrl).not.toHaveBeenCalled();
  });
});

function fd(fields: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

describe("multipart for chat videos", () => {
  it("starts a chat-bucket upload (no public URL) only for chat-video, only while allowed", async () => {
    const ok = await media.startMultipartUpload(fd({ kind: "chat-video", contentType: "video/mp4", size: String(40 * 1024 * 1024) }));
    expect(ok).toMatchObject({ error: null, uploadId: "u1", publicUrl: null });
    expect(createMultipartUpload).not.toHaveBeenCalled();
    expect(recordUploads).toHaveBeenCalledWith([{ key: `chat/${ME}/${UUID}.mp4`, kind: "chat-video" }], ME);

    expect(await media.startMultipartUpload(fd({ kind: "chat-image", contentType: "image/jpeg", size: "50000000" }))).toEqual({ error: "invalid" });
    process.env.CHAT_MEDIA_PRIVATE = "off";
    expect(await media.startMultipartUpload(fd({ kind: "chat-video", contentType: "video/mp4", size: "50000000" }))).toEqual({ error: "invalid" });
    expect(createChatMultipartUpload).toHaveBeenCalledTimes(1);
  });

  it("a public video still starts a public multipart upload", async () => {
    const r = await media.startMultipartUpload(fd({ kind: "post-video", contentType: "video/mp4", size: "50000000" }));
    expect(r).toMatchObject({ error: null, publicUrl: "https://pub/v" });
    expect(createChatMultipartUpload).not.toHaveBeenCalled();
  });

  it("complete and abort follow a chat/ key to the chat bucket, only for its owner", async () => {
    const key = `chat/${ME}/${UUID}.mp4`;
    expect(await media.completeMultipartUpload(fd({ key, uploadId: "u1", partCount: "3" }))).toEqual({ error: null });
    expect(completeChatMultipartUpload).toHaveBeenCalledWith({ key, uploadId: "u1", partCount: 3 });
    expect(completeMultipart).not.toHaveBeenCalled();
    expect(await media.abortMultipartUpload(fd({ key, uploadId: "u1" }))).toEqual({ error: null });
    expect(abortChatMultipartUpload).toHaveBeenCalledWith({ key, uploadId: "u1" });
    expect(abortMultipart).not.toHaveBeenCalled();

    const theirs = `chat/${OTHER}/${UUID}.mp4`;
    expect(await media.completeMultipartUpload(fd({ key: theirs, uploadId: "u1", partCount: "3" }))).toEqual({ error: "invalid" });
    expect(await media.abortMultipartUpload(fd({ key: theirs, uploadId: "u1" }))).toEqual({ error: "invalid" });
    expect(completeChatMultipartUpload).toHaveBeenCalledTimes(1);
  });

  it("a public key still completes in the public bucket", async () => {
    const key = `post-video/${ME}/${UUID}.mp4`;
    await media.completeMultipartUpload(fd({ key, uploadId: "p1", partCount: "2" }));
    expect(completeMultipart).toHaveBeenCalled();
    expect(completeChatMultipartUpload).not.toHaveBeenCalled();
  });
});

describe("native video upload and discardUploads", () => {
  it("the native Android uploader (post composer) cannot be pointed at the chat bucket", async () => {
    const r = await media.startNativeVideoUpload(fd({ kind: "chat-video", contentType: "video/mp4", size: "0" }));
    expect(r).toEqual({ error: "invalid" });
  });

  it("discardUploads deletes the caller's own chat keys only through the reference check", async () => {
    const mine = `chat/${ME}/${UUID}.jpg`;
    const frame = `chat-thumb/${ME}/${UUID}.jpg`;
    await media.discardUploads([mine, frame, `chat/${OTHER}/${UUID}.jpg`]);
    expect(deleteChatMediaIfUnreferenced).toHaveBeenCalledWith([mine, frame]);
    expect(deleteOwnedObject).not.toHaveBeenCalled();
  });
});
