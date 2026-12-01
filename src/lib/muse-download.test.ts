import { describe, expect, it } from "vitest";
import {
  MUSE_DOWNLOAD_MAX_WAIT_MS,
  MUSE_DOWNLOAD_POLL_MS,
  museDownloadFileName,
  museDownloadNextStep,
  museFileRefusal,
  type MuseFileFacts,
} from "./muse-download";

const base: MuseFileFacts = {
  mediaType: "VIDEO",
  videoUrl: "https://media.example.com/video/a.mp4",
  audioUrl: null,
  moderationStatus: "PUBLISHED",
};

describe("museFileRefusal", () => {
  it("allows a published uploaded video when its file inherits no refusal", () => {
    expect(museFileRefusal(base, null)).toBeNull();
  });

  it("never an embed, an unpublished Muse or one whose sound was replaced", () => {
    expect(museFileRefusal({ ...base, mediaType: "EMBED", videoUrl: null }, null)).toBe("embed");
    expect(museFileRefusal({ ...base, moderationStatus: "FLAGGED" }, null)).toBe("not_found");
    expect(museFileRefusal({ ...base, audioUrl: "https://media.example.com/audio/s.m4a" }, null)).toBe("audio");
  });

  it("passes on what its file inherits (video-file-rules.ts)", () => {
    expect(museFileRefusal(base, "audio")).toBe("audio");
    expect(museFileRefusal(base, "not_allowed")).toBe("not_allowed");
  });
});

describe("museDownloadNextStep", () => {
  it("keeps asking while pending, for up to about a minute, then gives up", () => {
    expect(museDownloadNextStep({ status: "pending" }, 0)).toBe("wait");
    expect(museDownloadNextStep({ status: "pending" }, MUSE_DOWNLOAD_MAX_WAIT_MS - MUSE_DOWNLOAD_POLL_MS)).toBe("wait");
    expect(museDownloadNextStep({ status: "pending" }, MUSE_DOWNLOAD_MAX_WAIT_MS - MUSE_DOWNLOAD_POLL_MS + 1)).toBe(
      "timeout",
    );
    expect(MUSE_DOWNLOAD_MAX_WAIT_MS).toBe(60_000);
  });

  it("stops at once on an answer", () => {
    expect(museDownloadNextStep({ status: "ready", url: "https://x" }, 5_000)).toBe("ready");
    expect(museDownloadNextStep({ status: "unavailable", reason: "rate_limited" }, 0)).toBe("stop");
  });
});

describe("museDownloadFileName", () => {
  it("names the file after the Muse only (no username), as an .mp4", () => {
    expect(museDownloadFileName("cmuse000000001")).toBe("yukon3t-muse-cmuse000000001.mp4");
    expect(museDownloadFileName("../../x")).toBe("yukon3t-muse-x.mp4");
  });
});
