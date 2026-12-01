import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The Muse share sheet hands a file out of the app (Download, device share) only as the branded copy from
// prepareMuseDownload, and never falls back to the original file: it doesn't even receive the original's URL.

const sheet = readFileSync(path.resolve(import.meta.dirname, "muse-share-modal.tsx"), "utf8");
const feed = readFileSync(path.resolve(import.meta.dirname, "muse-feed.tsx"), "utf8");

describe("Muse share sheet: branded files only", () => {
  it("gets no original video URL and never uses the post sheet's unbranded fallback", () => {
    expect(sheet).not.toMatch(/\bvideoUrl\b/);
    expect(sheet).not.toContain("resolveBrandedVideoUrl");
    expect(sheet).not.toContain("branded-video-client");
    const props = feed.slice(feed.indexOf("<MuseShareModal"), feed.indexOf("/>", feed.indexOf("<MuseShareModal")));
    expect(props).not.toContain("videoUrl=");
    expect(props).toContain("downloadable={displayedShareMuse.downloadable}");
  });

  it("downloads and attaches only what prepareBrandedMuseVideo answered ready", () => {
    expect(sheet.match(/prepareBrandedMuseVideo\(museId/g)?.length).toBe(2);
    expect(sheet).toContain('saveMediaToGalleryDetailed(branded.url, "video"');
    expect(sheet).toContain("sources: fileUrl ? [{ src: fileUrl, fileName, watermark: false }] : []");
    expect(sheet).toContain("fileUrl = branded.url;");
  });

  it("offers Download only when the Muse is downloadable, and refuses a second tap while one is running", () => {
    expect(sheet).toContain("{downloadable && (");
    expect(sheet.match(/if \(fileBusyRef\.current\) return;/g)?.length).toBe(2);
    expect(sheet).toContain("t.download.permissionDenied");
  });
});
