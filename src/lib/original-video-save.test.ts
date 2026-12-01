import { beforeEach, describe, expect, it, vi } from "vitest";

// originalVideoSaveAllowed (POST /api/video-save): Save for a post's or chat message's ORIGINAL video file only when
// the viewer can see it and it isn't a copy of a Muse's video. A fixed number of queries for any number of videos.

const ME = "cme00000000001";
const BASE = "https://media.example.com";
const VIDEO = `${BASE}/video/cuploader00001/a.mp4`;
const OTHER = `${BASE}/video/cuploader00001/b.mp4`;
const day = (d: number) => new Date(Date.UTC(2026, 10, d, 10));

type PostRow = { id: string; mediaType: string; videoUrl: string | null; musicTrack: string | null; createdAt: Date };
type MessageRow = {
  id: string;
  conversationId: string;
  mediaType: string;
  mediaUrl: string | null;
  viewOnce: boolean;
  createdAt: Date;
};
type SourceRow = {
  videoUrl: string;
  createdAt: Date;
  authorId: string;
  audioUrl: string | null;
  author: { allowMuseDownloads: boolean };
};
let posts: PostRow[];
let messages: MessageRow[];
let sourceMuses: SourceRow[];
let audioStories: { mediaUrl: string; createdAt: Date; authorId: string }[];
let hidden = new Set<string>();
let locked = new Set<string>();
let fail = false;
const museFindMany = vi.fn();
const messageFindMany = vi.fn();

vi.mock("@/lib/storage", () => ({
  keyFromPublicUrl: (url: string) => (url.startsWith(`${BASE}/`) ? url.slice(BASE.length + 1) : null),
}));
vi.mock("@/lib/post-visibility", () => ({ getVisiblePostsWhere: async () => ({ moderationStatus: "PUBLISHED" }) }));
vi.mock("@/lib/hidden-chats", () => ({ isConversationLocked: async (_u: string, id: string) => locked.has(id) }));
vi.mock("@/lib/collab-chat-visibility-server", () => ({ collabChatsHiddenFor: async () => hidden }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    post: { findMany: async () => posts },
    message: {
      findMany: async (a: unknown) => {
        messageFindMany(a);
        return messages;
      },
    },
    muse: {
      findMany: async (a: unknown) => {
        museFindMany(a);
        if (fail) throw new Error("db down");
        return sourceMuses;
      },
    },
    story: { findMany: async () => audioStories },
  },
}));

const { originalVideoSaveAllowed } = await import("./original-video-save");

beforeEach(() => {
  vi.clearAllMocks();
  posts = [
    { id: "cpost000000001", mediaType: "VIDEO", videoUrl: VIDEO, musicTrack: null, createdAt: day(5) },
    { id: "cpost000000002", mediaType: "VIDEO", videoUrl: OTHER, musicTrack: null, createdAt: day(5) },
  ];
  messages = [
    {
      id: "cmessage000001",
      conversationId: "cconv000000001",
      mediaType: "VIDEO",
      mediaUrl: VIDEO,
      viewOnce: false,
      createdAt: day(6),
    },
  ];
  sourceMuses = [];
  audioStories = [];
  hidden = new Set();
  locked = new Set();
  fail = false;
});

const targets = [
  { kind: "post" as const, id: "cpost000000001" },
  { kind: "post" as const, id: "cpost000000002" },
  { kind: "message" as const, id: "cmessage000001" },
];

describe("originalVideoSaveAllowed", () => {
  it("allows today's Save for videos that aren't Muse copies, in one read of the files' sources", async () => {
    const result = await originalVideoSaveAllowed(ME, targets);
    expect(Object.fromEntries(result)).toEqual({
      "post:cpost000000001": true,
      "post:cpost000000002": true,
      "message:cmessage000001": true,
    });
    expect(museFindMany).toHaveBeenCalledTimes(1);
    expect(messageFindMany.mock.calls[0][0]).toMatchObject({
      where: { deletedForEveryoneAt: null, conversation: { members: { some: { userId: ME } } } },
    });
  });

  it("never for a copy of a Muse's video (Home reshare, Send to a friend), nor of a sound-track Story", async () => {
    sourceMuses = [
      { videoUrl: VIDEO, createdAt: day(1), authorId: "cauthor0000001", audioUrl: null, author: { allowMuseDownloads: true } },
    ];
    let result = await originalVideoSaveAllowed(ME, targets);
    expect(result.get("post:cpost000000001")).toBe(false);
    expect(result.get("message:cmessage000001")).toBe(false);
    expect(result.get("post:cpost000000002")).toBe(true);

    sourceMuses = [];
    audioStories = [{ mediaUrl: OTHER, createdAt: day(1), authorId: "cauthor0000001" }];
    result = await originalVideoSaveAllowed(ME, targets);
    expect(result.get("post:cpost000000002")).toBe(false);
  });

  it("the post a Muse was made from (older than the Muse) keeps its Save", async () => {
    sourceMuses = [
      { videoUrl: VIDEO, createdAt: day(20), authorId: "cauthor0000001", audioUrl: null, author: { allowMuseDownloads: true } },
    ];
    expect((await originalVideoSaveAllowed(ME, targets)).get("post:cpost000000001")).toBe(true);
  });

  it("fails closed: unseen content, hidden or locked chats, view-once, and any error", async () => {
    const unseen = await originalVideoSaveAllowed(ME, [{ kind: "post", id: "cpost000000009" }]);
    expect(unseen.get("post:cpost000000009")).toBe(false);
    hidden = new Set(["cconv000000001"]);
    expect((await originalVideoSaveAllowed(ME, targets)).get("message:cmessage000001")).toBe(false);
    hidden = new Set();
    locked = new Set(["cconv000000001"]);
    expect((await originalVideoSaveAllowed(ME, targets)).get("message:cmessage000001")).toBe(false);
    locked = new Set();
    messages = [{ ...messages[0], viewOnce: true }];
    expect((await originalVideoSaveAllowed(ME, targets)).get("message:cmessage000001")).toBe(false);
    fail = true;
    expect([...(await originalVideoSaveAllowed(ME, targets)).values()]).toEqual([false, false, false]);
  });
});
