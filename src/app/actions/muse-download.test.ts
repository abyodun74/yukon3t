import { beforeEach, describe, expect, it, vi } from "vitest";

// prepareMuseDownload: the branded copy of a Muse's video, for a verified member who can see the Muse and may take its
// file (uploaded VIDEO, no replacement audio, creator allows downloads unless it's their own). Never the original.

const ME = "cme00000000001";
const AUTHOR = "cauthor0000001";
const MUSE = "cmuse000000001";
const BASE = "https://media.example.com";
// Uploaded by UPLOADER: the owner is the key's second segment, as storage.ts issues it.
const UPLOADER = "cuploader00001";
const VIDEO = `${BASE}/video/${UPLOADER}/a.mp4`;
const BRANDED = `${BASE}/video/${UPLOADER}/a.branded.mp4`;
const T = (day: number) => new Date(Date.UTC(2026, 10, day, 10));

type MuseRow = {
  authorId: string;
  mediaType: string;
  videoUrl: string | null;
  audioUrl: string | null;
  moderationStatus: string;
  author: { allowMuseDownloads: boolean };
};
let muse: MuseRow | null;
// The Muse asked about is created on day 10; other Muses / sound-track Stories holding the same file.
type SourceMuse = { createdAt: Date; authorId: string; audioUrl: string | null; author: { allowMuseDownloads: boolean } };
let otherMuses: SourceMuse[] = [];
let audioStories: { createdAt: Date; authorId: string }[] = [];
let sourcesFail = false;
const museFindMany = vi.fn();
let blocked = false;
let configured = true;
let rendition: { status: string } | null = null;
const limiterCalls: string[] = [];
let limited = new Set<string>();
const getOrAdvance = vi.fn();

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
vi.mock("@/lib/storage", () => ({
  keyFromPublicUrl: (url: string) => (url.startsWith(`${BASE}/`) ? url.slice(BASE.length + 1) : null),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    muse: {
      findUnique: async () => (muse ? { ...muse, createdAt: T(10) } : null),
      findMany: async (a: unknown) => {
        museFindMany(a);
        if (sourcesFail) throw new Error("db down");
        const self = muse?.videoUrl
          ? [{ videoUrl: muse.videoUrl, createdAt: T(10), authorId: muse.authorId, audioUrl: muse.audioUrl, author: muse.author }]
          : [];
        return [...self, ...otherMuses.map((m) => ({ ...m, videoUrl: VIDEO }))];
      },
    },
    story: { findMany: async () => audioStories.map((s) => ({ ...s, mediaUrl: VIDEO })) },
    brandedVideoRendition: { findUnique: async () => rendition },
  },
}));

let viewerId = ME;
vi.mock("@/lib/auth-guards", () => ({ requireVerifiedUser: async () => ({ id: viewerId }) }));
const { prepareMuseDownload: prepareAsMe } = await import("./muse-download");
const prepareMuseDownload = async (id: string) => {
  viewerId = ME;
  return prepareAsMe(id);
};
/** The same action, asked by someone else. */
async function importAs(id: string) {
  return {
    prepareMuseDownload: async (museId: string) => {
      viewerId = id;
      try {
        return await prepareAsMe(museId);
      } finally {
        viewerId = ME;
      }
    },
  };
}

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
  otherMuses = [];
  audioStories = [];
  sourcesFail = false;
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

  it("B1: a Muse made from a Home reshare of an audio Muse can't be downloaded (the file has the original sound)", async () => {
    // Day 1: AUTHOR's Muse with replacement audio. Day 5: someone reshares it to Home (the post keeps only the video).
    // Day 10: "Share to Muse" on that post makes this Muse, with no audioUrl of its own.
    otherMuses = [{ createdAt: T(1), authorId: AUTHOR, audioUrl: `${BASE}/audio/${AUTHOR}/s.m4a`, author: { allowMuseDownloads: true } }];
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "unavailable", reason: "audio" });
    // Not for its creator, and not for the video's uploader either.
    muse = { ...muse!, authorId: ME };
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "unavailable", reason: "audio" });
    expect(getOrAdvance).not.toHaveBeenCalled();
    // One read of the file's sources, by file.
    expect(museFindMany.mock.calls[0][0]).toMatchObject({ where: { videoUrl: { in: [VIDEO] } } });
  });

  it("B1 (Story route): the sound-track Story an audio Muse became binds later copies even once the Muse is gone", async () => {
    audioStories = [{ createdAt: T(3), authorId: AUTHOR }];
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "unavailable", reason: "audio" });
  });

  it("a creator's \"off\" follows the file to later copies, but never binds anything older", async () => {
    otherMuses = [{ createdAt: T(1), authorId: AUTHOR, audioUrl: null, author: { allowMuseDownloads: false } }];
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "unavailable", reason: "not_allowed" });
    // A Muse made later from this one (day 20) with downloads off doesn't change this one.
    otherMuses = [{ createdAt: T(20), authorId: AUTHOR, audioUrl: null, author: { allowMuseDownloads: false } }];
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "pending" });
  });

  it("someone else's \"off\" never stops the video's own uploader, who can't use that to get past audio", async () => {
    otherMuses = [{ createdAt: T(1), authorId: AUTHOR, audioUrl: null, author: { allowMuseDownloads: false } }];
    muse = { ...muse!, authorId: "cother00000001", author: { allowMuseDownloads: false } };
    // The uploader: their own video, whoever turned downloads off on copies of it.
    const { prepareMuseDownload: asUploader } = await importAs(UPLOADER);
    expect(await asUploader(MUSE)).toEqual({ status: "pending" });
    // Anyone else: refused.
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "unavailable", reason: "not_allowed" });
    // Replacement audio binds the uploader too.
    otherMuses = [{ createdAt: T(1), authorId: AUTHOR, audioUrl: `${BASE}/audio/${AUTHOR}/s.m4a`, author: { allowMuseDownloads: true } }];
    expect(await asUploader(MUSE)).toEqual({ status: "unavailable", reason: "audio" });
  });

  it("fails closed when the file's sources can't be read", async () => {
    sourcesFail = true;
    expect(await prepareMuseDownload(MUSE)).toEqual({ status: "unavailable", reason: "failed" });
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
