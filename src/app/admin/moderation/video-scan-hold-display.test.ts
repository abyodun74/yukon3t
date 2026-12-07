import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { videoScanHoldHeadline } from "@/lib/media-moderation-hold";

// /admin/moderation is an async Server Component with many database sections, so instead of rendering it this checks
// its source for the pieces that keep an old video scan hold reviewable. The moderate-videos cron is gone (owner
// decision 2026-12-07), but items it held before then are still FLAGGED: the page must keep reading every hold kind,
// show the headline with the model's reason, and keep the video player beside Publish/Remove.

const source = readFileSync(path.join(process.cwd(), "src/app/admin/moderation/page.tsx"), "utf8");

describe("admin moderation page: old video scan holds", () => {
  it("reads unsure/flagged verdict holds as well as scan-failure holds", () => {
    expect(source).toContain("performedBy: { in: [...VIDEO_SCAN_HOLD_PERFORMED_BY_ALL] }");
  });

  it("shows the headline built from the audit reason (the model's reason for unsure/flagged)", () => {
    expect(source).toContain("headline: videoScanHoldHeadline(row.reason)");
    expect(source).toContain("{hold.headline}");
    expect(
      videoScanHoldHeadline("Video held for admin review: automatic video scan was unsure (post:cp1, VIDEO): blurry close-up"),
    ).toBe("Held for review: automatic video scan was unsure — blurry close-up");
  });

  it("keeps the video player beside Publish/Remove for every held kind", () => {
    const block = source.slice(source.indexOf("function VideoScanHold("));
    expect(block).toMatch(/<video\s+src=\{videoUrl\}\s+controls/);
    for (const kind of ["post", "comment", "muse"]) {
      expect(source).toContain(`scanHoldByKey.get(videoScanHoldKey("${kind}"`);
    }
    expect(source.match(/<VideoScanHold /g)?.length).toBe(3);
  });

  it("every flagged item keeps its Publish/Remove controls", () => {
    for (const type of ["POST", "COMMENT", "MUSE"]) {
      expect(source).toContain(`<FlaggedContentActions contentType="${type}"`);
    }
  });
});
