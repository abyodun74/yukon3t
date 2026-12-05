import { describe, expect, it } from "vitest";
import {
  attachmentDisposition,
  chatMediaDownloadOffered,
  chatMediaExtension,
  chatMediaFileName,
  chatMediaKind,
  contentTypeMatchesKind,
  sanitizeDownloadFileName,
  type ChatMediaFacts,
} from "@/lib/chat-media-download";

const URL_ = "https://media.example.com/message-image/cuser/a.jpg";
const base: ChatMediaFacts = {
  mediaType: "IMAGE",
  mediaUrl: URL_,
  viewOnce: false,
  deleted: false,
  moderationStatus: "PUBLISHED",
  sending: false,
  secret: false,
};

describe("chatMediaDownloadOffered (the bubble's Download button)", () => {
  it("is offered for an ordinary photo and video, sent or received", () => {
    expect(chatMediaDownloadOffered(base)).toBe(true);
    expect(chatMediaDownloadOffered({ ...base, mediaType: "VIDEO" })).toBe(true);
  });

  it("is never offered for any other message kind", () => {
    for (const mediaType of ["NONE", "AUDIO", "GIF", "EMBED", "STORY", ""]) {
      expect(chatMediaDownloadOffered({ ...base, mediaType }), mediaType).toBe(false);
    }
  });

  it("is never offered for view-once media, even if a URL somehow came along", () => {
    for (const mediaType of ["IMAGE", "VIDEO"]) {
      expect(chatMediaDownloadOffered({ ...base, mediaType, viewOnce: true })).toBe(false);
      expect(chatMediaDownloadOffered({ ...base, mediaType, viewOnce: true, mediaUrl: null })).toBe(false);
    }
  });

  it("is not offered in a secret chat, nor for a deleted, held, removed, still-sending or URL-less message", () => {
    expect(chatMediaDownloadOffered({ ...base, secret: true })).toBe(false);
    expect(chatMediaDownloadOffered({ ...base, deleted: true })).toBe(false);
    expect(chatMediaDownloadOffered({ ...base, moderationStatus: "FLAGGED" })).toBe(false);
    expect(chatMediaDownloadOffered({ ...base, moderationStatus: "REMOVED" })).toBe(false);
    expect(chatMediaDownloadOffered({ ...base, sending: true })).toBe(false);
    expect(chatMediaDownloadOffered({ ...base, mediaUrl: null })).toBe(false);
  });

  it("matrix: offered only when every condition allows it", () => {
    for (const mediaType of ["IMAGE", "VIDEO", "GIF", "AUDIO", "NONE"]) {
      for (const viewOnce of [false, true]) {
        for (const deleted of [false, true]) {
          for (const sending of [false, true]) {
            for (const secret of [false, true]) {
              const facts = { ...base, mediaType, viewOnce, deleted, sending, secret };
              const expected = (mediaType === "IMAGE" || mediaType === "VIDEO") && !viewOnce && !deleted && !sending && !secret;
              expect(chatMediaDownloadOffered(facts), JSON.stringify(facts)).toBe(expected);
            }
          }
        }
      }
    }
  });
});

describe("chatMediaKind / content types", () => {
  it("maps IMAGE and VIDEO only", () => {
    expect(chatMediaKind("IMAGE")).toBe("photo");
    expect(chatMediaKind("VIDEO")).toBe("video");
    expect(chatMediaKind("GIF")).toBeNull();
    expect(chatMediaKind("AUDIO")).toBeNull();
  });

  it("takes the extension from the stored type, else the kind's default", () => {
    expect(chatMediaExtension("image/jpeg", "photo")).toBe("jpg");
    expect(chatMediaExtension("image/png", "photo")).toBe("png");
    expect(chatMediaExtension("image/webp; charset=binary", "photo")).toBe("webp");
    expect(chatMediaExtension("video/quicktime", "video")).toBe("mov");
    expect(chatMediaExtension("VIDEO/WEBM", "video")).toBe("webm");
    expect(chatMediaExtension("application/x-evil", "photo")).toBe("jpg");
    expect(chatMediaExtension("", "video")).toBe("mp4");
    expect(chatMediaExtension(null, "video")).toBe("mp4");
  });

  it("checks the stored type against the message's kind", () => {
    expect(contentTypeMatchesKind("image/jpeg", "photo")).toBe(true);
    expect(contentTypeMatchesKind("video/mp4", "photo")).toBe(false);
    expect(contentTypeMatchesKind("video/mp4", "video")).toBe(true);
    expect(contentTypeMatchesKind("text/html", "video")).toBe(false);
    expect(contentTypeMatchesKind("", "photo")).toBe(false);
  });
});

describe("chatMediaFileName", () => {
  it("names the file by kind, send time (UTC) and real type", () => {
    const at = new Date(Date.UTC(2026, 11, 4, 15, 30, 12));
    expect(chatMediaFileName("photo", "image/jpeg", at)).toBe("yukon3t-photo-2026-12-04-153012.jpg");
    expect(chatMediaFileName("video", "video/quicktime", at)).toBe("yukon3t-video-2026-12-04-153012.mov");
    expect(chatMediaFileName("video", "video/mp4", at)).toBe("yukon3t-video-2026-12-04-153012.mp4");
  });

  it("survives an invalid date", () => {
    expect(chatMediaFileName("photo", "image/png", new Date("nope"))).toBe("yukon3t-photo-1970-01-01-000000.png");
  });
});

describe("sanitizeDownloadFileName (fuzz)", () => {
  const SAFE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
  const nasty = ["../", "..\\", "/", "\\", "\u0000", "‮", "\r\n", '"', "'", ";", "%2f", "<", ">", "|", ":", "*", "?", "名前", "é", " ", ".", "..", "-", "%00", "​", "CON"];

  it("always returns a short name of safe characters, never a path", () => {
    let seed = 99;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let i = 0; i < 2000; i++) {
      let raw = "";
      for (let j = 0, n = rand(12); j < n; j++) raw += rand(3) === 0 ? String.fromCharCode(rand(0x3000)) : nasty[rand(nasty.length)];
      const out = sanitizeDownloadFileName(raw);
      expect(out, JSON.stringify(raw)).toMatch(SAFE);
      expect(out).not.toContain("..");
      expect(out).not.toContain("/");
      expect(out).not.toContain("\\");
    }
  });

  it("keeps an ordinary name and falls back when nothing is left", () => {
    expect(sanitizeDownloadFileName("yukon3t-photo-2026-12-04-153012.jpg")).toBe("yukon3t-photo-2026-12-04-153012.jpg");
    expect(sanitizeDownloadFileName("../../etc/passwd")).toBe("etc-passwd");
    expect(sanitizeDownloadFileName("...")).toBe("yukon3t-file");
    expect(sanitizeDownloadFileName("")).toBe("yukon3t-file");
  });

  it("builds a Content-Disposition with no way to break out of the quotes", () => {
    const value = attachmentDisposition('a"; filename=evil.html; x="');
    expect(value.startsWith('attachment; filename="')).toBe(true);
    expect(value.match(/"/g)).toHaveLength(2);
    expect(value).not.toContain("evil.html;");
  });
});
