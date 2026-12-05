import { beforeEach, describe, expect, it, vi } from "vitest";

// prepareChatMediaDownload (POST /api/chat-media-download): a download link only for a member who can see the chat,
// never for view-once media, a secret chat, a block, a deleted/held message, a locked hidden chat, a Muse copy or a URL
// that isn't one of our own stored objects.

const ME = "cme00000000001";
const PEER = "cpeer000000001";
const CONV = "cconv000000001";
const BASE = "https://media.example.com";
const PHOTO = `${BASE}/message-image/${PEER}/a.jpg`;
const VIDEO = `${BASE}/message-video/${PEER}/b.mp4`;

type MessageRow = {
  id: string;
  conversationId: string;
  senderId: string;
  mediaType: string;
  mediaUrl: string | null;
  viewOnce: boolean;
  deletedForEveryoneAt: Date | null;
  deletedForUserIds: string[];
  moderationStatus: string;
  createdAt: Date;
};

let message: MessageRow | null;
let membership: { hiddenAt: Date | null } | null;
let conversation: { isGroup: boolean; members: { userId: string; e2eeEnabledAt: Date | null }[] } | null;
let locked = false;
let collabHidden = false;
let blocked = false;
let museCopy = false;
let rateAllowed = true;
let configured = true;
let head: { size: number; contentType: string } | null;
const presign = vi.fn(async (key: string, opts: { fileName: string; contentType: string; ttlSeconds: number }) =>
  `https://acct.r2.cloudflarestorage.com/bucket/${key}?sig=1&name=${opts.fileName}`,
);
const headCalls = vi.fn();
const rateCalls = vi.fn();

vi.mock("@/lib/storage", () => ({
  isStorageConfigured: () => configured,
  keyFromPublicUrl: (url: string) => (url.startsWith(`${BASE}/`) ? url.slice(BASE.length + 1) : null),
  headPublicObject: async (key: string) => {
    headCalls(key);
    return head;
  },
  presignPublicDownload: (key: string, opts: { fileName: string; contentType: string; ttlSeconds: number }) =>
    presign(key, opts),
}));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: async (name: string, id: string) => {
    rateCalls(name, id);
    return rateAllowed;
  },
}));
vi.mock("@/lib/hidden-chats", () => ({ isMembershipLocked: async (m: { hiddenAt: Date | null }) => m.hiddenAt !== null && locked }));
vi.mock("@/lib/collab-chat-visibility-server", () => ({ collabChatHiddenFor: async () => collabHidden }));
vi.mock("@/lib/blocks", () => ({ isBlockedEitherWay: async () => blocked }));
vi.mock("@/lib/video-file-rules-server", () => ({ loadFileSources: async () => new Map() }));
vi.mock("@/lib/video-file-rules", () => ({ isMuseCopy: () => museCopy }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    message: { findUnique: async () => message },
    conversationMember: { findUnique: async () => membership },
    conversation: { findUnique: async () => conversation },
  },
}));

const { prepareChatMediaDownload } = await import("./chat-media-download-server");

function photoMessage(overrides: Partial<MessageRow> = {}): MessageRow {
  return {
    id: "cmessage000001",
    conversationId: CONV,
    senderId: PEER,
    mediaType: "IMAGE",
    mediaUrl: PHOTO,
    viewOnce: false,
    deletedForEveryoneAt: null,
    deletedForUserIds: [],
    moderationStatus: "PUBLISHED",
    createdAt: new Date(Date.UTC(2026, 11, 4, 15, 30, 12)),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  message = photoMessage();
  membership = { hiddenAt: null };
  conversation = { isGroup: false, members: [{ userId: ME, e2eeEnabledAt: null }, { userId: PEER, e2eeEnabledAt: null }] };
  locked = false;
  collabHidden = false;
  blocked = false;
  museCopy = false;
  rateAllowed = true;
  configured = true;
  head = { size: 1234, contentType: "image/jpeg" };
});

describe("prepareChatMediaDownload", () => {
  it("gives a member a download link for a received photo, named by kind, time and real type", async () => {
    const answer = await prepareChatMediaDownload(ME, "cmessage000001");
    expect(answer).toEqual({
      ok: true,
      url: expect.stringContaining("message-image/"),
      fileName: "yukon3t-photo-2026-12-04-153012.jpg",
      kind: "photo",
    });
    expect(presign).toHaveBeenCalledWith(`message-image/${PEER}/a.jpg`, {
      fileName: "yukon3t-photo-2026-12-04-153012.jpg",
      contentType: "image/jpeg",
      ttlSeconds: 300,
    });
    expect(rateCalls).toHaveBeenCalledWith("chatMediaDownload", ME);
  });

  it("gives a link for a video (sent or received) with the stored type's extension", async () => {
    message = photoMessage({ mediaType: "VIDEO", mediaUrl: VIDEO, senderId: ME });
    head = { size: 50_000_000, contentType: "video/quicktime" };
    const answer = await prepareChatMediaDownload(ME, "cmessage000001");
    expect(answer).toMatchObject({ ok: true, kind: "video", fileName: "yukon3t-video-2026-12-04-153012.mov" });
  });

  it("refuses view-once media and never touches storage for it, even with a crafted URL on the row", async () => {
    for (const mediaUrl of [null, PHOTO, `${BASE}/view-once-final/${CONV}/x.jpg`]) {
      message = photoMessage({ viewOnce: true, mediaUrl });
      expect(await prepareChatMediaDownload(ME, "cmessage000001")).toEqual({ ok: false, error: "view_once" });
    }
    message = photoMessage({ viewOnce: true, mediaType: "VIDEO", mediaUrl: null });
    expect(await prepareChatMediaDownload(ME, "cmessage000001")).toEqual({ ok: false, error: "view_once" });
    expect(headCalls).not.toHaveBeenCalled();
    expect(presign).not.toHaveBeenCalled();
    expect(rateCalls).not.toHaveBeenCalled();
  });

  it("refuses someone who isn't (or is no longer) in the chat, the same way as a missing message", async () => {
    membership = null;
    expect(await prepareChatMediaDownload(ME, "cmessage000001")).toEqual({ ok: false, error: "unavailable" });
    membership = { hiddenAt: null };
    message = null;
    expect(await prepareChatMediaDownload(ME, "cmessage000001")).toEqual({ ok: false, error: "unavailable" });
    message = photoMessage();
    collabHidden = true;
    expect(await prepareChatMediaDownload(ME, "cmessage000001")).toEqual({ ok: false, error: "unavailable" });
    expect(presign).not.toHaveBeenCalled();
  });

  it("refuses a deleted (for everyone or for me), held or removed message", async () => {
    for (const m of [
      photoMessage({ deletedForEveryoneAt: new Date() }),
      photoMessage({ deletedForUserIds: [ME] }),
    ]) {
      message = m;
      expect(await prepareChatMediaDownload(ME, "cmessage000001")).toEqual({ ok: false, error: "unavailable" });
    }
    for (const status of ["FLAGGED", "REMOVED"]) {
      message = photoMessage({ moderationStatus: status });
      expect(await prepareChatMediaDownload(ME, "cmessage000001")).toEqual({ ok: false, error: "not_saveable" });
    }
    expect(presign).not.toHaveBeenCalled();
  });

  it("refuses a hidden chat that is locked", async () => {
    membership = { hiddenAt: new Date() };
    locked = true;
    expect(await prepareChatMediaDownload(ME, "cmessage000001")).toEqual({ ok: false, error: "hidden_locked" });
    locked = false;
    expect(await prepareChatMediaDownload(ME, "cmessage000001")).toMatchObject({ ok: true });
  });

  it("refuses a secret chat, a block, and a blocked sender in a group", async () => {
    conversation = { isGroup: false, members: [{ userId: ME, e2eeEnabledAt: new Date() }, { userId: PEER, e2eeEnabledAt: new Date() }] };
    expect(await prepareChatMediaDownload(ME, "cmessage000001")).toEqual({ ok: false, error: "not_saveable" });
    conversation = { isGroup: false, members: [{ userId: ME, e2eeEnabledAt: null }, { userId: PEER, e2eeEnabledAt: null }] };
    blocked = true;
    expect(await prepareChatMediaDownload(ME, "cmessage000001")).toEqual({ ok: false, error: "unavailable" });
    conversation = { isGroup: true, members: [{ userId: ME, e2eeEnabledAt: null }, { userId: PEER, e2eeEnabledAt: null }] };
    expect(await prepareChatMediaDownload(ME, "cmessage000001")).toEqual({ ok: false, error: "unavailable" });
    // My own message in a group isn't refused over a block with someone else.
    message = photoMessage({ senderId: ME });
    expect(await prepareChatMediaDownload(ME, "cmessage000001")).toMatchObject({ ok: true });
  });

  it("refuses other message kinds and any URL that isn't one of our own stored objects (no open proxy)", async () => {
    for (const mediaType of ["GIF", "AUDIO", "NONE"]) {
      message = photoMessage({ mediaType });
      expect(await prepareChatMediaDownload(ME, "cmessage000001")).toEqual({ ok: false, error: "not_saveable" });
    }
    for (const mediaUrl of ["https://media.giphy.com/media/x/giphy.gif", "https://evil.example/a.jpg", `${BASE}/../secret`]) {
      message = photoMessage({ mediaUrl });
      expect(await prepareChatMediaDownload(ME, "cmessage000001")).toEqual({ ok: false, error: "not_saveable" });
    }
    expect(presign).not.toHaveBeenCalled();
  });

  it("refuses a copy of a Muse's video", async () => {
    message = photoMessage({ mediaType: "VIDEO", mediaUrl: VIDEO });
    head = { size: 1, contentType: "video/mp4" };
    museCopy = true;
    expect(await prepareChatMediaDownload(ME, "cmessage000001")).toEqual({ ok: false, error: "not_saveable" });
    expect(presign).not.toHaveBeenCalled();
  });

  it("refuses a stored file whose type doesn't match the message, and a file that is gone", async () => {
    head = { size: 1, contentType: "text/html" };
    expect(await prepareChatMediaDownload(ME, "cmessage000001")).toEqual({ ok: false, error: "not_saveable" });
    head = null;
    expect(await prepareChatMediaDownload(ME, "cmessage000001")).toEqual({ ok: false, error: "unavailable" });
    expect(presign).not.toHaveBeenCalled();
  });

  it("is rate limited, and not configured without storage", async () => {
    rateAllowed = false;
    expect(await prepareChatMediaDownload(ME, "cmessage000001")).toEqual({ ok: false, error: "rate_limited" });
    configured = false;
    expect(await prepareChatMediaDownload(ME, "cmessage000001")).toEqual({ ok: false, error: "not_configured" });
    expect(presign).not.toHaveBeenCalled();
  });
});
