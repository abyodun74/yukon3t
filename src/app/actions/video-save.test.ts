import { beforeEach, describe, expect, it, vi } from "vitest";

// getOriginalVideoSave: the full-screen viewer's Save (and the native controls' download) for a post or chat video's
// ORIGINAL file is offered only when the server says it isn't a copy of a Muse's video. Fails closed.

const ME = "cme00000000001";
const POST = "cpost000000001";
const MESSAGE = "cmessage000001";
const VIDEO = "https://media.example.com/video/u1/a.mp4";
const CREATED = new Date("2026-11-10T10:00:00Z");

let post: { mediaType: string; videoUrl: string | null; musicTrack: string | null; createdAt: Date } | null;
let message: {
  conversationId: string;
  mediaType: string;
  mediaUrl: string | null;
  viewOnce: boolean;
  createdAt: Date;
} | null;
let copyOf: { id: string } | null;
let copyCheckFails = false;
let locked = false;
let collabHidden = false;
const museFindFirst = vi.fn();
const messageFindFirst = vi.fn();

vi.mock("@/lib/auth-guards", () => ({ requireVerifiedViewer: async () => ({ id: ME }) }));
vi.mock("@/lib/post-visibility", () => ({ getVisiblePostsWhere: async () => ({ moderationStatus: "PUBLISHED" }) }));
vi.mock("@/lib/hidden-chats", () => ({ isConversationLocked: async () => locked }));
vi.mock("@/lib/collab-chat-visibility-server", () => ({ collabChatHiddenFor: async () => collabHidden }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    post: { findFirst: async () => post },
    message: {
      findFirst: async (a: unknown) => {
        messageFindFirst(a);
        return message;
      },
    },
    muse: {
      findFirst: async (a: unknown) => {
        museFindFirst(a);
        if (copyCheckFails) throw new Error("db down");
        return copyOf;
      },
    },
  },
}));

const { getOriginalVideoSave } = await import("./video-save");

beforeEach(() => {
  vi.clearAllMocks();
  post = { mediaType: "VIDEO", videoUrl: VIDEO, musicTrack: null, createdAt: CREATED };
  message = { conversationId: "cconv000000001", mediaType: "VIDEO", mediaUrl: VIDEO, viewOnce: false, createdAt: CREATED };
  copyOf = null;
  copyCheckFails = false;
  locked = false;
  collabHidden = false;
});

describe("getOriginalVideoSave", () => {
  it("offers Save for a post or chat video that isn't a Muse copy (today's behaviour)", async () => {
    expect(await getOriginalVideoSave({ kind: "post", id: POST })).toEqual({ allowed: true });
    expect(await getOriginalVideoSave({ kind: "message", id: MESSAGE })).toEqual({ allowed: true });
    expect(museFindFirst.mock.calls[0][0]).toEqual({
      where: { videoUrl: VIDEO, createdAt: { lte: CREATED } },
      select: { id: true },
    });
  });

  it("never for a copy of a Muse's video: a Home reshare, a Story repost on the feed, a Muse sent to a friend", async () => {
    copyOf = { id: "cmuse000000001" };
    expect(await getOriginalVideoSave({ kind: "post", id: POST })).toEqual({ allowed: false });
    expect(await getOriginalVideoSave({ kind: "message", id: MESSAGE })).toEqual({ allowed: false });
  });

  it("fails closed: a failed check, content the viewer can't see, a bad id", async () => {
    copyCheckFails = true;
    expect(await getOriginalVideoSave({ kind: "post", id: POST })).toEqual({ allowed: false });
    copyCheckFails = false;
    post = null;
    expect(await getOriginalVideoSave({ kind: "post", id: POST })).toEqual({ allowed: false });
    message = null;
    expect(await getOriginalVideoSave({ kind: "message", id: MESSAGE })).toEqual({ allowed: false });
    expect(await getOriginalVideoSave({ kind: "post", id: VIDEO })).toEqual({ allowed: false });
    expect(await getOriginalVideoSave({ kind: "story", id: POST } as never)).toEqual({ allowed: false });
  });

  it("reads a message only through the viewer's own membership, and not in a locked or hidden chat", async () => {
    await getOriginalVideoSave({ kind: "message", id: MESSAGE });
    expect(messageFindFirst.mock.calls[0][0]).toMatchObject({
      where: { id: MESSAGE, deletedForEveryoneAt: null, conversation: { members: { some: { userId: ME } } } },
    });
    locked = true;
    expect(await getOriginalVideoSave({ kind: "message", id: MESSAGE })).toEqual({ allowed: false });
    locked = false;
    collabHidden = true;
    expect(await getOriginalVideoSave({ kind: "message", id: MESSAGE })).toEqual({ allowed: false });
  });

  it("offers nothing for a video whose music replaces its sound, or a view-once message", async () => {
    post = { ...post!, musicTrack: "sunrise" };
    expect(await getOriginalVideoSave({ kind: "post", id: POST })).toEqual({ allowed: false });
    message = { ...message!, viewOnce: true };
    expect(await getOriginalVideoSave({ kind: "message", id: MESSAGE })).toEqual({ allowed: false });
  });
});
