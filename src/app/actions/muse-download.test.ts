import { beforeEach, describe, expect, it, vi } from "vitest";

// prepareMuseDownload: the branded copy of a Muse's video, for a verified member who can see the Muse and may take its
// file (uploaded VIDEO, no replacement audio, creator allows downloads unless it's their own). Never the original.

const ME = "cme00000000001";
const AUTHOR = "cauthor0000001";
const MUSE = "cmuse000000001";
const VIDEO = "https://media.example.com/video/u1/a.mp4";
const BRANDED = "https://media.example.com/video/u1/a.branded.mp4";

type MuseRow = {
  authorId: string;
  mediaType: string;
  videoUrl: string | null;
  audioUrl: string | null;
  moderationStatus: string;
  author: { allowMuseDownloads: boolean };
};
let muse: MuseRow | null;
// Another (or this) Muse with the same file whose creator turned downloads off, as museDownloadsOffForFile finds it.
let offMuse: { id: string } | null = null;
const museFindFirst = vi.fn();
let blocked = false;
let configured = true;
let rendition: { status: string } | null = null;
const limiterCalls: string[] = [];
let limited = new Set<string>();
const getOrAdvance = vi.fn();

vi.mock("@/lib/auth-guards", () => ({ requireVerifiedUser: async () => ({ id: ME }) }));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: async (name: string) => {
    limiterCalls.push(name);
    return !limited.has(name);
  },
}));
vi.mock("@/lib/error-tracking", () => ({ captureError: vi.fn() }));
vi.mock("@/lib/blocks", () => ({ isBlockedEitherWay: async () => blocked }));
vi.mock("@/lib/branded-video-service", () => ({
  isBrandingConfigured: () => configured,
  getOrAdvanceBrandedVideo: (...a: unknown[]) => getOrAdvance(...a),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    muse: {
      findUnique: async () => (muse ? { ...muse, createdAt: new Date("2026-11-01T10:00:00Z") } : null),
      findFirst: async (a: unknown) => {
        museFindFirst(a);
        return offMuse;
      },
    },
    brandedVideoRendition: { findUnique: async () => rendition },
  },
}));

const { prepareMuseDownload } = await import("./muse-download");

beforeEach(() => {
  vi.clearAllMocks();
  muse = {
    authorId: AUTHOR,
    mediaType: "VIDEO",
    videoUrl: VIDEO,
    audioUrl: null,
    moderationStatus: "PUBLISHED",
    author: { allowMuseDownloads: true },
  };
  blocked = false;
  configured = true;
  rendition = null;
  offMuse = null;
  limiterCalls.length = 0;
  limited = new Set();
  getOrAdvance.mockResolvedValue({ status: "pending" });
});

describe("prepareMuseDownload", () => {
  it("hands out the branded copy once it is ready, made from the Muse's own video", async () => {
    getOrAdvance.mockResolvedValue({ status: "ready", url: BRANDED });
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "ready", url: BRANDED });
    expect(getOrAdvance).toHaveBeenCalledWith(VIDEO, expect.any(AbortSignal), { create: true });
  });

  it("never falls back to the original: a copy that can't be made is unavailable", async () => {
    getOrAdvance.mockResolvedValue({ status: "failed" });
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "unavailable", reason: "failed" });
    rendition = { status: "FAILED" };
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "unavailable", reason: "failed" });
    rendition = null;
    configured = false;
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "unavailable", reason: "not_configured" });
    getOrAdvance.mockRejectedValue(new Error("cloudflare down"));
    configured = true;
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "pending" });
  });

  it("refuses a Muse the viewer can't see, exactly like a missing one", async () => {
    blocked = true;
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "unavailable", reason: "not_found" });
    blocked = false;
    muse = { ...muse!, moderationStatus: "FLAGGED" };
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "unavailable", reason: "not_found" });
    muse = null;
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "unavailable", reason: "not_found" });
    expect(await prepareMuseDownload("not-an-id")).toEqual({ status: "unavailable", reason: "not_found" });
    expect(getOrAdvance).not.toHaveBeenCalled();
  });

  it("refuses embeds, Muses with replacement audio (their creator included) and creators who turned downloads off", async () => {
    muse = { ...muse!, mediaType: "EMBED", videoUrl: null };
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "unavailable", reason: "embed" });
    muse = { ...muse!, mediaType: "VIDEO", videoUrl: VIDEO, audioUrl: "https://media.example.com/audio/u1/s.m4a" };
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "unavailable", reason: "audio" });
    muse = { ...muse!, authorId: ME };
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "unavailable", reason: "audio" });
    muse = { ...muse!, authorId: AUTHOR, audioUrl: null, author: { allowMuseDownloads: false } };
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "unavailable", reason: "not_allowed" });
    expect(getOrAdvance).not.toHaveBeenCalled();
  });

  it("follows a creator's \"off\" to every later copy of their video (a Muse made from a reshare or a Story)", async () => {
    offMuse = { id: "coriginal00001" };
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "unavailable", reason: "not_allowed" });
    expect(museFindFirst.mock.calls[0][0]).toEqual({
      where: {
        videoUrl: VIDEO,
        authorId: { not: ME },
        createdAt: { lte: new Date("2026-11-01T10:00:00Z") },
        author: { allowMuseDownloads: false },
      },
      select: { id: true },
    });
    expect(getOrAdvance).not.toHaveBeenCalled();
  });

  it("lets creators download their own Muse whatever their setting", async () => {
    muse = { ...muse!, authorId: ME, author: { allowMuseDownloads: false } };
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "pending" });
    expect(getOrAdvance).toHaveBeenCalledTimes(1);
  });

  it("charges museDownload to start or hand out, and only the poll limiter while a copy is being made", async () => {
    await prepareMuseDownload(MUSE);
    rendition = { status: "PENDING" };
    await prepareMuseDownload(MUSE);
    await prepareMuseDownload(MUSE);
    rendition = { status: "DONE" };
    getOrAdvance.mockResolvedValue({ status: "ready", url: BRANDED });
    await prepareMuseDownload(MUSE);
    expect(limiterCalls).toEqual(["museDownload", "museDownloadPoll", "museDownloadPoll", "museDownload"]);

    // A spent download budget doesn't cut off a copy already being prepared.
    limited = new Set(["museDownload"]);
    rendition = { status: "PENDING" };
    getOrAdvance.mockResolvedValue({ status: "pending" });
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "pending" });
    rendition = null;
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "unavailable", reason: "rate_limited" });
  });
});
