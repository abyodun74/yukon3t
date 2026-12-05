import { describe, expect, it } from "vitest";
import { toClientMessage, toClientMessages } from "./chat-media-client-message";

const ID = "cmsg0000000000000000000001";
const PUB = "https://pub-123.r2.dev";

function row(over: Record<string, unknown> = {}) {
  return {
    id: ID,
    content: "hi",
    mediaType: "IMAGE",
    mediaUrl: `${PUB}/message-image/u1/a.jpg`,
    mediaThumbnailUrl: null as string | null,
    mediaStorage: null,
    mediaKey: null,
    mediaThumbnailKey: null,
    mediaContentType: null,
    viewOnce: false,
    moderationStatus: "PUBLISHED",
    deletedForEveryoneAt: null as Date | null,
    reactions: [],
    ...over,
  };
}

describe("toClientMessage", () => {
  it("replaces stored URLs with route paths and drops every storage field", () => {
    const out = toClientMessage(row());
    expect(out.mediaSrc).toBe(`/api/chat-media/${ID}/m`);
    expect(out.posterSrc).toBeNull();
    for (const k of ["mediaUrl", "mediaThumbnailUrl", "mediaKey", "mediaThumbnailKey", "mediaStorage", "mediaContentType"]) {
      expect(k in out).toBe(false);
    }
    expect(JSON.stringify(out)).not.toContain(PUB);
    // Everything else is kept.
    expect(out.content).toBe("hi");
    expect(out.reactions).toEqual([]);
  });

  it("video: main file and frame; voice note: main file", () => {
    const video = toClientMessage(row({ mediaType: "VIDEO", mediaUrl: `${PUB}/v.mp4`, mediaThumbnailUrl: `${PUB}/v.jpg` }));
    expect(video).toMatchObject({ mediaSrc: `/api/chat-media/${ID}/m`, posterSrc: `/api/chat-media/${ID}/t` });
    const noFrame = toClientMessage(row({ mediaType: "VIDEO", mediaUrl: `${PUB}/v.mp4` }));
    expect(noFrame.posterSrc).toBeNull();
    const audio = toClientMessage(row({ mediaType: "AUDIO", mediaUrl: `${PUB}/a.webm` }));
    expect(audio).toMatchObject({ mediaSrc: `/api/chat-media/${ID}/m`, posterSrc: null });
  });

  it("a private row (keys, no URL) gets the same paths and never its key", () => {
    const out = toClientMessage(
      row({ mediaType: "VIDEO", mediaUrl: null, mediaStorage: "PRIVATE", mediaKey: "chat/u1/v.mp4", mediaThumbnailKey: "chat-thumb/u1/v.jpg" }),
    );
    expect(out).toMatchObject({ mediaSrc: `/api/chat-media/${ID}/m`, posterSrc: `/api/chat-media/${ID}/t` });
    expect(JSON.stringify(out)).not.toContain("chat/u1");
  });

  it("GIFs keep their Giphy URL; anything else in a GIF row is dropped", () => {
    expect(toClientMessage(row({ mediaType: "GIF", mediaUrl: "https://media.giphy.com/media/x/giphy.gif" })).mediaSrc).toBe(
      "https://media.giphy.com/media/x/giphy.gif",
    );
    expect(toClientMessage(row({ mediaType: "GIF", mediaUrl: `${PUB}/x.gif` })).mediaSrc).toBeNull();
  });

  it("nothing to show: no media, view-once, deleted for everyone, held or removed", () => {
    expect(toClientMessage(row({ mediaType: "NONE", mediaUrl: null })).mediaSrc).toBeNull();
    expect(toClientMessage(row({ viewOnce: true, mediaUrl: null })).mediaSrc).toBeNull();
    expect(toClientMessage(row({ deletedForEveryoneAt: new Date() })).mediaSrc).toBeNull();
    expect(toClientMessage(row({ moderationStatus: "FLAGGED" })).mediaSrc).toBeNull();
    expect(toClientMessage(row({ moderationStatus: "REMOVED" })).mediaSrc).toBeNull();
  });

  it("maps lists in order", () => {
    const out = toClientMessages([row({ id: "a".repeat(25) }), row({ id: "b".repeat(25) })]);
    expect(out.map((m) => m.id)).toEqual(["a".repeat(25), "b".repeat(25)]);
  });
});
