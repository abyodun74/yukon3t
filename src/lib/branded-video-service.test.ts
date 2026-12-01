import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BrandingDeps } from "@/lib/branded-video";

// getOrAdvanceBrandedVideo: a branded copy never outlives its source. A render that finishes after the source (and so
// its rendition row) was deleted removes its own output, and the cron never re-creates a deleted row.

const BASE = "https://media.example.com";
const SOURCE = `${BASE}/video/u1/a.mp4`;
const OUTPUT = `${BASE}/video/u1/a.branded.mp4`;

type Row = { id: string; sourceUrl: string; status: string; streamUid: string | null; attempts: number; outputUrl: string | null };
let row: Row | null;
let referenced = true;
const deleted: string[] = [];
const streamDeleted: string[] = [];
const created = vi.fn();
let deps: Partial<BrandingDeps>;

vi.mock("@/lib/cloudflare-stream", () => ({
  isStreamConfigured: () => true,
  deleteStreamVideo: async (uid: string) => {
    streamDeleted.push(uid);
  },
}));
vi.mock("@/lib/storage", () => ({
  keyFromPublicUrl: (url: string) => (url.startsWith(`${BASE}/`) ? url.slice(BASE.length + 1) : null),
  deleteObject: async (key: string) => {
    deleted.push(key);
    return true;
  },
}));
vi.mock("@/lib/branded-video-cleanup", () => ({ isSourceStillReferenced: async () => referenced }));
vi.mock("@/lib/branded-video-db", () => ({
  productionBrandingDeps: (_signal: AbortSignal, watermarkUid: string) => ({
    createStreamCopy: async () => "new-stream",
    getStreamStatus: async () => ({ ready: true, failed: false }),
    requestMp4Download: async () => ({ status: "ready", url: "https://cf.example/dl.mp4" }),
    getMp4Download: async () => ({ status: "ready", url: "https://cf.example/dl.mp4" }),
    deleteStreamVideo: async () => {},
    keyFromPublicUrl: (url: string) => url.slice(BASE.length + 1),
    copyToR2: async (_url: string, key: string) => `${BASE}/${key}`,
    watermarkUid,
    ...deps,
  }),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    brandedVideoRendition: {
      findUnique: async () => row,
      create: async ({ data }: { data: { sourceUrl: string } }) => {
        created(data);
        row = { id: "r1", sourceUrl: data.sourceUrl, status: "PENDING", streamUid: null, attempts: 0, outputUrl: null };
        return row;
      },
      updateMany: async ({ data }: { data: Partial<Row> }) => {
        if (!row) return { count: 0 };
        row = { ...row, ...data };
        return { count: 1 };
      },
      deleteMany: async () => {
        const count = row ? 1 : 0;
        row = null;
        return { count };
      },
    },
  },
}));

process.env.CLOUDFLARE_STREAM_WATERMARK_UID = "wm";
const { getOrAdvanceBrandedVideo } = await import("./branded-video-service");
const signal = new AbortController().signal;

beforeEach(() => {
  vi.clearAllMocks();
  row = { id: "r1", sourceUrl: SOURCE, status: "PENDING", streamUid: "stream-1", attempts: 0, outputUrl: null };
  referenced = true;
  deleted.length = 0;
  streamDeleted.length = 0;
  deps = {};
});

describe("getOrAdvanceBrandedVideo", () => {
  it("finishes a render whose source is still in use", async () => {
    expect(await getOrAdvanceBrandedVideo(SOURCE, signal, { create: true })).toEqual({ status: "ready", url: OUTPUT });
    expect(row?.status).toBe("DONE");
    expect(deleted).toEqual([]);
  });

  it("deletes its own output when the row was deleted with the source while it rendered", async () => {
    deps = {
      copyToR2: async (_url, key) => {
        row = null; // deleteBrandedCopies ran meanwhile
        return `${BASE}/${key}`;
      },
    };
    expect(await getOrAdvanceBrandedVideo(SOURCE, signal, { create: true })).toEqual({ status: "failed" });
    expect(deleted).toEqual(["video/u1/a.branded.mp4"]);
    expect(row).toBeNull();
  });

  it("deletes its output and row when nothing uses the source any more", async () => {
    referenced = false;
    expect(await getOrAdvanceBrandedVideo(SOURCE, signal, { create: true })).toEqual({ status: "failed" });
    expect(deleted).toEqual(["video/u1/a.branded.mp4"]);
    expect(row).toBeNull();
  });

  it("drops the Stream copy it just started when the row was deleted meanwhile", async () => {
    row = { id: "r1", sourceUrl: SOURCE, status: "PENDING", streamUid: null, attempts: 0, outputUrl: null };
    deps = {
      createStreamCopy: async () => {
        row = null;
        return "started-stream";
      },
    };
    expect(await getOrAdvanceBrandedVideo(SOURCE, signal, { create: true })).toEqual({ status: "failed" });
    expect(streamDeleted).toEqual(["started-stream"]);
  });

  it("never re-creates a deleted row for the cron (create: false), only for a checked request", async () => {
    row = null;
    expect(await getOrAdvanceBrandedVideo(SOURCE, signal, { create: false })).toEqual({ status: "failed" });
    expect(created).not.toHaveBeenCalled();
    await getOrAdvanceBrandedVideo(SOURCE, signal, { create: true });
    expect(created).toHaveBeenCalledWith({ sourceUrl: SOURCE });
  });
});
