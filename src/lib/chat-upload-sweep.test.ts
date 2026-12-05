import { beforeEach, describe, expect, it, vi } from "vitest";

// The private chat bucket's abandoned-upload sweep (src/lib/chat-upload-sweep.ts, CLAUDE.md "Private chat media"
// Phase 3): chat keys recorded with bucket "chat", a reference check by key over Message.mediaKey /
// mediaThumbnailKey (and conversions in progress), the same self-test, storage check and tripwire as the public sweep,
// and a dry run that never deletes a file.

type Rec = { id: string; key: string; userId: string; kind: string; bucket: string; createdAt: Date; checkedAt: Date | null };
type Msg = { mediaKey: string | null; mediaThumbnailKey: string | null; createdAt: Date };

const db = vi.hoisted(() => ({
  records: [] as Rec[],
  messages: [] as Msg[],
  conversions: [] as { sourceUrl: string }[],
  failMessages: false,
}));

vi.mock("@/lib/prisma", () => {
  const recs = (where: { id?: string | { in: string[] } }) => {
    const id = where.id;
    return db.records.filter((r) => (typeof id === "string" ? r.id === id : id?.in.includes(r.id)));
  };
  return {
    prisma: {
      uploadRecord: {
        createMany: vi.fn(async ({ data }: { data: Rec[] }) => {
          db.records.push(...data.map((d, i) => ({ ...d, id: `r${db.records.length + i}`, createdAt: new Date(), checkedAt: null })));
          return { count: data.length };
        }),
        findMany: vi.fn(async (args: { where: { bucket: string; createdAt: { lt: Date }; checkedAt?: null }; take: number }) =>
          db.records
            .filter((r) => r.bucket === args.where.bucket)
            .filter((r) => r.createdAt < args.where.createdAt.lt)
            .filter((r) => !("checkedAt" in args.where) || r.checkedAt === null)
            .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
            .slice(0, args.take),
        ),
        deleteMany: vi.fn(async (args: { where: { id: string | { in: string[] } } }) => {
          const gone = new Set(recs(args.where).map((r) => r.id));
          db.records = db.records.filter((r) => !gone.has(r.id));
          return { count: gone.size };
        }),
        updateMany: vi.fn(async (args: { where: { id: { in: string[] } }; data: { checkedAt: Date } }) => {
          const hit = db.records.filter((r) => args.where.id.in.includes(r.id));
          hit.forEach((r) => (r.checkedAt = args.data.checkedAt));
          return { count: hit.length };
        }),
      },
      message: {
        findMany: vi.fn(async (args: { where: { OR: [{ mediaKey: { in: string[] } }, { mediaThumbnailKey: { in: string[] } }] } }) => {
          if (db.failMessages) throw new Error("db down");
          const main = args.where.OR[0].mediaKey.in;
          const thumb = args.where.OR[1].mediaThumbnailKey.in;
          return db.messages.filter((m) => (m.mediaKey && main.includes(m.mediaKey)) || (m.mediaThumbnailKey && thumb.includes(m.mediaThumbnailKey)));
        }),
        findFirst: vi.fn(async (args: { where: { mediaKey?: { startsWith: string }; mediaThumbnailKey?: { startsWith: string } } }) => {
          const sorted = [...db.messages].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
          if (args.where.mediaKey) return sorted.find((m) => m.mediaKey?.startsWith(args.where.mediaKey!.startsWith)) ?? null;
          return sorted.find((m) => m.mediaThumbnailKey?.startsWith(args.where.mediaThumbnailKey!.startsWith)) ?? null;
        }),
      },
      videoConversion: {
        findMany: vi.fn(async (args: { where: { sourceUrl: { in: string[] } } }) =>
          db.conversions.filter((c) => args.where.sourceUrl.in.includes(c.sourceUrl)),
        ),
      },
    },
  };
});

const { sweepAbandonedChatUploads, findReferencedChatKeys, redactChatKey } = await import("./chat-upload-sweep");
const { recordUploads } = await import("./upload-records");

const U = "cuser000000001";
const OLD = new Date(Date.now() - 72 * 60 * 60 * 1000);
const MIN_AGE = 48 * 60 * 60 * 1000;
const key = (n: number, prefix = "chat", ext = "jpg") => `${prefix}/${U}/${String(n).padStart(8, "0")}-aaaa-aaaa-aaaa-aaaaaaaaaaaa.${ext}`;
const USED = key(900);
const USED_THUMB = key(901, "chat-thumb");

function rec(k: string, over: Partial<Rec> = {}): Rec {
  return { id: `id-${k}`, key: k, userId: U, kind: "chat-image", bucket: "chat", createdAt: OLD, checkedAt: null, ...over };
}

let present: Set<string>;
const deleteObject = vi.fn(async () => true);
const objectStatus = vi.fn(async (k: string) => (present.has(k) ? ("exists" as const) : ("missing" as const)));

function opts(over: Partial<Parameters<typeof sweepAbandonedChatUploads>[0]> = {}) {
  return { dryRun: true, minAgeMs: MIN_AGE, limit: 200, deleteObject, objectStatus, ...over };
}

beforeEach(() => {
  vi.clearAllMocks();
  db.records = [];
  db.conversions = [];
  db.failMessages = false;
  db.messages = [{ mediaKey: USED, mediaThumbnailKey: USED_THUMB, createdAt: new Date() }];
  present = new Set([USED, USED_THUMB]);
});

describe("recording", () => {
  it("chat kinds are recorded with bucket chat, public kinds with bucket public", async () => {
    await recordUploads(
      [
        { key: key(1), kind: "chat-image" },
        { key: key(2, "chat", "webm"), kind: "chat-audio" },
        { key: `post-image/${U}/x.jpg`, kind: "post-image" },
        { key: `avatar-upload/${U}/x.jpg`, kind: "avatar-upload" },
      ],
      U,
    );
    expect(db.records.map((r) => [r.kind, r.bucket])).toEqual([
      ["chat-image", "chat"],
      ["chat-audio", "chat"],
      ["post-image", "public"],
    ]);
  });
});

describe("sweepAbandonedChatUploads (dry run)", () => {
  it("sees an abandoned chat upload, marks it checked, deletes nothing", async () => {
    const abandoned = key(1);
    present.add(abandoned);
    db.records = [rec(abandoned)];
    const r = await sweepAbandonedChatUploads(opts());
    expect(r).toMatchObject({ mode: "dry_run", examined: 1, unreferenced: 1, existing: 1, referenceCheck: "ok", marked: 1, deleted: 0 });
    expect(r.sample).toEqual([redactChatKey(abandoned)]);
    expect(r.sample[0]).not.toContain(U);
    expect(deleteObject).not.toHaveBeenCalled();
    expect(db.records[0].checkedAt).not.toBeNull();
    // The next dry run moves on.
    expect((await sweepAbandonedChatUploads(opts())).examined).toBe(0);
  });

  it("a key a message uses (or a conversion is working on) is referenced: its record is forgotten, the object stays", async () => {
    const converting = key(2, "chat", "mov");
    db.conversions = [{ sourceUrl: `r2-chat:${converting}` }];
    db.records = [rec(USED), rec(USED_THUMB, { kind: "chat-thumb" }), rec(converting, { kind: "chat-video" })];
    const r = await sweepAbandonedChatUploads(opts());
    expect(r).toMatchObject({ referenced: 3, unreferenced: 0 });
    expect(db.records).toHaveLength(0);
    expect(deleteObject).not.toHaveBeenCalled();
  });

  it("ignores public-bucket records and records younger than the grace period", async () => {
    db.records = [rec(`post-image/${U}/x.jpg`, { bucket: "public" }), rec(key(3), { createdAt: new Date() })];
    expect((await sweepAbandonedChatUploads(opts())).examined).toBe(0);
  });
});

describe("sweepAbandonedChatUploads (delete mode, only with its own switch)", () => {
  it("deletes an abandoned existing object and forgets its record", async () => {
    const abandoned = key(4);
    present.add(abandoned);
    db.records = [rec(abandoned), rec(USED)];
    const r = await sweepAbandonedChatUploads(opts({ dryRun: false }));
    expect(r).toMatchObject({ mode: "delete", deleted: 1, referenceCheck: "ok" });
    expect(deleteObject).toHaveBeenCalledWith(abandoned);
    expect(deleteObject).not.toHaveBeenCalledWith(USED);
    expect(db.records).toHaveLength(0);
  });

  it("no controls (no private message yet): self-test fails closed, nothing deleted", async () => {
    db.messages = [];
    const abandoned = key(5);
    present.add(abandoned);
    db.records = [rec(abandoned)];
    const r = await sweepAbandonedChatUploads(opts({ dryRun: false }));
    expect(r).toMatchObject({ referenceCheck: "no_controls", aborted: "reference_check_failed", deleted: 0 });
    expect(deleteObject).not.toHaveBeenCalled();
  });

  it("a reference check that errors does nothing at all", async () => {
    db.failMessages = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.records = [rec(key(6))];
    const r = await sweepAbandonedChatUploads(opts({ dryRun: false }));
    expect(r).toMatchObject({ aborted: "reference_check_failed", deleted: 0 });
    expect(db.records).toHaveLength(1);
  });

  it("the tripwire: 20+ examined, half unreferenced and existing: no file deleted", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.records = Array.from({ length: 20 }, (_, i) => rec(key(100 + i)));
    for (const r of db.records) present.add(r.key);
    const res = await sweepAbandonedChatUploads(opts({ dryRun: false }));
    expect(res.aborted).toBe("tripwire");
    expect(deleteObject).not.toHaveBeenCalled();
  });

  it("'not found' is believed only after storage showed a file that should exist", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    present = new Set(); // storage answers not-found for everything, even files in use
    db.records = [rec(key(7))];
    const r = await sweepAbandonedChatUploads(opts({ dryRun: false }));
    expect(r).toMatchObject({ missing: 0, unknown: 1, aborted: "storage_unverified", cleared: 0 });
    expect(db.records).toHaveLength(1);
  });
});

describe("findReferencedChatKeys", () => {
  it("matches both key columns and conversion references exactly", async () => {
    db.conversions = [{ sourceUrl: `r2-chat:${key(8, "chat", "mov")}` }];
    const found = await findReferencedChatKeys([USED, USED_THUMB, key(8, "chat", "mov"), key(9)]);
    expect([...found].sort()).toEqual([USED, USED_THUMB, key(8, "chat", "mov")].sort());
  });
});
