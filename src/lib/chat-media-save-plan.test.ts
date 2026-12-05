import { describe, expect, it } from "vitest";
import {
  galleryRefusesFormat,
  initialSavePlan,
  planAfterGallery,
  shareSheetResult,
  type SaveEnvironment,
} from "@/lib/chat-media-save-plan";

const ios: SaveEnvironment = { native: true, platform: "ios", mediaPlugin: true, sharePlugin: true };
const android: SaveEnvironment = { native: true, platform: "android", mediaPlugin: true, sharePlugin: true };
const web: SaveEnvironment = { native: false, platform: "web", mediaPlugin: false, sharePlugin: false };

describe("galleryRefusesFormat", () => {
  it("knows iOS Photos refuses video containers other than mp4 / mov / m4v", () => {
    expect(galleryRefusesFormat("ios", "video", "yukon3t-video-x.webm")).toBe(true);
    expect(galleryRefusesFormat("ios", "video", "yukon3t-video-x.WEBM")).toBe(true);
    expect(galleryRefusesFormat("ios", "video", "noextension")).toBe(true);
    for (const ext of ["mp4", "mov", "m4v"]) expect(galleryRefusesFormat("ios", "video", `a.${ext}`)).toBe(false);
  });

  it("assumes nothing elsewhere (Android's gallery takes WebM; photos are re-encoded by the plugin)", () => {
    expect(galleryRefusesFormat("android", "video", "a.webm")).toBe(false);
    expect(galleryRefusesFormat("ios", "photo", "a.webp")).toBe(false);
    expect(galleryRefusesFormat("web", "video", "a.webm")).toBe(false);
  });
});

describe("initialSavePlan", () => {
  it("a browser always downloads the attachment link", () => {
    expect(initialSavePlan(web, "photo", "a.jpg")).toBe("browser-link");
    expect(initialSavePlan(web, "video", "a.webm")).toBe("browser-link");
  });

  it("the app tries the photo library first", () => {
    expect(initialSavePlan(ios, "photo", "a.jpg")).toBe("gallery");
    expect(initialSavePlan(ios, "video", "a.mp4")).toBe("gallery");
    expect(initialSavePlan(android, "video", "a.webm")).toBe("gallery");
  });

  it("goes straight to the share sheet for a format the library is known to refuse", () => {
    expect(initialSavePlan(ios, "video", "a.webm")).toBe("share");
  });

  it("without the share sheet, an iOS WebM still tries the link (the system browser) rather than a doomed library save", () => {
    expect(initialSavePlan({ ...ios, sharePlugin: false }, "video", "a.webm")).toBe("browser-link");
  });

  it("an app build without the Media plugin uses the share sheet, or the link when it has neither (never a CORS read)", () => {
    expect(initialSavePlan({ ...android, mediaPlugin: false }, "photo", "a.jpg")).toBe("share");
    expect(initialSavePlan({ ...android, mediaPlugin: false, sharePlugin: false }, "photo", "a.jpg")).toBe("browser-link");
  });
});

describe("planAfterGallery", () => {
  it("saved and denied are final; a failure falls back to the share sheet when there is one", () => {
    expect(planAfterGallery("saved", ios)).toBe("saved");
    expect(planAfterGallery("denied", ios)).toBe("denied");
    expect(planAfterGallery("failed", ios)).toBe("share");
    expect(planAfterGallery("failed", { sharePlugin: false })).toBe("failed");
  });
});

describe("shareSheetResult", () => {
  it("tells a finished share, a closed sheet and a sheet that couldn't carry the file apart", () => {
    expect(shareSheetResult({ attachedFiles: true })).toBe("shared");
    expect(shareSheetResult({ attachedFiles: false, canceled: true })).toBe("canceled");
    expect(shareSheetResult({ attachedFiles: false, warning: "Couldn't attach media" })).toBe("share_failed");
    expect(shareSheetResult({ attachedFiles: true, warning: "x" })).toBe("share_failed");
    expect(shareSheetResult({ attachedFiles: false })).toBe("share_failed");
  });
});
