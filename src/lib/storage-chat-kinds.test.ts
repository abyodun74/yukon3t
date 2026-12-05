import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { S3Client } from "@aws-sdk/client-s3";

// Phase 2 of private chat media: the chat-bucket upload kinds. They go ONLY to the chat bucket, never mint a public
// URL, and the public single/multipart/native paths refuse them. Presigning is local crypto (fake credentials).

const ENV = {
  R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  R2_ACCESS_KEY_ID: "AKIDEXAMPLE",
  R2_SECRET_ACCESS_KEY: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
  R2_BUCKET_NAME: "media-bucket",
  R2_PUBLIC_URL: "https://media.example.com",
  R2_CHAT_BUCKET_NAME: "chat-bucket",
};
const saved: Record<string, string | undefined> = {};

beforeAll(() => {
  for (const [k, v] of Object.entries(ENV)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
  delete process.env.R2_ENDPOINT;
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  vi.restoreAllMocks();
});

const storage = await import("./storage");
const {
  createUploadUrl,
  uploadBuffer,
  createMultipartUpload,
  createSinglePartUpload,
  createChatUploadUrl,
  createChatMultipartUpload,
  isChatUploadKind,
  validateContentType,
  isVideoKind,
  MEDIA_LIMITS,
} = storage;

describe("chat upload kinds", () => {
  it("are exactly the four chat kinds, and nothing public is one", () => {
    for (const k of ["chat-image", "chat-video", "chat-audio", "chat-thumb"]) expect(isChatUploadKind(k)).toBe(true);
    for (const k of ["message-image", "message-video", "message-audio", "video-thumb", "post-image", "avatar", ""]) {
      expect(isChatUploadKind(k)).toBe(false);
    }
  });

  it("take exactly the types, and have exactly the caps, of their public message counterparts", () => {
    const pairs = [
      ["chat-image", "message-image"],
      ["chat-video", "message-video"],
      ["chat-audio", "message-audio"],
      ["chat-thumb", "video-thumb"],
    ] as const;
    for (const [chat, pub] of pairs) {
      expect(MEDIA_LIMITS[chat]).toBe(MEDIA_LIMITS[pub]);
      for (const type of ["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/webm", "video/quicktime", "audio/webm", "audio/mpeg", "text/html"]) {
        expect(validateContentType(chat, type)).toBe(validateContentType(pub, type));
      }
    }
  });

  it("only chat-video is a video (multipart) kind", () => {
    expect(isVideoKind("chat-video")).toBe(true);
    expect(isVideoKind("chat-image")).toBe(false);
  });

  it("the public presign, direct upload, multipart and native paths all refuse them", async () => {
    await expect(createUploadUrl({ kind: "chat-image", contentType: "image/jpeg", userId: "u" })).rejects.toThrow("invalid_content_type");
    await expect(uploadBuffer({ kind: "chat-image", contentType: "image/jpeg", userId: "u", body: new Uint8Array(1) })).rejects.toThrow(
      "invalid_content_type",
    );
    const send = vi.spyOn(S3Client.prototype, "send");
    await expect(createMultipartUpload({ kind: "chat-video", contentType: "video/mp4", userId: "u", sizeBytes: 40 * 1024 * 1024 })).rejects.toThrow(
      "invalid_content_type",
    );
    await expect(createSinglePartUpload({ kind: "chat-video", contentType: "video/mp4", userId: "u", sizeBytes: 0 })).rejects.toThrow(
      "invalid_content_type",
    );
    expect(send).not.toHaveBeenCalled();
    send.mockRestore();
  });
});

describe("chat bucket uploads", () => {
  it("a single PUT is write-once, in the chat bucket, a key and no URL", async () => {
    const up = await createChatUploadUrl({ purpose: "chat", userId: "user1", contentType: "image/jpeg", ext: "jpg", video: false });
    expect(up.key).toMatch(/^chat\/user1\/[0-9a-f-]{36}\.jpg$/);
    const url = new URL(up.uploadUrl);
    expect(url.pathname).toBe(`/chat-bucket/${up.key}`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
    expect((url.searchParams.get("X-Amz-SignedHeaders") ?? "").split(";")).toContain("if-none-match");
    expect(up.headers).toEqual({ "If-None-Match": "*" });
    expect("publicUrl" in up).toBe(false);
  });

  it("a video PUT lives 6 hours; a frame uses the chat-thumb prefix", async () => {
    const v = await createChatUploadUrl({ purpose: "chat", userId: "u", contentType: "video/mp4", ext: "mp4", video: true });
    expect(new URL(v.uploadUrl).searchParams.get("X-Amz-Expires")).toBe("21600");
    const t = await createChatUploadUrl({ purpose: "chat-thumb", userId: "u", contentType: "image/jpeg", ext: "jpg", video: false });
    expect(t.key.startsWith("chat-thumb/u/")).toBe(true);
  });

  it("multipart (a video of 32 MB or more) returns part URLs in the chat bucket and no public URL", async () => {
    const send = vi.spyOn(S3Client.prototype, "send").mockResolvedValue({ UploadId: "up-1" } as never);
    const started = await createChatMultipartUpload({ userId: "user1", contentType: "video/mp4", sizeBytes: 40 * 1024 * 1024 });
    expect(started.key).toMatch(/^chat\/user1\/[0-9a-f-]{36}\.mp4$/);
    expect(started.uploadId).toBe("up-1");
    expect(started.partUrls).toHaveLength(3);
    for (const [i, part] of started.partUrls.entries()) {
      const u = new URL(part);
      expect(u.pathname).toBe(`/chat-bucket/${started.key}`);
      expect(u.searchParams.get("partNumber")).toBe(String(i + 1));
      expect(u.searchParams.get("uploadId")).toBe("up-1");
    }
    expect("publicUrl" in started).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    send.mockRestore();
  });

  it("multipart refuses a non-video type or a size over the cap before starting anything", async () => {
    const send = vi.spyOn(S3Client.prototype, "send");
    await expect(createChatMultipartUpload({ userId: "u", contentType: "image/jpeg", sizeBytes: 50 * 1024 * 1024 })).rejects.toThrow(
      "invalid_content_type",
    );
    await expect(createChatMultipartUpload({ userId: "u", contentType: "video/mp4", sizeBytes: 3 * 1024 * 1024 * 1024 })).rejects.toThrow("invalid_size");
    expect(send).not.toHaveBeenCalled();
    send.mockRestore();
  });

  it("everything is a not_configured error without the chat bucket", async () => {
    const was = process.env.R2_CHAT_BUCKET_NAME;
    delete process.env.R2_CHAT_BUCKET_NAME;
    try {
      await expect(createChatUploadUrl({ purpose: "chat", userId: "u", contentType: "image/jpeg", ext: "jpg", video: false })).rejects.toThrow("not_configured");
      await expect(createChatMultipartUpload({ userId: "u", contentType: "video/mp4", sizeBytes: 40 * 1024 * 1024 })).rejects.toThrow("not_configured");
    } finally {
      process.env.R2_CHAT_BUCKET_NAME = was;
    }
  });
});
