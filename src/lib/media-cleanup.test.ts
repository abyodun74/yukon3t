import { beforeEach, describe, expect, it, vi } from "vitest";

// deleteMediaIfUnreferenced (posts, comments, messages, Stories, Muses, account deletion, moderation removal) deletes a
// video's branded copy (BrandedVideoRendition row + <key>.branded.mp4) exactly when it deletes the video itself.

const BASE = "https://media.example.com";
const VIDEO = `${BASE}/video/u1/a.mp4`;
const OTHER = `${BASE}/video/u1/b.mov`;

let referenced = new Set<string>();
let referenceCheckFails = false;
let failingDeletes = new Set<string>();
const deleted: string[] = [];
const streamDeleted: string[] = [];
let renditions: { id: string; sourceUrl: string; outputUrl: string | null; streamUid: string | null }[] = [];
const renditionDeleteMany = vi.fn();

vi.mock("@/lib/storage", () => ({
  keyFromPublicUrl: (url: string) => (url.startsWith(`${BASE}/`) ? url.slice(BASE.length + 1) : null),
  deleteObject: async (key: string) => {
    if (failingDeletes.has(key)) return false;
    deleted.push(key);
    return true;
  },
}));
vi.mock("@/lib/upload-records", () => ({
  findReferencedUrls: async (urls: string[]) => {
    if (referenceCheckFails) throw new Error("db down");
    return new Set(urls.filter((u) => referenced.has(u)));
  },
}));
vi.mock("@/lib/cloudflare-stream", () => ({
  isStreamConfigured: () => true,
  deleteStreamVideo: async (uid: string) => {
    streamDeleted.push(uid);
  },
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    brandedVideoRendition: {
      findMany: async ({ where }: { where: { sourceUrl: { in: string[] } } }) =>
        renditions.filter((r) => where.sourceUrl.in.includes(r.sourceUrl)),
      deleteMany: (a: { where: { id: { in: string[] } } }) => {
        renditionDeleteMany(a);
        // The row goes before any file: a render finishing later must find no row.
        expect(deleted.filter((k) => k.endsWith(".branded.mp4"))).toEqual([]);
        renditions = renditions.filter((r) => !a.where.id.in.includes(r.id));
        return { count: 1 };
      },
    },
  },
}));

const { deleteMediaIfUnreferenced } = await import("./media-cleanup");

beforeEach(() => {
  vi.clearAllMocks();
  referenced = new Set();
  referenceCheckFails = false;
  failingDeletes = new Set();
  deleted.length = 0;
  streamDeleted.length = 0;
  renditions = [
    { id: "r1", sourceUrl: VIDEO, outputUrl: `${BASE}/video/u1/a.branded.mp4`, streamUid: null },
    { id: "r2", sourceUrl: OTHER, outputUrl: null, streamUid: "stream-uid-2" },
  ];
});

describe("deleteMediaIfUnreferenced and branded copies", () => {
  it("deletes the branded copy (row first, then the file) together with an unreferenced video", async () => {
    await deleteMediaIfUnreferenced([VIDEO]);
    expect(deleted).toEqual(["video/u1/a.mp4", "video/u1/a.branded.mp4"]);
    expect(renditionDeleteMany).toHaveBeenCalledWith({ where: { id: { in: ["r1"] } } });
    expect(renditions.map((r) => r.id)).toEqual(["r2"]);
  });

  it("also stops a branded copy still encoding (its Stream copy) and removes the key it would be written to", async () => {
    await deleteMediaIfUnreferenced([OTHER]);
    expect(deleted).toEqual(["video/u1/b.mov", "video/u1/b.branded.mp4"]);
    expect(streamDeleted).toEqual(["stream-uid-2"]);
  });

  it("keeps the branded copy of a video something still uses", async () => {
    referenced = new Set([VIDEO]);
    await deleteMediaIfUnreferenced([VIDEO, OTHER]);
    expect(deleted).not.toContain("video/u1/a.mp4");
    expect(deleted).not.toContain("video/u1/a.branded.mp4");
    expect(renditions.map((r) => r.id)).toEqual(["r1"]);
  });

  it("keeps the branded copy when the video itself couldn't be deleted, and touches nothing when the check fails", async () => {
    failingDeletes = new Set(["video/u1/a.mp4"]);
    await deleteMediaIfUnreferenced([VIDEO]);
    expect(deleted).toEqual([]);
    expect(renditionDeleteMany).not.toHaveBeenCalled();

    failingDeletes = new Set();
    referenceCheckFails = true;
    await deleteMediaIfUnreferenced([VIDEO, OTHER]);
    expect(deleted).toEqual([]);
    expect(renditionDeleteMany).not.toHaveBeenCalled();
  });

  it("does nothing more for a deleted file that never had a branded copy", async () => {
    renditions = [];
    await deleteMediaIfUnreferenced([`${BASE}/image/u1/c.jpg`]);
    expect(deleted).toEqual(["image/u1/c.jpg"]);
    expect(renditionDeleteMany).not.toHaveBeenCalled();
  });
});
