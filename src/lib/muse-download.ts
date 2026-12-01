// Muse downloads: who may take a Muse's video file away (Download, or attached to a device share). Pure and
// client-safe; the server half is muse-download-server.ts, the action actions/muse-download.ts.
//
// Rules (owner decisions 2026-11-30):
// - Only an uploaded VIDEO Muse has a file of ours; an EMBED never does.
// - A Muse whose sound was replaced (Muse.audioUrl) is never handed out as a file: the file still has the original
//   sound. Link share only, for everyone, its creator included.
// - Its creator's "Allow others to download my Muses" (User.allowMuseDownloads, on by default) decides for everyone
//   else; the creator can always download their own.
// - Both follow the FILE to every later copy (video-file-rules.ts inheritedFileRefusal): a copy of a Muse with
//   replacement audio is never downloadable, by anyone; a copy of a Muse whose creator turned downloads off isn't,
//   except for the video's original uploader.
// - Only ever the yukon3t-branded copy (branded-video.ts), never the original file.

export type MuseFileRefusal = "not_found" | "embed" | "audio" | "not_allowed";

export type MuseFileFacts = {
  mediaType: string;
  videoUrl: string | null;
  audioUrl: string | null;
  moderationStatus: string;
};

/**
 * Why this Muse's file may not be taken away, or null when it may. `inherited` is inheritedFileRefusal for its file
 * (the Muse itself is one of its file's sources, so its own creator's setting is in there). Blocks are checked first.
 */
export function museFileRefusal(
  muse: MuseFileFacts,
  inherited: "audio" | "not_allowed" | null,
): MuseFileRefusal | null {
  if (muse.moderationStatus !== "PUBLISHED") return "not_found";
  if (muse.mediaType !== "VIDEO" || !muse.videoUrl) return "embed";
  if (muse.audioUrl) return "audio";
  return inherited;
}

/** How often the client asks again while a branded copy is being made, and how long it keeps asking. */
export const MUSE_DOWNLOAD_POLL_MS = 3_000;
export const MUSE_DOWNLOAD_MAX_WAIT_MS = 60_000;

export type MuseDownloadAnswer =
  | { status: "ready"; url: string }
  | { status: "pending" }
  | { status: "unavailable"; reason: MuseFileRefusal | "rate_limited" | "not_configured" | "failed" };

/** What the "Preparing…" loop does with an answer that arrived `elapsedMs` after the tap. */
export function museDownloadNextStep(
  answer: MuseDownloadAnswer,
  elapsedMs: number,
): "ready" | "wait" | "timeout" | "stop" {
  if (answer.status === "ready") return "ready";
  if (answer.status === "unavailable") return "stop";
  return elapsedMs + MUSE_DOWNLOAD_POLL_MS <= MUSE_DOWNLOAD_MAX_WAIT_MS ? "wait" : "timeout";
}

/** The file name a downloaded Muse is saved under (no @username or other personal detail). */
export function museDownloadFileName(museId: string): string {
  return `yukon3t-muse-${museId.replace(/[^a-z0-9]/gi, "").slice(0, 32)}.mp4`;
}
