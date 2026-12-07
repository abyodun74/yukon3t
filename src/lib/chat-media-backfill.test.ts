import { describe, expect, it } from "vitest";
import {
  alreadyCopied,
  applyEnabled,
  classifyChat,
  isBackfillCandidate,
  legacyChatKey,
  planRow,
  rowUpdate,
  scanPages,
  verifyCopy,
  type BackfillRow,
} from "@/lib/chat-media-backfill";

const BASE = "https://pub.example.dev";
const keyFromUrl = (u: string) => (u.startsWith(BASE + "/") ? u.slice(BASE.length + 1) : null);
const row = (o: Partial<BackfillRow> = {}): BackfillRow => ({
  id: "m1",
  viewOnce: false,
  mediaType: "IMAGE",
  mediaStorage: null,
  mediaUrl: `${BASE}/message-image/u1/a.jpg`,
  mediaThumbnailUrl: null,
  ...o,
});

describe("isBackfillCandidate", () => {
  it("takes NULL and PUBLIC_LEGACY photos, videos and voice notes", () => {
    for (const mediaType of ["IMAGE", "VIDEO", "AUDIO"]) for (const mediaStorage of [null, "PUBLIC_LEGACY"]) {
      expect(isBackfillCandidate(row({ mediaType, mediaStorage }))).toBe(true);
    }
  });
  it("skips PRIVATE (idempotence), PUBLIC_REF, EXTERNAL, GIF, view-once, NONE and rows without a URL", () => {
    for (const mediaStorage of ["PRIVATE", "PUBLIC_REF", "EXTERNAL"]) expect(isBackfillCandidate(row({ mediaStorage }))).toBe(false);
    expect(isBackfillCandidate(row({ mediaType: "GIF" }))).toBe(false);
    expect(isBackfillCandidate(row({ mediaType: "NONE" }))).toBe(false);
    expect(isBackfillCandidate(row({ viewOnce: true }))).toBe(false);
    expect(isBackfillCandidate(row({ mediaUrl: null }))).toBe(false);
    expect(isBackfillCandidate(row({ mediaUrl: "" }))).toBe(false);
  });
});

describe("classifyChat", () => {
  it("separates collab, group, secret and 1:1", () => {
    const d = new Date();
    expect(classifyChat({ isGroup: true, hasCollabPost: true, memberE2ee: [] })).toBe("collab");
    expect(classifyChat({ isGroup: true, hasCollabPost: false, memberE2ee: [d, d] })).toBe("group");
    expect(classifyChat({ isGroup: false, hasCollabPost: false, memberE2ee: [d, d] })).toBe("secret");
    expect(classifyChat({ isGroup: false, hasCollabPost: false, memberE2ee: [d, null] })).toBe("direct");
    expect(classifyChat({ isGroup: false, hasCollabPost: false, memberE2ee: [d] })).toBe("direct");
  });
});

describe("planRow", () => {
  it("derives the public key and a deterministic legacy destination", () => {
    const p = planRow(row(), keyFromUrl);
    expect(p).toEqual({
      ok: true,
      main: { url: `${BASE}/message-image/u1/a.jpg`, sourceKey: "message-image/u1/a.jpg", destKey: "legacy/message-image/u1/a.jpg" },
      thumb: null,
    });
    expect(legacyChatKey("x/y.mp4")).toBe("legacy/x/y.mp4");
  });
  it("plans a video's frame too, and skips the whole row when the frame can't be planned", () => {
    const v = row({ mediaType: "VIDEO", mediaUrl: `${BASE}/message-video/u/v.mp4`, mediaThumbnailUrl: `${BASE}/video-thumb/u/t.jpg` });
    expect(planRow(v, keyFromUrl)).toMatchObject({ ok: true, thumb: { destKey: "legacy/video-thumb/u/t.jpg" } });
    expect(planRow({ ...v, mediaThumbnailUrl: "https://other.example/t.jpg" }, keyFromUrl)).toEqual({ ok: false, reason: "thumb_foreign_url" });
    expect(planRow({ ...v, mediaThumbnailUrl: "not a url" }, keyFromUrl)).toEqual({ ok: false, reason: "thumb_unparseable" });
  });
  it("reports unparseable, foreign and underivable URLs", () => {
    expect(planRow(row({ mediaUrl: "nonsense" }), keyFromUrl)).toEqual({ ok: false, reason: "url_unparseable" });
    expect(planRow(row({ mediaUrl: "https://other.example/a.jpg" }), keyFromUrl)).toEqual({ ok: false, reason: "foreign_url" });
    expect(planRow(row({ mediaUrl: `${BASE}/a/../b.jpg` }), keyFromUrl)).toEqual({ ok: false, reason: "key_underivable" });
    expect(planRow(row({ mediaUrl: `${BASE}/` }), keyFromUrl)).toEqual({ ok: false, reason: "key_underivable" });
    expect(planRow(row({ mediaStorage: "PRIVATE" }), keyFromUrl)).toEqual({ ok: false, reason: "not_candidate" });
  });
});

describe("verifyCopy / alreadyCopied", () => {
  const src = { size: 100, contentType: "image/jpeg" };
  it("accepts only an existing same-size copy with a type", () => {
    expect(verifyCopy(src, { size: 100, contentType: "image/jpeg" })).toEqual({ ok: true });
    expect(verifyCopy(src, { size: 99, contentType: "image/jpeg" })).toMatchObject({ ok: false, reason: "size_mismatch" });
    expect(verifyCopy(src, null)).toMatchObject({ reason: "copy_missing" });
    expect(verifyCopy(null, src)).toMatchObject({ reason: "source_missing" });
    expect(verifyCopy({ size: 0, contentType: "x" }, { size: 0, contentType: "x" })).toMatchObject({ reason: "source_empty" });
    expect(verifyCopy(src, { size: 100, contentType: "" })).toMatchObject({ reason: "copy_no_content_type" });
  });
  it("treats an existing same-size destination as already copied (resume), a different size as not", () => {
    expect(alreadyCopied(src, { size: 100, contentType: "image/jpeg" })).toBe(true);
    expect(alreadyCopied(src, { size: 50, contentType: "image/jpeg" })).toBe(false);
    expect(alreadyCopied(src, null)).toBe(false);
  });
});

describe("rowUpdate", () => {
  it("is guarded on the row still being unconverted with the same URLs, and never clears them", () => {
    const plan = planRow(row({ mediaType: "VIDEO", mediaUrl: `${BASE}/v.mp4`, mediaThumbnailUrl: `${BASE}/t.jpg` }), keyFromUrl);
    if (!plan.ok) throw new Error("plan");
    const u = rowUpdate("m1", plan, "video/mp4");
    expect(u.where).toMatchObject({ id: "m1", viewOnce: false, mediaUrl: `${BASE}/v.mp4`, mediaThumbnailUrl: `${BASE}/t.jpg` });
    expect(u.where.OR).toEqual([{ mediaStorage: null }, { mediaStorage: "PUBLIC_LEGACY" }]);
    expect(u.data).toEqual({ mediaStorage: "PRIVATE", mediaKey: "legacy/v.mp4", mediaThumbnailKey: "legacy/t.jpg", mediaContentType: "video/mp4" });
    expect(Object.keys(u.data)).not.toContain("mediaUrl");
  });
});

describe("applyEnabled", () => {
  it("needs both the flag and CHAT_MEDIA_BACKFILL_APPLY=1", () => {
    expect(applyEnabled([], {})).toBe(false);
    expect(applyEnabled(["--apply"], {})).toBe(false);
    expect(applyEnabled(["--apply"], { CHAT_MEDIA_BACKFILL_APPLY: "true" })).toBe(false);
    expect(applyEnabled([], { CHAT_MEDIA_BACKFILL_APPLY: "1" })).toBe(false);
    expect(applyEnabled(["--apply"], { CHAT_MEDIA_BACKFILL_APPLY: "1" })).toBe(true);
  });
});

describe("scanPages", () => {
  const make = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `m${String(i).padStart(4, "0")}` }));
  const reader = (all: { id: string }[]) => async (cursor: string | undefined, take: number) =>
    all.filter((r) => cursor === undefined || r.id > cursor).slice(0, take);

  it("visits every row, not just the first page", async () => {
    for (const n of [0, 1, 49, 50, 51, 100, 120]) {
      const seen: string[] = [];
      const res = await scanPages(reader(make(n)), 50, async (rows) => void seen.push(...rows.map((r) => r.id)));
      expect(seen).toEqual(make(n).map((r) => r.id));
      expect(res.rows).toBe(n);
    }
  });
  it("reads one more page after a full one, and stops early when asked", async () => {
    const res = await scanPages(reader(make(100)), 50, async () => {});
    expect(res.pages).toBe(2);
    const early = await scanPages(reader(make(120)), 50, async () => false);
    expect(early.pages).toBe(1);
  });
  it("resumes after a start cursor", async () => {
    const res = await scanPages(reader(make(120)), 50, async () => {}, "m0099");
    expect(res.rows).toBe(20);
  });
});
