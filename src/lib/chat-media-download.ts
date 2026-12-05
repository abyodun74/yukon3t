// Saving a photo or video from a chat to the device ("Download" on the bubble and in the photo viewer). Pure and
// client-safe; tested in chat-media-download.test.ts. The server half (every permission check, the presigned link) is
// src/lib/chat-media-download-server.ts, the route POST /api/chat-media-download, the client
// src/lib/chat-media-download-client.ts.
//
// What can be saved: an ordinary photo or video message (sent or received) the viewer can see right now, in a chat
// they are still in. Never: view-once media (its file is in the private bucket and is never handed out for saving),
// a secret chat's media (like Forward and press-and-hold copy, it isn't offered there), GIFs (Giphy's, not ours),
// voice notes, deleted / held / still-sending messages, a copy of a Muse's video (it leaves the app only as the Muse's
// branded copy), a hidden chat that is locked, a chat with a block between the two people.

/** The route the client asks; same-origin, cookie-authenticated, guarded by DOWNLOAD_ROUTE_HEADER. */
export const CHAT_MEDIA_DOWNLOAD_ROUTE = "/api/chat-media-download";
/** A custom header a cross-site page can't send without a preflight this route never answers. */
export const CHAT_MEDIA_DOWNLOAD_HEADER = "x-yk-download";
/** Life of the presigned link handed out: long enough to start the download, short enough not to be a share link. */
export const CHAT_MEDIA_DOWNLOAD_LINK_SECONDS = 300;

export type ChatMediaKind = "photo" | "video";

/** Why a download was refused. One generic `unavailable` covers block / not found / not a member, so it reveals nothing. */
export type ChatMediaDownloadRefusal =
  | "unavailable"
  | "view_once"
  | "not_saveable"
  | "hidden_locked"
  | "rate_limited"
  | "not_configured";

export type ChatMediaDownloadAnswer =
  | { ok: true; url: string; fileName: string; kind: ChatMediaKind }
  | { ok: false; error: ChatMediaDownloadRefusal };

/** What the chat bubble knows about a message; the server checks the same things (and more) again. */
export type ChatMediaFacts = {
  mediaType: string;
  mediaUrl: string | null;
  viewOnce: boolean;
  deleted: boolean;
  moderationStatus: string;
  sending: boolean;
  /** The chat is a secret (end-to-end encrypted) chat right now, or this message was stored encrypted. */
  secret: boolean;
};

/** The kind of file a message's media is, when it is one this feature saves at all. */
export function chatMediaKind(mediaType: string): ChatMediaKind | null {
  if (mediaType === "IMAGE") return "photo";
  if (mediaType === "VIDEO") return "video";
  return null;
}

/**
 * Whether the bubble offers Download. A video also needs the server's "this isn't a copy of a Muse's video" answer
 * (useOriginalVideoSave) before the button shows; the route decides everything again either way.
 */
export function chatMediaDownloadOffered(facts: ChatMediaFacts): boolean {
  if (facts.viewOnce || facts.deleted || facts.sending || facts.secret) return false;
  if (facts.moderationStatus !== "PUBLISHED") return false;
  return chatMediaKind(facts.mediaType) !== null && Boolean(facts.mediaUrl);
}

// The content types a chat photo or video is stored as (storage.ts allowlists for message-image / message-video and
// the post / Muse kinds a forwarded or shared file can come from). Anything else gets the kind's default extension.
const EXTENSION_BY_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/heic": "heic",
  "image/heif": "heif",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "video/x-m4v": "m4v",
};

/** The file extension for a stored content type, or the kind's default. Never anything user-controlled. */
export function chatMediaExtension(contentType: string | null | undefined, kind: ChatMediaKind): string {
  const type = (contentType ?? "").split(";")[0].trim().toLowerCase();
  return EXTENSION_BY_TYPE[type] ?? (kind === "video" ? "mp4" : "jpg");
}

/** Whether a stored content type matches the message's kind (an image for a photo, a video for a video). */
export function contentTypeMatchesKind(contentType: string | null | undefined, kind: ChatMediaKind): boolean {
  const type = (contentType ?? "").split(";")[0].trim().toLowerCase();
  return kind === "photo" ? type.startsWith("image/") : type.startsWith("video/");
}

/**
 * Keeps a file name to letters, digits, `.`, `_` and `-` (no path separators, quotes, control or bidi characters),
 * without leading dots, at most 80 characters, and never empty.
 */
export function sanitizeDownloadFileName(name: string): string {
  const cleaned = name
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/^[.-]+/, "")
    .slice(0, 80)
    .replace(/[.-]+$/, "");
  return cleaned || "yukon3t-file";
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * `yukon3t-photo-2026-12-04-153012.jpg` / `yukon3t-video-....mp4`: the kind, when the message was sent (UTC) and the
 * extension of the stored type. Nothing about who sent it or the chat.
 */
export function chatMediaFileName(kind: ChatMediaKind, contentType: string | null | undefined, sentAt: Date): string {
  const d = Number.isNaN(sentAt.getTime()) ? new Date(0) : sentAt;
  const stamp = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
  return sanitizeDownloadFileName(`yukon3t-${kind}-${stamp}.${chatMediaExtension(contentType, kind)}`);
}

/** A Content-Disposition value for an already sanitised name (ASCII only, so both forms are the same). */
export function attachmentDisposition(fileName: string): string {
  const safe = sanitizeDownloadFileName(fileName);
  return `attachment; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}
