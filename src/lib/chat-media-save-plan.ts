// How a chat photo/video is saved on this device (chat-media-download-client.ts runs it). Pure and client-safe; tested
// in chat-media-save-plan.test.ts. No new plugin or permission anywhere: the native Media plugin (Photos / the
// YuKon3t album) and the native Share plugin + Filesystem (the share sheet, whose "Save to Files" / "Save video" keeps
// the file) are the ones posts already use, and both download natively, so no CORS read of our storage is needed.

import type { ChatMediaKind } from "@/lib/chat-media-download";

export type SaveEnvironment = {
  native: boolean;
  platform: "ios" | "android" | "web";
  /** @capacitor-community/media is in this installed build (save-to-gallery.ts). */
  mediaPlugin: boolean;
  /** @capacitor/share is in this installed build (native-share.ts canShareNatively). */
  sharePlugin: boolean;
};

/** gallery: the photo library; share: the share sheet; browser-link: the attachment link, downloaded by a browser. */
export type SavePlan = "gallery" | "share" | "browser-link";

function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot === -1 ? "" : fileName.slice(dot + 1).toLowerCase();
}

// iOS Photos only takes the video containers AVFoundation plays (mp4 / mov / m4v). A WebM (what Android and desktop
// Chrome record) is refused by the library, so it goes straight to the share sheet instead of failing first.
const IOS_PHOTOS_VIDEO_EXTENSIONS = new Set(["mp4", "mov", "m4v"]);

/** Whether this device's photo library is known to refuse this file, so trying it would only fail. */
export function galleryRefusesFormat(platform: SaveEnvironment["platform"], kind: ChatMediaKind, fileName: string): boolean {
  return platform === "ios" && kind === "video" && !IOS_PHOTOS_VIDEO_EXTENSIONS.has(extensionOf(fileName));
}

/**
 * The first way to try. A browser downloads the attachment link. In the app: the photo library unless it is known to
 * refuse the format, then the share sheet. An installed app too old to have either plugin (built before 2026-09-12)
 * opens the link, which the app hands to the system browser, which downloads it.
 */
export function initialSavePlan(env: SaveEnvironment, kind: ChatMediaKind, fileName: string): SavePlan {
  if (!env.native) return "browser-link";
  if (env.mediaPlugin && !galleryRefusesFormat(env.platform, kind, fileName)) return "gallery";
  if (env.sharePlugin) return "share";
  return "browser-link";
}

/**
 * After the photo library answered: saved; refused access (say where to allow it: the share sheet would work too,
 * but the person decided about Photos, so we don't go around that); or failed (a format the library won't take, a
 * download that broke) -> the share sheet when there is one, else failed.
 */
export function planAfterGallery(
  outcome: "saved" | "denied" | "failed",
  env: Pick<SaveEnvironment, "sharePlugin">,
): "saved" | "denied" | "share" | "failed" {
  if (outcome === "saved" || outcome === "denied") return outcome;
  return env.sharePlugin ? "share" : "failed";
}

/** What the share sheet's answer means for the button: canceled is no error, a sheet that couldn't carry the file is. */
export function shareSheetResult(result: { attachedFiles: boolean; canceled?: boolean; warning?: string }):
  | "shared"
  | "canceled"
  | "share_failed" {
  if (result.canceled) return "canceled";
  return result.attachedFiles && !result.warning ? "shared" : "share_failed";
}
