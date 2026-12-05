import { describe, expect, it } from "vitest";
import { isGiphyUrl } from "./giphy";
import { isSafeObjectKey, resolveMessageMedia, variantExists, type ChatMediaRow } from "./chat-media-resolve";

const BASE = "https://pub-123.r2.dev";
const helpers = {
  // Same rule as storage.ts keyFromPublicUrl.
  publicKeyFromUrl: (url: string) => (url.startsWith(BASE) ? url.slice(BASE.length + 1) : null),
  isGiphyUrl,
};

function row(over: Partial<ChatMediaRow> = {}): ChatMediaRow {
  return {
    viewOnce: false,
    mediaType: "IMAGE",
    mediaStorage: null,
    mediaUrl: `${BASE}/message-image/u1/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jpg`,
    mediaThumbnailUrl: null,
    mediaKey: null,
    mediaThumbnailKey: null,
    ...over,
  };
}

describe("resolveMessageMedia", () => {
  it("never resolves view-once, whatever else the row says", () => {
    for (const mediaStorage of [null, "PUBLIC_LEGACY", "PUBLIC_REF", "PRIVATE", "EXTERNAL"] as const) {
      expect(resolveMessageMedia(row({ viewOnce: true, mediaStorage, mediaKey: "chat/u/k.jpg" }), "m", helpers)).toEqual({ kind: "none" });
    }
  });

  it("legacy rows (null / PUBLIC_LEGACY) map our public URL to its key: the TEMPORARY bridge", () => {
    expect(resolveMessageMedia(row(), "m", helpers)).toEqual({
      kind: "public",
      key: "message-image/u1/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jpg",
    });
    expect(resolveMessageMedia(row({ mediaStorage: "PUBLIC_LEGACY" }), "m", helpers).kind).toBe("public");
    // A row read without the column at all behaves like null.
    const { mediaStorage: _omit, ...noColumn } = row();
    void _omit;
    expect(resolveMessageMedia(noColumn as ChatMediaRow, "m", helpers).kind).toBe("public");
  });

  it("video main file and frame, voice note main file only", () => {
    const video = row({
      mediaType: "VIDEO",
      mediaUrl: `${BASE}/message-video/u1/v.mp4`,
      mediaThumbnailUrl: `${BASE}/video-thumb/u1/v.jpg`,
    });
    expect(resolveMessageMedia(video, "m", helpers)).toEqual({ kind: "public", key: "message-video/u1/v.mp4" });
    expect(resolveMessageMedia(video, "t", helpers)).toEqual({ kind: "public", key: "video-thumb/u1/v.jpg" });
    expect(resolveMessageMedia(row({ mediaType: "AUDIO", mediaUrl: `${BASE}/message-audio/u1/a.webm` }), "t", helpers)).toEqual({ kind: "none" });
    expect(resolveMessageMedia(row({ mediaType: "AUDIO", mediaUrl: `${BASE}/message-audio/u1/a.webm` }), "m", helpers).kind).toBe("public");
    expect(resolveMessageMedia(row({ mediaType: "IMAGE" }), "t", helpers)).toEqual({ kind: "none" });
  });

  it("Muse / Post / Story files shared into a chat keep pointing at their own public file", () => {
    const muse = row({ mediaType: "VIDEO", mediaUrl: `${BASE}/muse-video/u2/m.mp4`, mediaStorage: "PUBLIC_REF" });
    expect(resolveMessageMedia(muse, "m", helpers)).toEqual({ kind: "public", key: "muse-video/u2/m.mp4" });
    // Legacy Muse shares (before any marker) resolve the same way.
    expect(resolveMessageMedia({ ...muse, mediaStorage: null }, "m", helpers)).toEqual({ kind: "public", key: "muse-video/u2/m.mp4" });
  });

  it("PRIVATE rows use the chat-bucket keys and never the URL", () => {
    const priv = row({
      mediaType: "VIDEO",
      mediaStorage: "PRIVATE",
      mediaUrl: `${BASE}/should-not-be-used.mp4`,
      mediaKey: "chat/u1/v.mp4",
      mediaThumbnailKey: "chat-thumb/u1/v.jpg",
    });
    expect(resolveMessageMedia(priv, "m", helpers)).toEqual({ kind: "chat", key: "chat/u1/v.mp4" });
    expect(resolveMessageMedia(priv, "t", helpers)).toEqual({ kind: "chat", key: "chat-thumb/u1/v.jpg" });
    expect(resolveMessageMedia({ ...priv, mediaKey: null }, "m", helpers)).toEqual({ kind: "none" });
    expect(resolveMessageMedia({ ...priv, mediaKey: "../escape" }, "m", helpers)).toEqual({ kind: "none" });
  });

  it("GIFs (Giphy URLs) stay as they are; a non-Giphy GIF URL is nothing", () => {
    const gif = row({ mediaType: "GIF", mediaUrl: "https://media2.giphy.com/media/abc/giphy.gif" });
    expect(resolveMessageMedia(gif, "m", helpers)).toEqual({ kind: "external", url: gif.mediaUrl });
    expect(resolveMessageMedia({ ...gif, mediaUrl: "https://evil-giphy.com/x.gif" }, "m", helpers)).toEqual({ kind: "none" });
    expect(resolveMessageMedia({ ...gif, mediaUrl: `${BASE}/x.gif` }, "m", helpers)).toEqual({ kind: "none" });
  });

  it("an older https URL on a legacy row is still served (behaviour-preserving bridge); anything else is nothing", () => {
    expect(resolveMessageMedia(row({ mediaUrl: "https://old-media.example.com/message-image/u/x.jpg" }), "m", helpers)).toEqual({
      kind: "legacyForeign",
      url: "https://old-media.example.com/message-image/u/x.jpg",
    });
    for (const url of ["http://old.example.com/x.jpg", "data:image/png;base64,AAAA", "javascript:alert(1)", "not a url", "https://user:pw@x.example/a.jpg"]) {
      expect(resolveMessageMedia(row({ mediaUrl: url }), "m", helpers)).toEqual({ kind: "none" });
    }
    expect(resolveMessageMedia(row({ mediaUrl: null }), "m", helpers)).toEqual({ kind: "none" });
    expect(resolveMessageMedia(row({ mediaType: "NONE" }), "m", helpers)).toEqual({ kind: "none" });
  });

  it("legacy URL resolution fuzz: only a safe key under our base resolves to the public bucket", () => {
    const rnd = (n: number) => {
      const chars = "abcdefghijklmnopqrstuvwxyz0123456789-_./%\\:?#@ ";
      let s = "";
      for (let i = 0; i < n; i++) s += chars[Math.floor(Math.random() * chars.length)];
      return s;
    };
    for (let i = 0; i < 2000; i++) {
      const tail = rnd(1 + Math.floor(Math.random() * 40));
      const url = Math.random() < 0.7 ? `${BASE}/${tail}` : `https://x${i}.example/${tail}`;
      const target = resolveMessageMedia(row({ mediaUrl: url }), "m", helpers);
      if (target.kind === "public") {
        expect(url.startsWith(`${BASE}/`)).toBe(true);
        expect(isSafeObjectKey(target.key)).toBe(true);
        expect(target.key.includes("..")).toBe(false);
        expect(target.key.startsWith("/")).toBe(false);
      } else if (target.kind === "legacyForeign") {
        expect(new URL(target.url).protocol).toBe("https:");
        expect(url.startsWith(`${BASE}/`)).toBe(false);
      } else {
        expect(["none", "external"]).toContain(target.kind);
      }
    }
  });
});

describe("helpers", () => {
  it("variantExists", () => {
    expect(variantExists("VIDEO", "t")).toBe(true);
    expect(variantExists("IMAGE", "t")).toBe(false);
    expect(variantExists("NONE", "m")).toBe(false);
    expect(variantExists("GIF", "m")).toBe(true);
  });

  it("isSafeObjectKey", () => {
    expect(isSafeObjectKey("chat/u/a.jpg")).toBe(true);
    for (const bad of ["", null, "/a", "a/../b", "a\\b", "a//b", "a\u0000b", "x".repeat(600)]) {
      expect(isSafeObjectKey(bad as string)).toBe(false);
    }
  });
});
