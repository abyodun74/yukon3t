import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Slow delivery of chat videos longer than about a minute (owner report 2026-12-06, Android to Android): a big video goes
// up as 16 MB parts, 4 at a time, and each part's PUT had a timeout budgeted as if it had the whole worst-case uplink
// floor (300 KB/s) to itself, ~56s. With 4 parts sharing the uplink, anything under ~9.6 Mbps aborted every part in
// flight just before it finished and re-sent it from zero, up to 6 times. Short videos (one PUT) were unaffected.

const startMultipartUpload = vi.hoisted(() => vi.fn());
const completeMultipartUpload = vi.hoisted(() => vi.fn(async () => ({ error: null })));

vi.mock("@/app/actions/media", () => ({
  startMultipartUpload: (fd: FormData) => startMultipartUpload(fd),
  completeMultipartUpload: () => completeMultipartUpload(),
  abortMultipartUpload: vi.fn(async () => ({ error: null })),
  discardUploads: vi.fn(async () => ({ error: null })),
  requestPrivateAvatarUpload: vi.fn(),
}));
// The multipart calls go through their routes now (upload-routes-client.ts); the same mocks stand in for them.
vi.mock("@/lib/upload-routes-client", () => ({
  startMultipartViaRoute: (fd: FormData) => startMultipartUpload(fd),
  completeMultipartViaRoute: () => completeMultipartUpload(),
  abortMultipartViaRoute: vi.fn(async () => ({ error: null })),
  startNativeVideoViaRoute: vi.fn(),
}));
vi.mock("@/app/actions/view-once", () => ({ requestViewOnceUpload: vi.fn() }));

import { multipartPartTimeoutMs, thumbKindFor, uploadFileDirect } from "@/lib/upload-client";

const MB16 = 16 * 1024 * 1024;
const FLOOR_BYTES_PER_SECOND = 300_000; // WORST_CASE_BYTES_PER_SECOND in upload-client.ts
const oldPerPartTimeout = (MB16 / FLOOR_BYTES_PER_SECOND) * 1000;

describe("multipartPartTimeoutMs", () => {
  it("budgets every part in flight, not one part as if it had the uplink to itself", () => {
    expect(multipartPartTimeoutMs(MB16, 1)).toBeCloseTo(oldPerPartTimeout, 0);
    expect(multipartPartTimeoutMs(MB16, 2)).toBeCloseTo(2 * oldPerPartTimeout, 0);
    expect(multipartPartTimeoutMs(MB16, 3)).toBeCloseTo(3 * oldPerPartTimeout, 0);
    // A one-minute Android camera video (~100-130 MB = 7-9 parts): at most 4 parts are ever in flight.
    expect(multipartPartTimeoutMs(MB16, 8)).toBeCloseTo(4 * oldPerPartTimeout, 0);
    expect(multipartPartTimeoutMs(MB16, 128)).toBeCloseTo(4 * oldPerPartTimeout, 0);
  });

  it("a 5 Mbps uplink (625 KB/s) shared by 4 parts now finishes each part inside its budget; before, none could", () => {
    const uplink = 625_000;
    const secondsPerPartWith4InFlight = (MB16 * 4) / uplink; // ~107s
    expect(secondsPerPartWith4InFlight * 1000).toBeGreaterThan(oldPerPartTimeout); // the old abort-and-resend loop
    expect(secondsPerPartWith4InFlight * 1000).toBeLessThan(multipartPartTimeoutMs(MB16, 8));
  });

  it("keeps the 15s floor for tiny parts", () => {
    expect(multipartPartTimeoutMs(1000, 1)).toBe(15_000);
    expect(multipartPartTimeoutMs(1000, 0)).toBe(15_000);
  });
});

describe("a multipart upload uses that budget for each part's PUT", () => {
  const timeouts: number[] = [];
  beforeEach(() => {
    timeouts.length = 0;
    const realSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => {
      if (typeof ms === "number" && ms >= 15_000) timeouts.push(ms);
      return realSetTimeout(fn, ms && ms > 1000 ? 1e9 : ms);
    }) as typeof setTimeout);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })));
    startMultipartUpload.mockImplementation(async () => ({
      error: null,
      key: "chat/u1/123e4567-e89b-12d3-a456-426614174000.mp4",
      uploadId: "up1",
      partSize: MB16,
      partUrls: ["https://r2.example/p1", "https://r2.example/p2", "https://r2.example/p3"],
    }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("a 33 MB chat video: three parts in flight, each PUT given three parts' worth of time", async () => {
    const file = new File([new Uint8Array(33 * 1024 * 1024)], "clip.mp4", { type: "video/mp4" });
    const result = await uploadFileDirect(file, "chat-video");
    expect(result.ok).toBe(true);
    const fetchMock = vi.mocked(fetch);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith("https://r2.example/p"))).toHaveLength(3);
    const partBudget = multipartPartTimeoutMs(MB16, 3);
    expect(timeouts.filter((t) => t === partBudget)).toHaveLength(3);
    expect(timeouts).not.toContain(oldPerPartTimeout);
    expect(completeMultipartUpload).toHaveBeenCalledTimes(1);
  });
});

describe("a video's still frame goes where the video goes", () => {
  it("chat-video -> chat-thumb (private chat bucket); every other video -> video-thumb", () => {
    expect(thumbKindFor("chat-video")).toBe("chat-thumb");
    for (const k of ["message-video", "post-video", "story-video", "muse-video", "ad-video"] as const) {
      expect(thumbKindFor(k)).toBe("video-thumb");
    }
  });

  it("the eager upload's frame uses thumbKindFor (never a hard-coded public kind)", () => {
    const src = readFileSync("src/lib/upload-client.ts", "utf8");
    expect(src).toContain("uploadNow(frame, thumbKindFor(kind),");
    expect(src).not.toMatch(/uploadNow\(frame, "video-thumb"/);
  });
});
