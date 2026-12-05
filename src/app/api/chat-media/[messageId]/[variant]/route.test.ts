import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// GET /api/chat-media/<id>/<variant>: the authorisation matrix (CLAUDE.md "Private chat media"). Every refusal is the
// same 404 with no-store; a member gets a 302 to the legacy public URL (Phase 1 rows) or a presigned chat-bucket GET.

const ME = "cme0000000000000000000001";
const PEER = "cpeer00000000000000000001";
const OTHER = "cother0000000000000000001";
const CONV = "cconv00000000000000000001";
const MSG = "cmsg0000000000000000000001";
const BASE = "https://pub-123.r2.dev";
const PHOTO = `${BASE}/message-image/${PEER}/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jpg`;

type Msg = {
  id: string;
  conversationId: string;
  senderId: string;
  mediaType: string;
  mediaUrl: string | null;
  mediaThumbnailUrl: string | null;
  mediaStorage: string | null;
  mediaKey: string | null;
  mediaThumbnailKey: string | null;
  viewOnce: boolean;
  deletedForEveryoneAt: Date | null;
  deletedForUserIds: string[];
  moderationStatus: string;
};

let session: { user: { id: string; isGuest?: boolean }; issuedAt?: number } | null;
let user: Record<string, unknown> | null;
let message: Msg | null;
let membership: { hiddenAt: Date | null } | null;
let conversation: { isGroup: boolean; members: { userId: string; e2eeEnabledAt: Date | null }[] } | null;
let locked: boolean;
let collabHidden: boolean;
let blockedWith: Set<string>;
let rateAllowed: boolean;
let report: { id: string } | null;
let chatBucket: boolean;
const auditCreate = vi.fn<(args: unknown) => Promise<object>>(async () => ({}));
const auditFind = vi.fn(async () => null as null | { id: string });
const presignChatGet = vi.fn(
  async (key: string, opts: { expiresIn: number; signingDate?: Date; cacheControl: string }) =>
    `https://acct.r2.cloudflarestorage.com/chat/${key}?X-Amz-Expires=${opts.expiresIn}&d=${opts.signingDate?.getTime()}`,
);

vi.mock("@/lib/auth", () => ({ auth: async () => session }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findUnique: async () => user },
    message: { findUnique: async () => message },
    conversationMember: { findUnique: async () => membership },
    conversation: { findUnique: async () => conversation },
    report: { findFirst: async () => report },
    auditLog: { findFirst: () => auditFind(), create: (args: unknown) => auditCreate(args) },
  },
}));
vi.mock("@/lib/hidden-chats", () => ({
  isMembershipLocked: async (m: { hiddenAt: Date | null }) => m.hiddenAt !== null && locked,
}));
vi.mock("@/lib/collab-chat-visibility-server", () => ({ collabChatHiddenFor: async () => collabHidden }));
vi.mock("@/lib/blocks", () => ({ isBlockedEitherWay: async (_a: string, b: string) => blockedWith.has(b) }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => rateAllowed }));
vi.mock("@/lib/error-tracking", () => ({ captureError: async () => {} }));
vi.mock("@/lib/storage", () => ({
  isStorageConfigured: () => true,
  keyFromPublicUrl: (url: string) => (url.startsWith(`${BASE}/`) ? url.slice(BASE.length + 1) : null),
  publicUrlForKey: (key: string) => `${BASE}/${key}`,
  isChatBucketConfigured: () => chatBucket,
  presignChatGet: (key: string, opts: never) => presignChatGet(key, opts),
}));

const { GET } = await import("./route");

function photo(over: Partial<Msg> = {}): Msg {
  return {
    id: MSG,
    conversationId: CONV,
    senderId: PEER,
    mediaType: "IMAGE",
    mediaUrl: PHOTO,
    mediaThumbnailUrl: null,
    mediaStorage: null,
    mediaKey: null,
    mediaThumbnailKey: null,
    viewOnce: false,
    deletedForEveryoneAt: null,
    deletedForUserIds: [],
    moderationStatus: "PUBLISHED",
    ...over,
  };
}

async function get(variant = "m", id = MSG) {
  return GET(new NextRequest(`https://yukon3t.com/api/chat-media/${id}/${variant}`), {
    params: Promise.resolve({ messageId: id, variant }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  session = { user: { id: ME }, issuedAt: Math.floor(Date.now() / 1000) };
  user = {
    id: ME,
    status: "ACTIVE",
    isAdmin: false,
    isGuestPreview: false,
    sessionInvalidatedAt: null,
    emailVerified: new Date(),
    phoneVerifiedAt: null,
  };
  message = photo();
  membership = { hiddenAt: null };
  conversation = { isGroup: false, members: [{ userId: ME, e2eeEnabledAt: null }, { userId: PEER, e2eeEnabledAt: null }] };
  locked = false;
  collabHidden = false;
  blockedWith = new Set();
  rateAllowed = true;
  report = null;
  chatBucket = true;
});

function expect404(res: Response) {
  expect(res.status).toBe(404);
  expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  expect(res.headers.get("Location")).toBeNull();
}

describe("GET /api/chat-media/<id>/<variant>", () => {
  it("member of a 1:1: 302 to the legacy public URL, cached privately for the rest of the window", async () => {
    const res = await get();
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe(PHOTO);
    expect(res.headers.get("Cache-Control")).toMatch(/^private, max-age=\d+$/);
    const maxAge = Number(res.headers.get("Cache-Control")!.split("=")[1]);
    expect(maxAge).toBeGreaterThan(0);
    expect(maxAge).toBeLessThanOrEqual(900);
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
  });

  it("the sender of a message sees it like any member", async () => {
    message = photo({ senderId: ME });
    expect((await get()).status).toBe(302);
  });

  it("video frame and voice note", async () => {
    message = photo({ mediaType: "VIDEO", mediaUrl: `${BASE}/message-video/p/v.mp4`, mediaThumbnailUrl: `${BASE}/video-thumb/p/v.jpg` });
    expect((await get("t")).headers.get("Location")).toBe(`${BASE}/video-thumb/p/v.jpg`);
    message = photo({ mediaType: "AUDIO", mediaUrl: `${BASE}/message-audio/p/a.webm` });
    expect((await get("m")).headers.get("Location")).toBe(`${BASE}/message-audio/p/a.webm`);
    expect404(await get("t"));
  });

  it("a Muse shared into the chat redirects to the Muse's own public file", async () => {
    message = photo({ mediaType: "VIDEO", mediaUrl: `${BASE}/muse-video/${OTHER}/m.mp4`, mediaStorage: "PUBLIC_REF" });
    expect((await get()).headers.get("Location")).toBe(`${BASE}/muse-video/${OTHER}/m.mp4`);
  });

  it("a private row: presigned chat-bucket GET signed at the window start, 30 minutes", async () => {
    message = photo({ mediaUrl: null, mediaStorage: "PRIVATE", mediaKey: `chat/${PEER}/k.jpg` });
    const res = await get();
    expect(res.status).toBe(302);
    expect(presignChatGet).toHaveBeenCalledTimes(1);
    const [key, opts] = presignChatGet.mock.calls[0];
    expect(key).toBe(`chat/${PEER}/k.jpg`);
    expect(opts.expiresIn).toBe(1800);
    expect(opts.signingDate!.getTime() % (900 * 1000)).toBe(0);
    expect(opts.cacheControl).toMatch(/^private, max-age=\d+$/);
  });

  it("a secret chat: shorter window and links (5 / 15 minutes)", async () => {
    conversation = { isGroup: false, members: [{ userId: ME, e2eeEnabledAt: new Date() }, { userId: PEER, e2eeEnabledAt: new Date() }] };
    message = photo({ mediaUrl: null, mediaStorage: "PRIVATE", mediaKey: `chat/${PEER}/k.jpg` });
    const res = await get();
    expect(res.status).toBe(302);
    const [, opts] = presignChatGet.mock.calls[0];
    expect(opts.expiresIn).toBe(900);
    expect(opts.signingDate!.getTime() % (300 * 1000)).toBe(0);
    expect(Number(res.headers.get("Cache-Control")!.split("=")[1])).toBeLessThanOrEqual(300);
  });

  it("a private row without the bucket configured: 503", async () => {
    chatBucket = false;
    vi.spyOn(console, "error").mockImplementation(() => {});
    message = photo({ mediaUrl: null, mediaStorage: "PRIVATE", mediaKey: `chat/${PEER}/k.jpg` });
    expect((await get()).status).toBe(503);
  });

  it("no session: 401; an invalidated / inactive session: 401", async () => {
    session = null;
    expect((await get()).status).toBe(401);
    session = { user: { id: ME }, issuedAt: 1 };
    user = { ...user!, sessionInvalidatedAt: new Date() };
    expect((await get()).status).toBe(401);
    user = { ...user!, sessionInvalidatedAt: null, status: "SUSPENDED" };
    expect((await get()).status).toBe(401);
  });

  it("unverified accounts and guest previews: 404", async () => {
    user = { ...user!, emailVerified: null, phoneVerifiedAt: null };
    expect404(await get());
    user = { ...user!, emailVerified: new Date() };
    session = { user: { id: ME, isGuest: true } };
    expect404(await get());
  });

  it("bad paths: 404 before any session or database work", async () => {
    session = null;
    expect404(await get("x"));
    expect404(await get("m", "not-a-cuid!"));
  });

  it("over the per-user limit: 429", async () => {
    rateAllowed = false;
    const res = await get();
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
  });

  const refusals: [string, () => void][] = [
    ["missing message", () => (message = null)],
    ["view-once (even with a URL on the row)", () => (message = photo({ viewOnce: true }))],
    ["non-member", () => (membership = null)],
    ["sender who left the chat (owner decision D5)", () => {
      message = photo({ senderId: ME });
      membership = null;
    }],
    ["deleted for everyone", () => (message = photo({ deletedForEveryoneAt: new Date() }))],
    ["deleted for me", () => (message = photo({ deletedForUserIds: [ME] }))],
    ["removed by moderation", () => (message = photo({ moderationStatus: "REMOVED" }))],
    ["held (FLAGGED) for a non-sender", () => (message = photo({ moderationStatus: "FLAGGED" }))],
    ["hidden chat, locked", () => {
      membership = { hiddenAt: new Date() };
      locked = true;
    }],
    ["collab chat hidden by a block", () => (collabHidden = true)],
    ["1:1 block either way", () => (blockedWith = new Set([PEER]))],
    ["group: block between viewer and sender", () => {
      conversation = { isGroup: true, members: [{ userId: ME, e2eeEnabledAt: null }, { userId: PEER, e2eeEnabledAt: null }, { userId: OTHER, e2eeEnabledAt: null }] };
      blockedWith = new Set([PEER]);
    }],
    ["GIF variant t", () => (message = photo({ mediaType: "GIF", mediaUrl: "https://media.giphy.com/x.gif" }))],
    ["no media at all", () => (message = photo({ mediaType: "NONE", mediaUrl: null }))],
  ];
  for (const [name, setup] of refusals) {
    it(`refuses with the same 404: ${name}`, async () => {
      setup();
      expect404(await get(name.startsWith("GIF") ? "t" : "m"));
      expect(presignChatGet).not.toHaveBeenCalled();
    });
  }

  it("hidden chat, unlocked: served", async () => {
    membership = { hiddenAt: new Date() };
    locked = false;
    expect((await get()).status).toBe(302);
  });

  it("group: a block with someone other than the sender doesn't hide the sender's media", async () => {
    conversation = { isGroup: true, members: [{ userId: ME, e2eeEnabledAt: null }, { userId: PEER, e2eeEnabledAt: null }, { userId: OTHER, e2eeEnabledAt: null }] };
    blockedWith = new Set([OTHER]);
    expect((await get()).status).toBe(302);
  });

  it("the sender of a held message still sees its media", async () => {
    message = photo({ senderId: ME, moderationStatus: "FLAGGED" });
    expect((await get()).status).toBe(302);
  });

  it("admins: only for a reported or held message, with an audit row; never view-once/removed/deleted", async () => {
    user = { ...user!, isAdmin: true };
    membership = null;
    expect404(await get());
    expect(auditCreate).not.toHaveBeenCalled();

    report = { id: "crep0000000000000000000001" };
    expect((await get()).status).toBe(302);
    expect(auditCreate).toHaveBeenCalledTimes(1);
    const data = (auditCreate.mock.calls[0] as unknown as [{ data: Record<string, string> }])[0].data;
    expect(data).toMatchObject({ targetId: PEER, action: "CHAT_MEDIA_ADMIN_VIEWED", performedBy: ME });
    expect(data.reason).toContain(MSG);
    expect(data.reason).toContain("report:");

    // De-duplicated within the hour.
    auditFind.mockResolvedValueOnce({ id: "x" });
    expect((await get()).status).toBe(302);
    expect(auditCreate).toHaveBeenCalledTimes(1);

    report = null;
    message = photo({ moderationStatus: "FLAGGED" });
    expect((await get()).status).toBe(302);

    for (const m of [photo({ viewOnce: true, moderationStatus: "FLAGGED" }), photo({ moderationStatus: "REMOVED" }), photo({ deletedForEveryoneAt: new Date(), moderationStatus: "FLAGGED" })]) {
      message = m;
      expect404(await get());
    }
  });
});

// Phase 3 (CHAT_MEDIA_PRIVATE=all): ordinary chats' files are PRIVATE rows; access is decided per message, by the
// viewer's CURRENT membership of that message's own chat.
describe("Phase 3: private files in ordinary chats", () => {
  const FORWARDED_KEY = `chat/${PEER}/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.jpg`;
  const GROUP = {
    isGroup: true,
    members: [
      { userId: ME, e2eeEnabledAt: null },
      { userId: PEER, e2eeEnabledAt: null },
      { userId: OTHER, e2eeEnabledAt: null },
    ],
  };

  it("a PRIVATE photo forwarded into a group (same key): members get a presigned GET; after leaving, the leaver gets 404", async () => {
    // The forward copy: the forwarder's own message in the group, pointing at the original's object.
    message = photo({ senderId: OTHER, mediaUrl: null, mediaStorage: "PRIVATE", mediaKey: FORWARDED_KEY });
    conversation = GROUP;
    membership = { hiddenAt: null };
    const before = await get();
    expect(before.status).toBe(302);
    expect(presignChatGet.mock.calls[0][0]).toBe(FORWARDED_KEY);

    // ME leaves the group and reloads: no membership row any more.
    membership = null;
    conversation = { isGroup: true, members: GROUP.members.filter((m) => m.userId !== ME) };
    presignChatGet.mockClear();
    expect404(await get());
    expect(presignChatGet).not.toHaveBeenCalled();

    // Someone still in the group keeps seeing it.
    session = { user: { id: PEER }, issuedAt: Math.floor(Date.now() / 1000) };
    user = { ...user, id: PEER };
    membership = { hiddenAt: null };
    const other = await get();
    expect(other.status).toBe(302);
    expect(presignChatGet).toHaveBeenCalledWith(FORWARDED_KEY, expect.anything());
  });

  it("a 1:1 block hides a PRIVATE photo and a voice note from both sides", async () => {
    blockedWith = new Set([PEER]);
    message = photo({ mediaUrl: null, mediaStorage: "PRIVATE", mediaKey: FORWARDED_KEY });
    expect404(await get());
    message = photo({ mediaType: "AUDIO", mediaUrl: null, mediaStorage: "PRIVATE", mediaKey: `chat/${PEER}/cccccccc-cccc-cccc-cccc-cccccccccccc.webm` });
    expect404(await get());
    // The sender, looking at their own message while the other person blocked them: refused too.
    message = photo({ senderId: ME, mediaUrl: null, mediaStorage: "PRIVATE", mediaKey: FORWARDED_KEY });
    expect404(await get());
    expect(presignChatGet).not.toHaveBeenCalled();
  });

  it("a video frame of a PRIVATE group video: the `t` variant presigns the frame key", async () => {
    conversation = GROUP;
    message = photo({
      mediaType: "VIDEO",
      mediaUrl: null,
      mediaStorage: "PRIVATE",
      mediaKey: `chat/${PEER}/dddddddd-dddd-dddd-dddd-dddddddddddd.mp4`,
      mediaThumbnailKey: `chat-thumb/${PEER}/eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee.jpg`,
    });
    expect((await get("t")).status).toBe(302);
    expect(presignChatGet.mock.calls[0][0]).toBe(`chat-thumb/${PEER}/eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee.jpg`);
  });
});
