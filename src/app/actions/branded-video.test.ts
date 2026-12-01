import { beforeEach, describe, expect, it, vi } from "vitest";

// getBrandedVideoStatus takes the post or Muse, never a URL: it brands only the video that content holds, and only for
// a viewer who may see it. Before, any bucket URL was accepted from anyone signed in.

const ME = "cme00000000001";
const AUTHOR = "cauthor0000001";
const POST = "cpost000000001";
const MUSE = "cmuse000000001";
const VIDEO = "https://media.example.com/video/u1/a.mp4";

let visiblePost: { mediaType: string; videoUrl: string | null; musicTrack: string | null } | null;
let muse: { authorId: string; moderationStatus: string; mediaType: string; videoUrl: string | null } | null;
let blocked = false;
let allowed = true;
const getOrAdvance = vi.fn();
const postFindFirst = vi.fn();

vi.mock("@/lib/auth-guards", () => ({ requireVerifiedUser: async () => ({ id: ME }) }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => allowed }));
vi.mock("@/lib/error-tracking", () => ({ captureError: vi.fn() }));
vi.mock("@/lib/branded-video-service", () => ({
  isBrandingConfigured: () => true,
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
    muse: { findUnique: async () => muse },
  },
}));

const { getBrandedVideoStatus } = await import("./branded-video");

beforeEach(() => {
  vi.clearAllMocks();
  visiblePost = { mediaType: "VIDEO", videoUrl: VIDEO, musicTrack: null };
  muse = { authorId: AUTHOR, moderationStatus: "PUBLISHED", mediaType: "VIDEO", videoUrl: VIDEO };
  blocked = false;
  allowed = true;
  getOrAdvance.mockResolvedValue({ status: "pending" });
});

describe("getBrandedVideoStatus", () => {
  it("brands the video a post the viewer can see holds, read through the feed's visibility rule", async () => {
    expect(await getBrandedVideoStatus({ kind: "post", id: POST })).toEqual({ status: "pending" });
    expect(postFindFirst.mock.calls[0][0]).toMatchObject({ where: { id: POST, moderationStatus: "PUBLISHED" } });
    expect(getOrAdvance).toHaveBeenCalledWith(VIDEO, expect.any(AbortSignal), { create: true });
  });

  it("answers unavailable, starting nothing, for a post the viewer can't see or one without its own video file", async () => {
    visiblePost = null;
    expect(await getBrandedVideoStatus({ kind: "post", id: POST })).toEqual({ status: "unavailable" });
    visiblePost = { mediaType: "EMBED", videoUrl: null, musicTrack: null };
    expect(await getBrandedVideoStatus({ kind: "post", id: POST })).toEqual({ status: "unavailable" });
    // Music replaces the video's sound: the file (original sound) is never handed out.
    visiblePost = { mediaType: "VIDEO", videoUrl: VIDEO, musicTrack: "sunrise" };
    expect(await getBrandedVideoStatus({ kind: "post", id: POST })).toEqual({ status: "unavailable" });
    expect(getOrAdvance).not.toHaveBeenCalled();
  });

  it("brands a published Muse's video, never one blocked either way, unpublished (unless their own) or an embed", async () => {
    await getBrandedVideoStatus({ kind: "muse", id: MUSE });
    expect(getOrAdvance).toHaveBeenCalledTimes(1);

    blocked = true;
    expect(await getBrandedVideoStatus({ kind: "muse", id: MUSE })).toEqual({ status: "unavailable" });
    blocked = false;
    muse = { authorId: AUTHOR, moderationStatus: "FLAGGED", mediaType: "VIDEO", videoUrl: VIDEO };
    expect(await getBrandedVideoStatus({ kind: "muse", id: MUSE })).toEqual({ status: "unavailable" });
    muse = { authorId: AUTHOR, moderationStatus: "PUBLISHED", mediaType: "EMBED", videoUrl: null };
    expect(await getBrandedVideoStatus({ kind: "muse", id: MUSE })).toEqual({ status: "unavailable" });
    expect(getOrAdvance).toHaveBeenCalledTimes(1);

    muse = { authorId: ME, moderationStatus: "FLAGGED", mediaType: "VIDEO", videoUrl: VIDEO };
    await getBrandedVideoStatus({ kind: "muse", id: MUSE });
    expect(getOrAdvance).toHaveBeenCalledTimes(2);
  });

  it("rejects anything that isn't a post or Muse id (a URL included)", async () => {
    expect(await getBrandedVideoStatus(VIDEO as never)).toEqual({ status: "unavailable" });
    expect(await getBrandedVideoStatus({ kind: "story", id: POST } as never)).toEqual({ status: "unavailable" });
    expect(await getBrandedVideoStatus({ kind: "post", id: VIDEO })).toEqual({ status: "unavailable" });
    expect(getOrAdvance).not.toHaveBeenCalled();
  });
});
