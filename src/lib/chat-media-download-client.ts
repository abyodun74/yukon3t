"use client";

import { Capacitor } from "@capacitor/core";
import {
  CHAT_MEDIA_DOWNLOAD_HEADER,
  CHAT_MEDIA_DOWNLOAD_ROUTE,
  type ChatMediaDownloadAnswer,
  type ChatMediaDownloadRefusal,
} from "@/lib/chat-media-download";
import { initialSavePlan, planAfterGallery, shareSheetResult, type SaveEnvironment } from "@/lib/chat-media-save-plan";
import { openAttachmentLink, saveMediaToGalleryDetailed } from "@/lib/save-to-gallery";
import { canShareNatively, shareNative } from "@/lib/native-share";

/** How one tap on a chat photo/video's Download ended (worded by the button). */
export type ChatMediaSaveResult =
  | "saved" // native: in Photos / the YuKon3t album
  | "shared" // native: handed to the app picked in the share sheet (e.g. Save to Files)
  | "canceled" // native: the share sheet was closed without picking anything
  | "started" // browser: handed to the browser's own download
  | "denied" // native: Photos / storage access refused
  | "share_failed" // native: neither the photo library nor the share sheet could take the file
  | "failed"
  | "network"
  | "signed_out"
  | ChatMediaDownloadRefusal;

const REQUEST_TIMEOUT_MS = 15_000;

const REFUSALS: ReadonlySet<string> = new Set<ChatMediaDownloadRefusal>([
  "unavailable",
  "view_once",
  "not_saveable",
  "hidden_locked",
  "rate_limited",
  "not_configured",
]);

/** Asks the server for a download link for one chat message's photo or video. Never throws. */
export async function requestChatMediaDownload(
  messageId: string,
): Promise<ChatMediaDownloadAnswer | { ok: false; error: "network" | "signed_out" | "failed" }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(CHAT_MEDIA_DOWNLOAD_ROUTE, {
      method: "POST",
      headers: { "content-type": "application/json", [CHAT_MEDIA_DOWNLOAD_HEADER]: "1" },
      body: JSON.stringify({ messageId }),
      cache: "no-store",
      signal: controller.signal,
    });
    if (res.status === 401) return { ok: false, error: "signed_out" };
    const data = (await res.json().catch(() => null)) as Partial<{ ok: boolean; url: string; fileName: string; kind: string; error: string }> | null;
    if (data?.ok === true && typeof data.url === "string" && typeof data.fileName === "string" && (data.kind === "photo" || data.kind === "video")) {
      return { ok: true, url: data.url, fileName: data.fileName, kind: data.kind };
    }
    const error = typeof data?.error === "string" && REFUSALS.has(data.error) ? (data.error as ChatMediaDownloadRefusal) : "failed";
    return { ok: false, error };
  } catch {
    return { ok: false, error: "network" };
  } finally {
    clearTimeout(timer);
  }
}

function currentSaveEnvironment(): SaveEnvironment {
  const native = Capacitor.isNativePlatform();
  const platform = Capacitor.getPlatform();
  return {
    native,
    platform: platform === "ios" || platform === "android" ? platform : "web",
    mediaPlugin: native && Capacitor.isPluginAvailable("Media"),
    sharePlugin: canShareNatively(),
  };
}

async function viaShareSheet(url: string, fileName: string): Promise<ChatMediaSaveResult> {
  return shareSheetResult(await shareNative({ sources: [{ src: url, fileName }] }));
}

/**
 * One tap on Download: the server's link, then the device's way of keeping it (chat-media-save-plan.ts): the photo
 * library, the share sheet when the library won't take the file (or fails), or the browser's download.
 */
export async function saveChatMedia(messageId: string): Promise<ChatMediaSaveResult> {
  const answer = await requestChatMediaDownload(messageId);
  if (!answer.ok) return answer.error;
  const env = currentSaveEnvironment();
  const plan = initialSavePlan(env, answer.kind, answer.fileName);
  if (plan === "browser-link") return openAttachmentLink(answer.url, answer.fileName) ? "started" : "failed";
  if (plan === "share") return viaShareSheet(answer.url, answer.fileName);
  const next = planAfterGallery(await saveMediaToGalleryDetailed(answer.url, answer.kind, answer.fileName), env);
  return next === "share" ? viaShareSheet(answer.url, answer.fileName) : next;
}
