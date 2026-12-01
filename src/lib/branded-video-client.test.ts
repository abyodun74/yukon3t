import { describe, expect, it, vi } from "vitest";

// The post share sheet's branded-video wait: it may fall back to the ORIGINAL file only when the server's latest answer
// allowed it (never for a Muse copy), and never without an answer at all (the call threw).

vi.mock("@/app/actions/branded-video", () => ({ getBrandedVideoStatus: vi.fn() }));

const { resolveBrandedVideoUrl } = await import("./branded-video-client");

const POST = "cpost000000001";
const SOURCE = "https://media.example.com/video/u1/a.mp4";
const FAST = { waitMs: 50, intervalMs: 5 };

describe("resolveBrandedVideoUrl", () => {
  it("shares the branded copy when it is ready", async () => {
    const ask = async () => ({ status: "ready" as const, url: "https://b/x.branded.mp4", fallback: false });
    expect(await resolveBrandedVideoUrl(POST, SOURCE, ask, FAST)).toEqual({ kind: "file", url: "https://b/x.branded.mp4" });
  });

  it("a call that throws before any answer shares the link, never the original", async () => {
    const ask = async () => {
      throw new Error("network");
    };
    expect(await resolveBrandedVideoUrl(POST, SOURCE, ask, FAST)).toEqual({ kind: "link", reason: "not_ready" });
  });

  it("a Muse copy never falls back: not ready in time, failed, or a later call that throws", async () => {
    const pending = async () => ({ status: "pending" as const, fallback: false });
    expect(await resolveBrandedVideoUrl(POST, SOURCE, pending, FAST)).toEqual({ kind: "link", reason: "not_ready" });
    const failed = async () => ({ status: "failed" as const, fallback: false });
    expect(await resolveBrandedVideoUrl(POST, SOURCE, failed, FAST)).toEqual({ kind: "link", reason: "not_ready" });
    let calls = 0;
    const thenThrows = async () => {
      calls += 1;
      if (calls > 1) throw new Error("stale build");
      return { status: "pending" as const, fallback: false };
    };
    expect(await resolveBrandedVideoUrl(POST, SOURCE, thenThrows, FAST)).toEqual({ kind: "link", reason: "not_ready" });
  });

  it("a video that may only go as a link says so", async () => {
    const ask = async () => ({ status: "link_only" as const, fallback: false });
    expect(await resolveBrandedVideoUrl(POST, SOURCE, ask, FAST)).toEqual({ kind: "link", reason: "rule" });
  });

  it("keeps today's fallback to the original for a video that isn't a Muse copy", async () => {
    const failed = async () => ({ status: "failed" as const, fallback: true });
    expect(await resolveBrandedVideoUrl(POST, SOURCE, failed, FAST)).toEqual({ kind: "file", url: SOURCE });
    const pending = async () => ({ status: "pending" as const, fallback: true });
    expect(await resolveBrandedVideoUrl(POST, SOURCE, pending, FAST)).toEqual({ kind: "file", url: SOURCE });
    let calls = 0;
    const thenThrows = async () => {
      calls += 1;
      if (calls > 1) throw new Error("network");
      return { status: "pending" as const, fallback: true };
    };
    expect(await resolveBrandedVideoUrl(POST, SOURCE, thenThrows, FAST)).toEqual({ kind: "file", url: SOURCE });
  });
});
