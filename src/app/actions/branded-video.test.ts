import { beforeEach, describe, expect, it, vi } from "vitest";

// getBrandedVideoStatus takes the post, never a URL: it brands only the video that post holds, and only for a viewer
// who may see it. A Muse reshared to Home follows the Muse's own download rules ("link_only"). Before, any bucket URL
// was accepted from anyone signed in.

const ME = "cme00000000001";
const AUTHOR = "cauthor0000001";
const RESHARER = "creshare000001";
const POST = "cpost000000001";
const MUSE = "cmuse000000001";
const BASE = "https://media.example.com";
const VIDEO = `${BASE}/video/cuploader00001/a.mp4`;
const DAY1 = new Date("2026-11-01T10:00:00Z");

let visiblePost: {
  authorId: string;
  createdAt?: Date;
  mediaType: string;
  videoUrl: string | null;
  musicTrack: string | null;
} | null;
// Other Muses holding the post's file (day 1, older than the post), sound-track Stories, and a failing read.
type SourceRow = { createdAt: Date; authorId: string; audioUrl: string | null; author: { allowMuseDownloads: boolean } };
let sourceMuses: SourceRow[] = [];
let audioStories: { createdAt: Date; authorId: string }[] = [];
let sourcesFail = false;
const museFindMany = vi.fn();
let reshare: { museId: string } | null;
let muse: {
  authorId: string;
  moderationStatus: string;
  mediaType: string;
  videoUrl: string | null;
  audioUrl: string | null;
  author: { allowMuseDownloads: boolean };
} | null;
let blocked = false;
let allowed = true;
let configured = true;
const getOrAdvance = vi.fn();
const postFindFirst = vi.fn();
const reshareFindFirst = vi.fn();

vi.mock("@/lib/auth-guards", () => ({ requireVerifiedUser: async () => ({ id: ME }) }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => allowed }));
vi.mock("@/lib/error-tracking", () => ({ captureError: vi.fn() }));
vi.mock("@/lib/branded-video-service", () => ({
  isBrandingConfigured: () => configured,
  getOrAdvanceBrandedVideo: (...a: unknown[]) => getOrAdvance(...a),
}));
vi.mock("@/lib/post-visibility", () => ({ getVisiblePostsWhere: async () => ({ moderationStatus: "PUBLISHED" }) }));
vi.mock("@/lib/blocks", () => ({ isBlockedEitherWay: async () => blocked }));
vi.mock("@/lib/storage", () => ({
  keyFromPublicUrl: (url: string) => (url.startsWith(`${BASE}/`) ? url.slice(BASE.length + 1) : null),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    post: {
      findFirst: async (a: unknown) => {
        postFindFirst(a);
        return visiblePost;
      },
    },
    museRepost: {
      findFirst: async (a: unknown) => {
        reshareFindFirst(a);
        return reshare;
      },
    },
    muse: {
      findUnique: async () => (muse ? { ...muse, createdAt: DAY1 } : null),
      findMany: async (a: unknown) => {
        museFindMany(a);
        if (sourcesFail) throw new Error("db down");
        // A reshared Muse is itself one of its file's sources.
        const self = reshare && muse ? [{ createdAt: DAY1, authorId: muse.authorId, audioUrl: muse.audioUrl, author: muse.author }] : [];
        return [...self, ...sourceMuses].map((m) => ({ ...m, videoUrl: VIDEO }));
      },
    },
    story: { findMany: async () => audioStories.map((st) => ({ ...st, mediaUrl: VIDEO })) },
  },
}));

const { getBrandedVideoStatus } = await import("./branded-video");

beforeEach(() => {
  vi.clearAllMocks();
  visiblePost = {
    authorId: RESHARER,
    createdAt: new Date("2026-11-02T10:00:00Z"),
    mediaType: "VIDEO",
    videoUrl: VIDEO,
    musicTrack: null,
  };
  reshare = null;
  sourceMuses = [];
  audioStories = [];
  sourcesFail = false;
  muse = {
    authorId: AUTHOR,
    moderationStatus: "PUBLISHED",
    mediaType: "VIDEO",
    videoUrl: VIDEO,
    audioUrl: null,
    author: { allowMuseDownloads: true },
  };
  blocked = false;
  allowed = true;
  configured = true;
  getOrAdvance.mockResolvedValue({ status: "pending" });
});

describe("getBrandedVideoStatus", () => {
  it("brands the video a post the viewer can see holds, read through the feed's visibility rule", async () => {
    expect(await getBrandedVideoStatus(POST)).toEqual({ status: "pending", fallback: true });
    expect(postFindFirst.mock.calls[0][0]).toMatchObject({ where: { id: POST, moderationStatus: "PUBLISHED" } });
    expect(getOrAdvance).toHaveBeenCalledWith(VIDEO, expect.any(AbortSignal), { create: true });
  });

  it("answers unavailable, starting nothing, for a post the viewer can't see or one without its own video file", async () => {
    visiblePost = null;
    expect(await getBrandedVideoStatus(POST)).toEqual({ status: "unavailable", fallback: false });
    visiblePost = { authorId: RESHARER, mediaType: "EMBED", videoUrl: null, musicTrack: null };
    expect(await getBrandedVideoStatus(POST)).toEqual({ status: "unavailable", fallback: false });
    // Music replaces the video's sound: the file (original sound) is never handed out.
    visiblePost = { authorId: RESHARER, mediaType: "VIDEO", videoUrl: VIDEO, musicTrack: "sunrise" };
    expect(await getBrandedVideoStatus(POST)).toEqual({ status: "unavailable", fallback: false });
    expect(getOrAdvance).not.toHaveBeenCalled();
  });

  it("rejects anything that isn't a post id (a URL included)", async () => {
    expect(await getBrandedVideoStatus(VIDEO)).toEqual({ status: "unavailable", fallback: false });
    expect(await getBrandedVideoStatus({ kind: "post", id: POST } as never)).toEqual({ status: "unavailable", fallback: false });
    expect(postFindFirst).not.toHaveBeenCalled();
    expect(getOrAdvance).not.toHaveBeenCalled();
  });

  it("a reshared Muse is link only when its creator turned downloads off or it has its own sound track", async () => {
    reshare = { museId: MUSE };
    muse = { ...muse!, author: { allowMuseDownloads: false } };
    expect(await getBrandedVideoStatus(POST)).toEqual({ status: "link_only", fallback: false });
    expect(reshareFindFirst.mock.calls[0][0]).toMatchObject({ where: { userId: RESHARER, postId: POST } });

    muse = { ...muse!, author: { allowMuseDownloads: true }, audioUrl: "https://media.example.com/audio/u1/s.m4a" };
    expect(await getBrandedVideoStatus(POST)).toEqual({ status: "link_only", fallback: false });

    // Decided before the limiter or configuration can answer with something the client falls back on.
    allowed = false;
    configured = false;
    expect(await getBrandedVideoStatus(POST)).toEqual({ status: "link_only", fallback: false });
    expect(getOrAdvance).not.toHaveBeenCalled();
  });

  it("any later copy of a Muse whose creator turned downloads off (a Story repost, say) is link only", async () => {
    sourceMuses = [{ createdAt: DAY1, authorId: AUTHOR, audioUrl: null, author: { allowMuseDownloads: false } }];
    expect(await getBrandedVideoStatus(POST)).toEqual({ status: "link_only", fallback: false });
    expect(museFindMany.mock.calls[0][0]).toMatchObject({ where: { videoUrl: { in: [VIDEO] } } });
    // Only Muses as old as the post or older: a Muse made FROM this post later doesn't change the post's rules.
    sourceMuses = [{ createdAt: new Date("2026-11-20T10:00:00Z"), authorId: AUTHOR, audioUrl: null, author: { allowMuseDownloads: false } }];
    expect(await getBrandedVideoStatus(POST)).toEqual({ status: "pending", fallback: true });
    expect(getOrAdvance).toHaveBeenCalledTimes(1);
  });

  it("B1 Story route: an audio Muse's Story reposted to the feed is link only, Muse deleted or not", async () => {
    // Day 1: AUTHOR's Muse with its own sound track; it became a Story; that Story was reposted to the feed (this post).
    sourceMuses = [{ createdAt: DAY1, authorId: AUTHOR, audioUrl: `${BASE}/audio/a.m4a`, author: { allowMuseDownloads: true } }];
    audioStories = [{ createdAt: DAY1, authorId: AUTHOR }];
    expect(await getBrandedVideoStatus(POST)).toEqual({ status: "link_only", fallback: false });
    sourceMuses = [];
    expect(await getBrandedVideoStatus(POST)).toEqual({ status: "link_only", fallback: false });
    expect(getOrAdvance).not.toHaveBeenCalled();
  });

  it("a reshared Muse whose creator allows downloads is branded like any post video; its creator always may", async () => {
    reshare = { museId: MUSE };
    await getBrandedVideoStatus(POST);
    expect(getOrAdvance).toHaveBeenCalledTimes(1);

    muse = { ...muse!, authorId: ME, author: { allowMuseDownloads: false } };
    await getBrandedVideoStatus(POST);
    expect(getOrAdvance).toHaveBeenCalledTimes(2);
  });

  it("never lets the share sheet fall back to the original file of a Muse copy, even while branding is pending", async () => {
    sourceMuses = [{ createdAt: DAY1, authorId: AUTHOR, audioUrl: null, author: { allowMuseDownloads: true } }];
    expect(await getBrandedVideoStatus(POST)).toEqual({ status: "pending", fallback: false });
    configured = false;
    expect(await getBrandedVideoStatus(POST)).toEqual({ status: "unavailable", fallback: false });
    configured = true;
    getOrAdvance.mockResolvedValue({ status: "failed" });
    expect(await getBrandedVideoStatus(POST)).toEqual({ status: "failed", fallback: false });
    // Not a copy: today's fallback stays.
    sourceMuses = [];
    expect(await getBrandedVideoStatus(POST)).toEqual({ status: "failed", fallback: true });
  });

  it("fails closed when the copy check itself fails", async () => {
    sourcesFail = true;
    expect(await getBrandedVideoStatus(POST)).toEqual({ status: "unavailable", fallback: false });
    expect(getOrAdvance).not.toHaveBeenCalled();
  });
});
