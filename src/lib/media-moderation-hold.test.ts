import { describe, expect, it } from "vitest";
import type { MediaModerationCheck } from "@/lib/moderation";
import {
  decideMediaModeration,
  mediaRejectAuditReason,
  mediaTypeFromMediaAuditReason,
  museIdFromMediaAuditReason,
  postIdFromMediaAuditReason,
  reasonsFromMediaAuditReason,
  videoScanHoldKey,
  videoScanHoldTargetFromAuditReason,
  VIDEO_SCAN_HOLD_PERFORMED_BY_ALL,
  videoScanHoldHeadline,
  videoScanHoldTypeFromAuditReason,
} from "@/lib/media-moderation-hold";

const ok = (source: string): MediaModerationCheck => ({ source, result: { allowed: true, flaggedCategories: [] } });
const flagged = (source: string, ...categories: string[]): MediaModerationCheck => ({
  source,
  result: { allowed: false, flaggedCategories: categories },
});
const apiError = (source: string, kind: "rejected" | "unavailable"): MediaModerationCheck => ({
  source,
  result: { allowed: true, flaggedCategories: ["moderation_api_error"], apiError: kind },
});

// Rows the removed automatic holds left behind (written before 2026-12-07), in their exact stored format: the admin
// page must still read them.
const OLD_POST_HOLD = "Media post held for admin review at posting (post:cpost123, VIDEO): video frame: violence; caption: harassment";
const OLD_MUSE_HOLD = "Media post held for admin review at posting (muse:cmuse1, VIDEO): video frame: sexual";
const OLD_SCAN_FAILED =
  "Video held for admin review: automatic video scan could not process this file (muse:cmuse1, VIDEO): Hive rejected_media, HTTP 413; failed 6 of 6 attempts";
const OLD_SCAN_UNSURE = "Video held for admin review: automatic video scan was unsure (post:cp1, VIDEO): too dark to tell, maybe skin";
const OLD_SCAN_FLAGGED =
  "Video held for admin review: automatic video scan flagged this video (comment:cc1, VIDEO): sexual_explicit,violence; nudity and blood";

describe("decideMediaModeration (CSAM check only, owner decision 2026-12-07)", () => {
  it("publishes when nothing is flagged", () => {
    expect(decideMediaModeration([ok("photo"), ok("video frame")])).toEqual({ kind: "publish", reasons: [] });
  });

  it("never treats a moderation API failure (outage, timeout, refused input) as a flag", () => {
    expect(decideMediaModeration([apiError("photo", "unavailable"), apiError("video frame", "rejected")]).kind).toBe(
      "publish",
    );
  });

  it("rejects sexual content involving minors, wherever it was flagged, naming only that category", () => {
    expect(decideMediaModeration([ok("photo 1"), flagged("video frame", "sexual", "sexual/minors")])).toEqual({
      kind: "reject",
      reasons: ["video frame: sexual/minors"],
    });
    expect(decideMediaModeration([flagged("photo 2", "sexual/minors"), ok("photo 1")]).kind).toBe("reject");
  });

  it("never holds anything: every other category publishes", () => {
    for (const category of ["sexual", "violence", "violence/graphic", "harassment", "harassment/threatening", "hate", "hate/threatening", "self-harm"]) {
      expect(decideMediaModeration([flagged("video frame", category)]).kind, category).toBe("publish");
    }
    expect(decideMediaModeration([flagged("video frame")]).kind).toBe("publish");
  });

  it("an API failure next to a real CSAM flag doesn't hide it", () => {
    const decision = decideMediaModeration([apiError("photo 1", "unavailable"), flagged("photo 2", "sexual/minors")]);
    expect(decision).toEqual({ kind: "reject", reasons: ["photo 2: sexual/minors"] });
  });

  it("no hold writer or hold sentinel is exported any more", async () => {
    const hold = await import("@/lib/media-moderation-hold");
    for (const gone of [
      "mediaHoldAuditReason",
      "museMediaHoldAuditReason",
      "videoScanFailedHoldAuditReason",
      "videoScanUnsureHoldAuditReason",
      "videoScanFlaggedHoldAuditReason",
      "MUST_DELETE_MODERATION_CATEGORIES",
    ]) {
      expect(gone in hold, gone).toBe(false);
    }
  });
});

describe("audit reason strings", () => {
  it("a rejection names no post (nothing was stored) but keeps type and reasons", () => {
    const reason = mediaRejectAuditReason("IMAGE", ["photo: sexual/minors"]);
    expect(postIdFromMediaAuditReason(reason)).toBeNull();
    expect(mediaTypeFromMediaAuditReason(reason)).toBe("IMAGE");
    expect(reasonsFromMediaAuditReason(reason)).toEqual(["photo: sexual/minors"]);
  });

  it("still reads the held post / Muse id, media type and reasons from rows written before the change", () => {
    expect(postIdFromMediaAuditReason(OLD_POST_HOLD)).toBe("cpost123");
    expect(mediaTypeFromMediaAuditReason(OLD_POST_HOLD)).toBe("VIDEO");
    expect(reasonsFromMediaAuditReason(OLD_POST_HOLD)).toEqual(["video frame: violence", "caption: harassment"]);
    expect(museIdFromMediaAuditReason(OLD_MUSE_HOLD)).toBe("cmuse1");
    expect(museIdFromMediaAuditReason(OLD_POST_HOLD)).toBeNull();
  });

  it("finds nothing in an unrelated reason", () => {
    expect(postIdFromMediaAuditReason("Long-video automated review flagged for admin review: audio: hate")).toBeNull();
    expect(reasonsFromMediaAuditReason("no structure here")).toEqual([]);
  });
});

describe("old video scan hold rows (the removed moderate-videos cron)", () => {
  it("reads the target, type and headline of each kind", () => {
    expect(videoScanHoldTargetFromAuditReason(OLD_SCAN_FAILED)).toEqual({ kind: "muse", id: "cmuse1" });
    expect(videoScanHoldTypeFromAuditReason(OLD_SCAN_FAILED)).toBe("scan_failed");
    expect(videoScanHoldHeadline(OLD_SCAN_FAILED)).toBe("Held for review: automatic video scan could not process this file");
    expect(reasonsFromMediaAuditReason(OLD_SCAN_FAILED)).toEqual(["Hive rejected_media, HTTP 413", "failed 6 of 6 attempts"]);

    expect(videoScanHoldTargetFromAuditReason(OLD_SCAN_UNSURE)).toEqual({ kind: "post", id: "cp1" });
    expect(videoScanHoldTypeFromAuditReason(OLD_SCAN_UNSURE)).toBe("unsure");
    expect(videoScanHoldHeadline(OLD_SCAN_UNSURE)).toBe("Held for review: automatic video scan was unsure — too dark to tell, maybe skin");

    expect(videoScanHoldTargetFromAuditReason(OLD_SCAN_FLAGGED)).toEqual({ kind: "comment", id: "cc1" });
    expect(videoScanHoldTypeFromAuditReason(OLD_SCAN_FLAGGED)).toBe("flagged");
    expect(videoScanHoldHeadline(OLD_SCAN_FLAGGED)).toBe(
      "Hidden: automatic video scan flagged this video — sexual_explicit,violence; nudity and blood",
    );
  });

  it("a hold at posting is not a video scan hold", () => {
    expect(videoScanHoldTargetFromAuditReason(OLD_POST_HOLD.replace("(post:cpost123, VIDEO)", "(post:cp1, IMAGE)"))).toBeNull();
    expect(videoScanHoldTypeFromAuditReason(OLD_POST_HOLD)).toBeNull();
    expect(videoScanHoldKey("comment", "cc1")).toBe("comment:cc1");
  });

  it("the admin page reads rows under both performedBy values the cron wrote", () => {
    expect(VIDEO_SCAN_HOLD_PERFORMED_BY_ALL).toEqual(["system:video-scan-failed-hold", "system:video-scan-review-hold"]);
  });
});
