import { beforeEach, describe, expect, it, vi } from "vitest";

// getMuseForPost (actions/muse.ts): opening a Home video in the Muse viewer swaps the post for its Muse only when the
// post is that Muse's reshare, the viewer can see the post (getVisiblePostsWhere) and the Muse (published, or their
// own; nobody blocked either way). Anything else answers item: null and the viewer keeps showing the post.

const ME = "cme00000000001";
const RESHARER = "cresharer00001";
const MUSE_AUTHOR = "cmuseauthor001";
const POST = "cpost000000001";
const MUSE = "cmuse000000001";
const user = { id: ME, isAdmin: false };
const VISIBLE = { moderationStatus: "PUBLISHED", OR: [{ visibility: "PUBLIC" }] };

const postFindFirst = vi.fn();
const museRepostFindFirst = vi.fn();
const museFindUnique = vi.fn();
// The Muses holding the Muse's file (its download-hint sources: video-file-rules.ts), read in one query.
const museFindMany = vi.fn();
const DAY = (d: number) => new Date(Date.UTC(2026, 10, d, 10));
const isBlockedEitherWay = vi.fn();

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth-guards", () => ({ requireVerifiedViewer: async () => user, requireVerifiedUser: async () => user }));
vi.mock("@/lib/post-visibility", () => ({ getVisiblePostsWhere: async () => VISIBLE }));
vi.mock("@/lib/blocks", () => ({
  getBlockedEitherWayIds: async () => new Set(),
  isBlockedEitherWay: (a: string, b: string) => isBlockedEitherWay(a, b),
}));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => true }));
vi.mock("@/lib/moderation", () => ({ moderateMedia: vi.fn(), moderateText: vi.fn() }));
vi.mock("@/lib/storage", () => ({
  MEDIA_LIMITS: {},
  HIVE_VIDEO_MODERATION_MAX_SECONDS: 60,
  MAX_STORY_VIDEO_SECONDS: 120,
  STORY_LIFETIME_MS: 86_400_000,
  verifyUploadedSize: vi.fn(),
  keyFromPublicUrl: vi.fn(),
}));
vi.mock("@/lib/owned-uploads", () => ({ deleteOwnedUploads: vi.fn() }));
vi.mock("@/lib/cloudflare-stream", () => ({ isStreamConfigured: () => false, createStreamCopy: vi.fn() }));
vi.mock("@/lib/media-cleanup", () => ({ deleteMediaIfUnreferenced: vi.fn() }));
vi.mock("@/lib/notify-push", () => ({ pushActivityNotification: vi.fn() }));
vi.mock("@/lib/notify-subscribers", () => ({ notifySubscribers: vi.fn() }));
vi.mock("@/lib/realtime-server", () => ({ publishEvent: vi.fn() }));
vi.mock("@/lib/error-tracking", () => ({ captureError: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    post: { findFirst: (a: unknown) => postFindFirst(a) },
    museRepost: { findFirst: (a: unknown) => museRepostFindFirst(a) },
    muse: { findUnique: (a: unknown) => museFindUnique(a), findMany: (a: unknown) => museFindMany(a) },
    story: { findMany: async () => [] },
    subscription: { findUnique: async () => null },
  },
}));

const { getMuseForPost } = await import("@/app/actions/muse");

function muse(overrides: Record<string, unknown> = {}) {
  return {
    id: MUSE,
    authorId: MUSE_AUTHOR,
    caption: "clip",
    mediaType: "VIDEO",
    videoUrl: "https://media.example/clip.mp4",
    videoThumbnailUrl: null,
    videoDurationSeconds: 20,
    embedProvider: null,
    embedId: null,
    audioUrl: null,
    moderationStatus: "PUBLISHED",
    createdAt: new Date("2026-11-01T10:00:00Z"),
    likeCount: 3,
    commentCount: 1,
    shareCount: 0,
    repostCount: 1,
    viewCount: 9,
    sharedPostId: null,
    author: { id: MUSE_AUTHOR, name: "Ada", avatarUrl: null, allowMuseDownloads: true },
    reactions: [],
    reposts: [],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  isBlockedEitherWay.mockResolvedValue(false);
  postFindFirst.mockResolvedValue({ authorId: RESHARER });
  museRepostFindFirst.mockResolvedValue({ museId: MUSE });
  museFindUnique.mockResolvedValue(muse());
  museFindMany.mockResolvedValue([source(DAY(1), MUSE_AUTHOR)]);
});

function source(createdAt: Date, authorId: string, opts: { audioUrl?: string | null; allow?: boolean } = {}) {
  return {
    videoUrl: "https://media.example/clip.mp4",
    createdAt,
    authorId,
    audioUrl: opts.audioUrl ?? null,
    author: { allowMuseDownloads: opts.allow ?? true },
  };
}

describe("getMuseForPost", () => {
  it("returns the Muse a visible reshare post plays", async () => {
    const result = await getMuseForPost(POST);
    expect(result.error).toBeNull();
    expect(result.item).toMatchObject({ id: MUSE, videoUrl: "https://media.example/clip.mp4", likeCount: 3 });
    expect(postFindFirst).toHaveBeenCalledWith({ where: { id: POST, ...VISIBLE }, select: { authorId: true } });
    // Keyed on the resharer as well as the post: MuseRepost's (userId, museId) index.
    expect(museRepostFindFirst).toHaveBeenCalledWith({ where: { userId: RESHARER, postId: POST }, select: { museId: true } });
  });

  it("hands back the Muse's own like group, so its card syncs only with cards of that group", async () => {
    // Someone else's reshare has no group (like-groups.ts, same-author rule): the Muse card must not take its likes.
    museFindUnique.mockResolvedValue(muse({ likeGroupId: null }));
    expect((await getMuseForPost(POST)).item).toMatchObject({ id: MUSE, likeGroupId: null });
    // The Muse's own author's reshare: both are in the Muse's group.
    museFindUnique.mockResolvedValue(muse({ likeGroupId: MUSE }));
    expect((await getMuseForPost(POST)).item).toMatchObject({ id: MUSE, likeGroupId: MUSE });
  });

  it("looks nothing else up for a post the viewer can't see", async () => {
    postFindFirst.mockResolvedValue(null);
    expect(await getMuseForPost(POST)).toEqual({ error: "not_found", item: null });
    expect(museRepostFindFirst).not.toHaveBeenCalled();
    expect(museFindUnique).not.toHaveBeenCalled();
  });

  it("answers no Muse for an ordinary video post", async () => {
    museRepostFindFirst.mockResolvedValue(null);
    expect(await getMuseForPost(POST)).toEqual({ error: null, item: null });
    expect(museFindUnique).not.toHaveBeenCalled();
  });

  it("hides a Muse no longer published from anyone but its author", async () => {
    museFindUnique.mockResolvedValue(muse({ moderationStatus: "FLAGGED" }));
    expect((await getMuseForPost(POST)).item).toBeNull();
  });

  it("hides a Muse whose author is blocked either way", async () => {
    isBlockedEitherWay.mockResolvedValue(true);
    expect((await getMuseForPost(POST)).item).toBeNull();
    expect(isBlockedEitherWay).toHaveBeenCalledWith(ME, MUSE_AUTHOR);
  });

  it("says whether Download is offered, and keeps the creator's setting itself on the server", async () => {
    const item = (await getMuseForPost(POST)).item;
    expect(item).toMatchObject({ downloadable: true, author: { id: MUSE_AUTHOR, name: "Ada", avatarUrl: null } });
    expect(item?.author).not.toHaveProperty("allowMuseDownloads");

    // Its creator turned downloads off.
    museFindMany.mockResolvedValue([source(DAY(1), MUSE_AUTHOR, { allow: false })]);
    expect((await getMuseForPost(POST)).item?.downloadable).toBe(false);
    museFindUnique.mockResolvedValue(muse({ audioUrl: "https://media.example/sound.m4a" }));
    museFindMany.mockResolvedValue([source(DAY(1), MUSE_AUTHOR)]);
    expect((await getMuseForPost(POST)).item?.downloadable).toBe(false);
  });

  it("the hint follows inherited rules (an older audio Muse or a downloads-off creator of the file) and fails closed", async () => {
    // B1: this Muse (day 1 in the fixture) was made from a reshare of an older Muse with its own sound track.
    museFindUnique.mockResolvedValue(muse({ createdAt: DAY(10) }));
    museFindMany.mockResolvedValue([source(DAY(1), "cother00000001", { audioUrl: "https://media.example/s.m4a" }), source(DAY(10), MUSE_AUTHOR)]);
    expect((await getMuseForPost(POST)).item?.downloadable).toBe(false);
    museFindMany.mockResolvedValue([source(DAY(1), "cother00000001", { allow: false }), source(DAY(10), MUSE_AUTHOR)]);
    expect((await getMuseForPost(POST)).item?.downloadable).toBe(false);
    // A copy made later from this Muse never changes it.
    museFindMany.mockResolvedValue([source(DAY(10), MUSE_AUTHOR), source(DAY(20), "cother00000001", { allow: false })]);
    expect((await getMuseForPost(POST)).item?.downloadable).toBe(true);
    museFindMany.mockRejectedValue(new Error("db down"));
    expect((await getMuseForPost(POST)).item?.downloadable).toBe(false);
  });

  it("answers no Muse when the reshared Muse is gone", async () => {
    museFindUnique.mockResolvedValue(null);
    expect((await getMuseForPost(POST)).item).toBeNull();
  });
});
