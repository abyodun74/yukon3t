import { beforeEach, describe, expect, it, vi } from "vitest";

// The group/conversation delete leak fix (src/lib/chat-media-cleanup.ts), against in-memory storage and an in-memory
// database: a deleted chat's files go, but never one that anything else still uses (a forwarded or shared copy in
// another chat, a Post, Muse, Story, Collab material, avatar...), never a foreign or Giphy URL, and never on a failed
// reference check.

const BASE = "https://pub-123.r2.dev";
const CONV = "cconvdeleted0000000000001";
const OTHER_CONV = "cconvother000000000000001";
const u = (key: string) => `${BASE}/${key}`;

// --- in-memory storage --------------------------------------------------------------------------------------------
const publicBucket = new Set<string>();
const chatBucket = new Set<string>();
const viewOnceBucket = new Set<string>();
let chatConfigured = true;
let failDeletes = false;
const deleteBrandedCopies = vi.fn<(urls: string[]) => Promise<void>>(async () => {});

vi.mock("@/lib/storage", () => ({
  isStorageConfigured: () => true,
  isChatBucketConfigured: () => chatConfigured,
  isViewOnceConfigured: () => true,
  keyFromPublicUrl: (url: string) => (url.startsWith(`${BASE}/`) ? url.slice(BASE.length + 1) : null),
  deleteObject: async (key: string) => {
    if (failDeletes) return false;
    publicBucket.delete(key);
    return true;
  },
  deleteChatObject: async (key: string) => {
    if (failDeletes) return false;
    chatBucket.delete(key);
    return true;
  },
  deletePrivateObject: async (key: string) => {
    if (failDeletes) throw new Error("r2 down");
    viewOnceBucket.delete(key);
    return true;
  },
}));
vi.mock("@/lib/branded-video-cleanup", () => ({ deleteBrandedCopies: (urls: string[]) => deleteBrandedCopies(urls) }));
vi.mock("@/lib/error-tracking", () => ({ captureError: async () => {} }));
const afterCallbacks: (() => Promise<unknown> | unknown)[] = [];
vi.mock("next/server", () => ({ after: (cb: () => unknown) => afterCallbacks.push(cb) }));

// --- in-memory database (just enough of Prisma's where/select for these queries) -------------------------------------
type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
let failReferenceCheck = false;

function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([field, cond]) => {
    if (field === "OR") return (cond as Row[]).some((c) => matches(row, c));
    if (field === "message") return matches(tables.message.find((m) => m.id === row.messageId) ?? {}, cond as Row);
    const value = row[field];
    if (cond !== null && typeof cond === "object") {
      const c = cond as { in?: unknown[]; hasSome?: unknown[]; not?: unknown };
      if (c.in) return c.in.includes(value);
      if (c.hasSome) return Array.isArray(value) && c.hasSome.some((x) => (value as unknown[]).includes(x));
      if ("not" in c) return value !== c.not && value !== undefined;
    }
    return value === cond;
  });
}

function model(name: string) {
  return {
    findMany: async ({ where }: { where?: Row }) => {
      if (failReferenceCheck && name !== "viewOnceMedia" && !(name === "message" && where && "conversationId" in where)) {
        throw new Error("db down");
      }
      return (tables[name] ?? []).filter((r) => matches(r, where));
    },
  };
}

vi.mock("@/lib/prisma", () => ({
  prisma: new Proxy({}, { get: (_t, name: string) => model(name) }),
}));

const { collectConversationMedia, deleteCollectedChatMedia, deleteChatMediaIfUnreferenced, cleanUpDeletedChatMedia, isDeletableChatPublicUrl } =
  await import("./chat-media-cleanup");

function msg(over: Row): Row {
  return {
    id: `m${Math.random().toString(36).slice(2)}`,
    conversationId: CONV,
    mediaUrl: null,
    mediaThumbnailUrl: null,
    mediaKey: null,
    mediaThumbnailKey: null,
    ...over,
  };
}

/** Deletes the chat's rows the way the cascade does (messages + their ViewOnceMedia). */
function cascadeDelete(conversationId: string) {
  const gone = new Set(tables.message.filter((m) => m.conversationId === conversationId).map((m) => m.id));
  tables.message = tables.message.filter((m) => !gone.has(m.id));
  tables.viewOnceMedia = tables.viewOnceMedia.filter((v) => !gone.has(v.messageId as string));
}

const OWN_PHOTO = "message-image/u1/own.jpg";
const OWN_VIDEO = "message-video/u1/own.mp4";
const OWN_FRAME = "video-thumb/u1/own.jpg";
const OWN_VOICE = "message-audio/u1/own.webm";
const FORWARDED = "message-image/u1/forwarded.jpg";
const MUSE = "muse-video/u2/muse.mp4";
const POST = "post-image/u3/shared-in.jpg";
const STORY = "story-image/u4/story.jpg";
const COLLAB = "collab-material/u5/notes.pdf";
const COMMENT = "comment-video/u6/c.mp4";

beforeEach(() => {
  vi.clearAllMocks();
  afterCallbacks.length = 0;
  chatConfigured = true;
  failDeletes = false;
  failReferenceCheck = false;
  publicBucket.clear();
  chatBucket.clear();
  viewOnceBucket.clear();
  for (const k of [OWN_PHOTO, OWN_VIDEO, OWN_FRAME, OWN_VOICE, FORWARDED, MUSE, POST, STORY, COLLAB, COMMENT]) publicBucket.add(k);
  for (const k of ["chat/u1/a.jpg", "chat/u1/b.jpg", "chat-thumb/u1/b.jpg"]) chatBucket.add(k);
  viewOnceBucket.add(`view-once-final/${CONV}/v1.jpg`);

  tables.message = [
    msg({ mediaUrl: u(OWN_PHOTO) }),
    msg({ mediaUrl: u(OWN_VIDEO), mediaThumbnailUrl: u(OWN_FRAME) }),
    msg({ mediaUrl: u(OWN_VOICE) }),
    msg({ mediaUrl: u(FORWARDED) }),
    msg({ mediaUrl: u(MUSE) }),
    msg({ mediaUrl: u(POST) }),
    msg({ mediaUrl: u(STORY) }),
    msg({ mediaUrl: u(COLLAB) }),
    msg({ mediaUrl: u(COMMENT) }),
    msg({ mediaUrl: "https://media.giphy.com/media/x/giphy.gif" }),
    msg({ mediaUrl: "https://elsewhere.example/a.jpg" }),
    msg({ mediaUrl: "/api/avatar/u1/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa-t.jpg" }),
    msg({ mediaStorage: "PRIVATE", mediaKey: "chat/u1/a.jpg" }),
    msg({ mediaStorage: "PRIVATE", mediaKey: "chat/u1/b.jpg", mediaThumbnailKey: "chat-thumb/u1/b.jpg" }),
    msg({ id: "vo1", mediaUrl: null }),
    // Another chat: a forwarded copy of one photo and of one private file.
    msg({ conversationId: OTHER_CONV, mediaUrl: u(FORWARDED) }),
    msg({ conversationId: OTHER_CONV, mediaStorage: "PRIVATE", mediaKey: "chat/u1/b.jpg" }),
  ];
  tables.viewOnceMedia = [{ messageId: "vo1", objectKey: `view-once-final/${CONV}/v1.jpg` }];
  tables.muse = [{ videoUrl: u(MUSE), videoThumbnailUrl: null, audioUrl: null }];
  tables.post = [{ mediaUrls: [u(POST)], videoUrl: null, videoThumbnailUrl: null }];
  tables.story = [{ mediaUrl: u(STORY), mediaThumbnailUrl: null, audioUrl: null }];
  tables.comment = [{ videoUrl: u(COMMENT), videoThumbnailUrl: null, audioUrl: null }];
});

async function deleteChat() {
  const collected = await collectConversationMedia(CONV);
  cascadeDelete(CONV);
  await deleteCollectedChatMedia(collected);
  return collected;
}

describe("deleting a whole chat's media", () => {
  it("collects our own files only, before the delete", async () => {
    const c = await collectConversationMedia(CONV);
    expect(c.publicUrls.sort()).toEqual(
      [OWN_PHOTO, OWN_VIDEO, OWN_FRAME, OWN_VOICE, FORWARDED, MUSE, POST, STORY, COMMENT].map(u).sort(),
    );
    expect(c.publicUrls).not.toContain(u(COLLAB));
    expect(c.chatKeys.sort()).toEqual(["chat-thumb/u1/b.jpg", "chat/u1/a.jpg", "chat/u1/b.jpg"]);
    expect(c.viewOnceKeys).toEqual([`view-once-final/${CONV}/v1.jpg`]);
  });

  it("deletes the chat's own files and keeps every shared one", async () => {
    await deleteChat();
    for (const gone of [OWN_PHOTO, OWN_VIDEO, OWN_FRAME, OWN_VOICE]) expect(publicBucket.has(gone)).toBe(false);
    // Forwarded into another chat (same URL), a Muse / Post / Story / Comment file, a Collab material: all kept.
    for (const kept of [FORWARDED, MUSE, POST, STORY, COLLAB, COMMENT]) expect(publicBucket.has(kept)).toBe(true);
    // Private chat bucket by key refcount: b.jpg is still used by the forward copy; its frame and a.jpg are not.
    expect(chatBucket.has("chat/u1/a.jpg")).toBe(false);
    expect(chatBucket.has("chat/u1/b.jpg")).toBe(true);
    expect(chatBucket.has("chat-thumb/u1/b.jpg")).toBe(false);
    expect(viewOnceBucket.size).toBe(0);
    // Deleted files take their branded copies with them.
    expect(deleteBrandedCopies).toHaveBeenCalled();
  });

  it("is idempotent: a second run changes nothing and throws nothing", async () => {
    const collected = await deleteChat();
    const before = [...publicBucket].sort();
    await deleteCollectedChatMedia(collected);
    expect([...publicBucket].sort()).toEqual(before);
  });

  it("deletes nothing public if the reference check fails", async () => {
    const collected = await collectConversationMedia(CONV);
    cascadeDelete(CONV);
    failReferenceCheck = true;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await deleteCollectedChatMedia(collected);
    for (const k of [OWN_PHOTO, OWN_VIDEO, OWN_FRAME, OWN_VOICE]) expect(publicBucket.has(k)).toBe(true);
    expect(chatBucket.has("chat/u1/a.jpg")).toBe(true);
    errors.mockRestore();
  });

  it("never throws when storage deletes fail", async () => {
    const collected = await collectConversationMedia(CONV);
    cascadeDelete(CONV);
    failDeletes = true;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(deleteCollectedChatMedia(collected)).resolves.toBeUndefined();
    errors.mockRestore();
  });

  it("collect never throws either (empty on a database error)", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const original = tables.message;
    // @ts-expect-error break the table on purpose
    tables.message = null;
    expect(await collectConversationMedia(CONV)).toEqual({ publicUrls: [], chatKeys: [], viewOnceKeys: [] });
    tables.message = original;
    errors.mockRestore();
  });

  it("the chat-bucket half is a no-op without the bucket", async () => {
    chatConfigured = false;
    expect(await deleteChatMediaIfUnreferenced(["chat/u1/a.jpg"])).toBe(0);
    expect(chatBucket.has("chat/u1/a.jpg")).toBe(true);
  });

  it("schedules the deletion after the response (after()), and nothing for a chat without files", async () => {
    cleanUpDeletedChatMedia({ publicUrls: [], chatKeys: [], viewOnceKeys: [] });
    expect(afterCallbacks).toHaveLength(0);
    const collected = await collectConversationMedia(CONV);
    cascadeDelete(CONV);
    cleanUpDeletedChatMedia(collected);
    expect(afterCallbacks).toHaveLength(1);
    expect(publicBucket.has(OWN_PHOTO)).toBe(true);
    await afterCallbacks[0]();
    expect(publicBucket.has(OWN_PHOTO)).toBe(false);
  });

  it("isDeletableChatPublicUrl: our files only, never Collab materials, Giphy, avatars or foreign URLs", () => {
    const keyOf = (url: string) => (url.startsWith(`${BASE}/`) ? url.slice(BASE.length + 1) : null);
    expect(isDeletableChatPublicUrl(u(OWN_PHOTO), keyOf)).toBe(true);
    for (const bad of [u(COLLAB), "https://media.giphy.com/x.gif", "/api/avatar/u/x-t.jpg", "https://x.example/a.jpg", u("../x"), null, ""]) {
      expect(isDeletableChatPublicUrl(bad, keyOf)).toBe(false);
    }
  });
});
