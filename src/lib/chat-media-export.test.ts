import { describe, expect, it } from "vitest";
import { exportSentMessage } from "./chat-media-export";

// The data export's sent messages: links to the chat-media route (they open for the person while signed in and still
// in that chat), never a stored file URL or storage key.

const ID = "cmsg0000000000000000000001";
const PUB = "https://pub-123.r2.dev";
const APP = "https://yukon3t.com";

function row(over: Record<string, unknown> = {}) {
  return {
    id: ID,
    content: "",
    mediaType: "VIDEO",
    mediaUrl: `${PUB}/message-video/u1/v.mp4`,
    mediaThumbnailUrl: `${PUB}/video-thumb/u1/v.jpg`,
    mediaStorage: null,
    mediaKey: null,
    mediaThumbnailKey: null,
    mediaContentType: null,
    viewOnce: false,
    moderationStatus: "PUBLISHED",
    deletedForEveryoneAt: null as Date | null,
    createdAt: new Date("2026-12-01T10:00:00Z"),
    ...over,
  };
}

describe("exportSentMessage", () => {
  it("photo / video / voice note: absolute route links, no storage URL or key", () => {
    const out = exportSentMessage(row(), APP);
    expect(out.mediaUrl).toBe(`${APP}/api/chat-media/${ID}/m`);
    expect(out.mediaThumbnailUrl).toBe(`${APP}/api/chat-media/${ID}/t`);
    const json = JSON.stringify(out);
    expect(json).not.toContain(PUB);
    for (const k of ["mediaKey", "mediaThumbnailKey", "mediaStorage", "mediaContentType"]) expect(k in out).toBe(false);
    // Everything else the person wrote is kept.
    expect(out.createdAt).toEqual(new Date("2026-12-01T10:00:00Z"));
  });

  it("a private row never puts its key in the file", () => {
    const out = exportSentMessage(row({ mediaUrl: null, mediaThumbnailUrl: null, mediaStorage: "PRIVATE", mediaKey: "chat/u1/v.mp4", mediaThumbnailKey: "chat-thumb/u1/v.jpg" }), APP);
    expect(out.mediaUrl).toBe(`${APP}/api/chat-media/${ID}/m`);
    expect(JSON.stringify(out)).not.toContain("chat/u1");
  });

  it("GIF keeps its Giphy URL; held keeps its link (the sender may open it); removed / deleted / view-once have none", () => {
    expect(exportSentMessage(row({ mediaType: "GIF", mediaUrl: "https://media.giphy.com/x.gif", mediaThumbnailUrl: null }), APP).mediaUrl).toBe(
      "https://media.giphy.com/x.gif",
    );
    expect(exportSentMessage(row({ moderationStatus: "FLAGGED" }), APP).mediaUrl).toBe(`${APP}/api/chat-media/${ID}/m`);
    expect(exportSentMessage(row({ moderationStatus: "REMOVED" }), APP).mediaUrl).toBeNull();
    expect(exportSentMessage(row({ deletedForEveryoneAt: new Date() }), APP).mediaUrl).toBeNull();
    expect(exportSentMessage(row({ viewOnce: true, mediaUrl: null, mediaThumbnailUrl: null }), APP)).toMatchObject({ mediaUrl: null, mediaThumbnailUrl: null });
    expect(exportSentMessage(row({ mediaType: "NONE", mediaUrl: null, mediaThumbnailUrl: null }), APP).mediaUrl).toBeNull();
  });
});
