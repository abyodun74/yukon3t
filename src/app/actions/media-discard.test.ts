import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// discardUploads' backstop: a composer upload that a live row uses is never deleted, even when the client asks (an
// attempt the client gave up on can still complete on the server). Only owner-checked columns count
// (findReferencedUrls); a failing reference check keeps every file.

const s3 = vi.hoisted(() => ({ send: vi.fn() }));
const db = vi.hoisted(() => ({ referenced: new Set<string>(), fail: false, postQueries: 0 }));

vi.mock("@aws-sdk/client-s3", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@aws-sdk/client-s3")>();
  return { ...actual, S3Client: class { send = s3.send; } };
});

vi.mock("@/lib/prisma", () => {
  // Rows whose URL columns hold db.referenced URLs; every model findReferencedUrls reads answers the same way.
  const model = (fields: string[]) => ({
    findMany: vi.fn(async (args: { where: unknown }) => {
      if (db.fail) throw new Error("db down");
      if (fields.includes("mediaUrls")) db.postQueries++;
      const asked = JSON.stringify(args.where);
      return [...db.referenced]
        .filter((u) => asked.includes(u))
        .map((u) => Object.fromEntries(fields.map((f) => [f, f === "mediaUrls" ? [u] : u])));
    }),
  });
  return {
    prisma: {
      uploadRecord: { deleteMany: vi.fn(async () => ({ count: 0 })) },
      post: model(["videoUrl", "videoThumbnailUrl", "mediaUrls"]),
      comment: model([]),
      message: model([]),
      story: model(["mediaUrl"]),
      muse: model([]),
      adCampaign: model([]),
      announcement: model([]),
      ambientMoment: model([]),
      circle: model([]),
      videoConversion: model([]),
    },
  };
});

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth-guards", () => ({ requireVerifiedUser: async () => ({ id: "u1" }) }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: vi.fn(async () => true) }));
vi.mock("@/lib/moderation", () => ({ moderateImage: vi.fn() }));
vi.mock("@/lib/trust", () => ({ recomputeTrustScore: vi.fn() }));
vi.mock("@/lib/fetch-remote-image", () => ({ fetchRemoteImage: vi.fn() }));
vi.mock("@/lib/avatar-storage", () => ({ deleteStoredAvatar: vi.fn(async () => {}) }));

import { discardUploads } from "@/app/actions/media";

const BASE = "https://media.example.com";
const ENV = { R2_ACCOUNT_ID: "a", R2_ACCESS_KEY_ID: "i", R2_SECRET_ACCESS_KEY: "s", R2_BUCKET_NAME: "b", R2_PUBLIC_URL: BASE };
const saved: Record<string, string | undefined> = {};
beforeAll(() => {
  for (const [k, v] of Object.entries(ENV)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
});
afterAll(() => {
  for (const k of Object.keys(ENV)) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const deletedKeys = () =>
  s3.send.mock.calls
    .map(([cmd]) => cmd as { constructor: { name: string }; input: { Key: string } })
    .filter((cmd) => cmd.constructor.name === "DeleteObjectCommand")
    .map((cmd) => cmd.input.Key)
    .sort();

beforeEach(() => {
  s3.send.mockReset();
  s3.send.mockResolvedValue({});
  db.referenced = new Set();
  db.fail = false;
  db.postQueries = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("discardUploads keeps what a live row uses", () => {
  it("deletes the caller's unreferenced uploads as before", async () => {
    await discardUploads(["post-video/u1/a.mp4", "video-thumb/u1/a.jpg"]);
    expect(deletedKeys()).toEqual(["post-video/u1/a.mp4", "video-thumb/u1/a.jpg"]);
  });

  it("keeps a file a post (e.g. one a timed-out attempt created after all) uses", async () => {
    db.referenced.add(`${BASE}/post-video/u1/a.mp4`);
    await discardUploads(["post-video/u1/a.mp4", "post-image/u1/b.jpg"]);
    expect(deletedKeys()).toEqual(["post-image/u1/b.jpg"]);
  });

  it("keeps a file shared on into a Story (shared media stays correct)", async () => {
    db.referenced.add(`${BASE}/post-image/u1/a.jpg`);
    await discardUploads(["post-image/u1/a.jpg"]);
    expect(deletedKeys()).toEqual([]);
  });

  it("a failing reference check keeps every file", async () => {
    db.fail = true;
    await expect(discardUploads(["post-video/u1/a.mp4"])).resolves.toEqual({ error: null });
    expect(deletedKeys()).toEqual([]);
  });

  it("someone else's key is neither deleted nor even looked up", async () => {
    await discardUploads(["post-video/u2/theirs.mp4", "avatar/u1/x.jpg"]);
    expect(deletedKeys()).toEqual([]);
    expect(db.postQueries).toBe(0);
  });
});
