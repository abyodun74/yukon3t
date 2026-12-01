import { beforeEach, describe, expect, it, vi } from "vitest";

// getBrandedVideoStatus takes the post, never a URL: it brands only the video that post holds, and only for a viewer
// who may see it. A Muse reshared to Home follows the Muse's own download rules ("link_only"). Before, any bucket URL
// was accepted from anyone signed in.

const ME = "cme00000000001";
const AUTHOR = "cauthor0000001";
const RESHARER = "creshare000001";
const POST = "cpost000000001";
const MUSE = "cmuse000000001";
const VIDEO = "https://media.example.com/video/u1/a.mp4";

let visiblePost: {
  authorId: string;
  createdAt?: Date;
  mediaType: string;
  videoUrl: string | null;
  musicTrack: string | null;
} | null;
let offMuse: { id: string } | null = null;
// A Muse (as old as the post or older) with the post's file: the post is a copy of a Muse's video.
let copyOf: { id: string } | null = null;
let copyCheckFails = false;
const museFindFirst = vi.fn();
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
      findUnique: async () => (muse ? { ...muse, createdAt: new Date("2026-11-01T10:00:00Z") } : null),
      findFirst: async (a: { where: { author?: unknown } }) => {
        // museDownloadsOffForFile asks about the creator's setting; isMuseCopyVideo only whether a Muse has the file.
        if (!a.where.author) {
          if (copyCheckFails) throw new Error("db down");
          return copyOf;
        }
        museFindFirst(a);
        return offMuse;
      },
    },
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
  offMuse = null;
  copyOf = null;
  copyCheckFails = false;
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
    offMuse = { id: MUSE };
    expect(await getBrandedVideoStatus(POST)).toEqual({ status: "link_only", fallback: false });
    // Only Muses as old as the post or older: a Muse made FROM this post later doesn't change the post's rules.
    expect(museFindFirst.mock.calls[0][0]).toMatchObject({
      where: { videoUrl: VIDEO, authorId: { not: ME }, createdAt: { lte: new Date("2026-11-02T10:00:00Z") } },
    });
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
    copyOf = { id: MUSE };
    expect(await getBrandedVideoStatus(POST)).toEqual({ status: "pending", fallback: false });
    configured = false;
    expect(await getBrandedVideoStatus(POST)).toEqual({ status: "unavailable", fallback: false });
    configured = true;
    getOrAdvance.mockResolvedValue({ status: "failed" });
    expect(await getBrandedVideoStatus(POST)).toEqual({ status: "failed", fallback: false });
    // Not a copy: today's fallback stays.
    copyOf = null;
    expect(await getBrandedVideoStatus(POST)).toEqual({ status: "failed", fallback: true });
  });

  it("fails closed when the copy check itself fails", async () => {
    copyCheckFails = true;
    expect(await getBrandedVideoStatus(POST)).toEqual({ status: "unavailable", fallback: false });
    expect(getOrAdvance).not.toHaveBeenCalled();
  });
});
