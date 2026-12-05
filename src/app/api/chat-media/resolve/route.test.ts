import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// POST /api/chat-media/resolve: playable links for chat videos and voice notes, same authorisation as the GET route.

const ME = "cme0000000000000000000001";
const PEER = "cpeer00000000000000000001";
const CONV = "cconv00000000000000000001";
const A = "cmsga000000000000000000001";
const B = "cmsgb000000000000000000001";
const C = "cmsgc000000000000000000001";
const BASE = "https://pub-123.r2.dev";

type Msg = Record<string, unknown> & { id: string };
let messages: Map<string, Msg>;
let sessionOk = true;
let rateCalls: { name: string; rate?: number }[] = [];
let rateAllowed = true;
let chatBucket = true;
const presignChatGet = vi.fn(async (key: string, opts: { expiresIn: number }) => `https://acct.r2.cloudflarestorage.com/chat/${key}?e=${opts.expiresIn}`);
const findUnique = vi.fn(async ({ where }: { where: { id: string } }) => messages.get(where.id) ?? null);

vi.mock("@/lib/auth", () => ({ auth: async () => (sessionOk ? { user: { id: ME }, issuedAt: Math.floor(Date.now() / 1000) } : null) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      findUnique: async () => ({
        id: ME,
        status: "ACTIVE",
        isAdmin: false,
        isGuestPreview: false,
        sessionInvalidatedAt: null,
        emailVerified: new Date(),
        phoneVerifiedAt: null,
      }),
    },
    message: { findUnique: (args: never) => findUnique(args) },
    conversationMember: { findUnique: async () => ({ hiddenAt: null }) },
    conversation: {
      findUnique: vi.fn(async () => ({ isGroup: false, members: [{ userId: ME, e2eeEnabledAt: null }, { userId: PEER, e2eeEnabledAt: null }] })),
    },
    report: { findFirst: async () => null },
    auditLog: { findFirst: async () => null, create: async () => ({}) },
  },
}));
vi.mock("@/lib/hidden-chats", () => ({ isMembershipLocked: async () => false }));
vi.mock("@/lib/collab-chat-visibility-server", () => ({ collabChatHiddenFor: async () => false }));
vi.mock("@/lib/blocks", () => ({ isBlockedEitherWay: async () => false }));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: async (name: string, _id: string, opts?: { rate?: number }) => {
    rateCalls.push({ name, rate: opts?.rate });
    return rateAllowed;
  },
}));
vi.mock("@/lib/error-tracking", () => ({ captureError: async () => {} }));
vi.mock("@/lib/storage", () => ({
  isStorageConfigured: () => true,
  keyFromPublicUrl: (url: string) => (url.startsWith(`${BASE}/`) ? url.slice(BASE.length + 1) : null),
  publicUrlForKey: (key: string) => `${BASE}/${key}`,
  isChatBucketConfigured: () => chatBucket,
  presignChatGet: (key: string, opts: never) => presignChatGet(key, opts),
}));

const { POST } = await import("./route");
const { prisma } = await import("@/lib/prisma");

function msg(id: string, over: Record<string, unknown> = {}): Msg {
  return {
    id,
    conversationId: CONV,
    senderId: PEER,
    mediaType: "VIDEO",
    mediaUrl: `${BASE}/message-video/${PEER}/${id}.mp4`,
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

function post(body: unknown, headers: Record<string, string> = { "x-yk-chat-media": "1", origin: "https://yukon3t.com", host: "yukon3t.com" }) {
  return POST(
    new NextRequest("https://yukon3t.com/api/chat-media/resolve", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  messages = new Map([
    [A, msg(A)],
    [B, msg(B, { mediaType: "AUDIO", mediaUrl: null, mediaStorage: "PRIVATE", mediaKey: `chat/${PEER}/b.webm` })],
    [C, msg(C, { viewOnce: true, mediaUrl: null })],
  ]);
  sessionOk = true;
  rateCalls = [];
  rateAllowed = true;
  chatBucket = true;
});

describe("POST /api/chat-media/resolve", () => {
  it("refuses a request without the same-origin header, or from another origin", async () => {
    expect((await post({ items: [{ id: A, variant: "m" }] }, { origin: "https://yukon3t.com", host: "yukon3t.com" })).status).toBe(403);
    expect(
      (await post({ items: [{ id: A, variant: "m" }] }, { "x-yk-chat-media": "1", origin: "https://evil.example", host: "yukon3t.com" })).status,
    ).toBe(403);
  });

  it("401 without a session", async () => {
    sessionOk = false;
    expect((await post({ items: [{ id: A, variant: "m" }] })).status).toBe(401);
  });

  it("validates the body: 1..50 items of a message id and m|t", async () => {
    expect((await post({ items: [] })).status).toBe(400);
    expect((await post({ items: Array.from({ length: 51 }, () => ({ id: A, variant: "m" })) })).status).toBe(400);
    expect((await post({ items: [{ id: A, variant: "x" }] })).status).toBe(400);
    expect((await post({ items: [{ id: "https://evil", variant: "m" }] })).status).toBe(400);
    expect((await post({ url: "https://x" })).status).toBe(400);
  });

  it("answers per item: legacy public URL (no expiry), private presigned 2h link, null for a refusal", async () => {
    const res = await post({ items: [{ id: A, variant: "m" }, { id: B, variant: "m" }, { id: C, variant: "m" }] });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    const body = await res.json();
    expect(body.ok).toBe(true);
    const [a, b, c] = body.links;
    expect(a).toEqual({ id: A, variant: "m", url: `${BASE}/message-video/${PEER}/${A}.mp4`, expiresAt: null });
    expect(b.url).toContain(`chat/${PEER}/b.webm`);
    expect(b.url).toContain("e=7200");
    expect(b.expiresAt).toBeGreaterThan(Date.now() + 100 * 60 * 1000);
    expect(b.expiresAt).toBeLessThanOrEqual(Date.now() + 2 * 3600 * 1000);
    expect(c).toEqual({ id: C, variant: "m", url: null, expiresAt: null });
  });

  it("counts every item against chatMediaResolve, and answers 429 over it", async () => {
    await post({ items: [{ id: A, variant: "m" }, { id: B, variant: "m" }] });
    expect(rateCalls).toEqual([{ name: "chatMediaResolve", rate: 2 }]);
    rateAllowed = false;
    expect((await post({ items: [{ id: A, variant: "m" }] })).status).toBe(429);
  });

  it("looks the conversation up once for a batch from one chat", async () => {
    await post({ items: [{ id: A, variant: "m" }, { id: B, variant: "m" }] });
    expect(prisma.conversation.findUnique).toHaveBeenCalledTimes(1);
  });
});
