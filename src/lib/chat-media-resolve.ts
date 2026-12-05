import type { ChatMediaVariant } from "@/lib/chat-media-links";

/**
 * Where one chat message's file is, for the chat-media route (CLAUDE.md "Private chat media", design 4.2). Pure; the
 * caller passes the URL helpers (storage.ts keyFromPublicUrl, giphy.ts isGiphyUrl) so this is testable without env.
 *
 *   viewOnce                              -> none (never; view-once has its own private flow)
 *   mediaStorage PRIVATE                  -> chat bucket key (mediaKey / mediaThumbnailKey)
 *   mediaStorage PUBLIC_REF               -> public-bucket key of mediaUrl (a Muse/Post/Story file shared into the chat)
 *   mediaStorage EXTERNAL, or a GIF       -> the Giphy URL (host checked)
 *   mediaStorage null / PUBLIC_LEGACY     -> LEGACY BRIDGE, below
 *   anything else                         -> none
 *
 * LEGACY BRIDGE (TEMPORARY, remove in Phase 5 together with PUBLIC_LEGACY and the CHAT_MEDIA_PRIVATE switch). It
 * exists ONLY because every row written before Phase 2 holds a public URL in mediaUrl and no key; per the owner's
 * standing "no fallbacks on update" rule it must not outlive the backfill (Phase 4) and the public-object deletion
 * (Phase 5), whose guard test asserts no row is left with mediaStorage null or PUBLIC_LEGACY. It maps:
 *  - our public-bucket URL                -> { public, key }
 *  - a Giphy URL                          -> { external }
 *  - any other https URL                  -> { legacyForeign } (an older public host / a URL form this code no longer
 *    writes; it was validated when the row was written, and the browser loaded it directly before Phase 1, so it is
 *    still served, through the route's authorisation, to keep existing chats rendering exactly as before)
 *  - anything else (no URL, http:, data:, a key with "..")  -> none
 */
export type ChatMediaTarget =
  | { kind: "none" }
  | { kind: "chat"; key: string }
  | { kind: "public"; key: string }
  | { kind: "external"; url: string }
  | { kind: "legacyForeign"; url: string };

export type ChatMediaRow = {
  viewOnce: boolean;
  mediaType: "NONE" | "AUDIO" | "VIDEO" | "IMAGE" | "GIF";
  // undefined (a row read without the column) counts as null.
  mediaStorage?: "PUBLIC_LEGACY" | "PUBLIC_REF" | "PRIVATE" | "EXTERNAL" | null;
  mediaUrl: string | null;
  mediaThumbnailUrl: string | null;
  mediaKey?: string | null;
  mediaThumbnailKey?: string | null;
};

export type ChatMediaUrlHelpers = {
  /** Our public-bucket key for a URL under R2_PUBLIC_URL, else null (storage.ts keyFromPublicUrl). */
  publicKeyFromUrl: (url: string) => string | null;
  isGiphyUrl: (url: string) => boolean;
};

/** Which message kinds have which variant: every media message has a main file; only a video has a frame. */
export function variantExists(mediaType: ChatMediaRow["mediaType"], variant: ChatMediaVariant): boolean {
  if (variant === "t") return mediaType === "VIDEO";
  return mediaType === "IMAGE" || mediaType === "VIDEO" || mediaType === "AUDIO" || mediaType === "GIF";
}

/** A storage key we are willing to sign or link: non-empty, no path tricks, no control characters. */
export function isSafeObjectKey(key: string | null | undefined): key is string {
  if (!key || key.length > 512) return false;
  if (key.startsWith("/") || key.includes("..") || key.includes("\\") || key.includes("//")) return false;
  if (/[\u0000-\u001f\u007f]/.test(key)) return false;
  return true;
}

function isHttpsUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.username && !u.password;
  } catch {
    return false;
  }
}

export function resolveMessageMedia(
  row: ChatMediaRow,
  variant: ChatMediaVariant,
  helpers: ChatMediaUrlHelpers,
): ChatMediaTarget {
  if (row.viewOnce) return { kind: "none" };
  if (!variantExists(row.mediaType, variant)) return { kind: "none" };

  const url = variant === "t" ? row.mediaThumbnailUrl : row.mediaUrl;

  if (row.mediaStorage === "PRIVATE") {
    const key = variant === "t" ? row.mediaThumbnailKey : row.mediaKey;
    return isSafeObjectKey(key) ? { kind: "chat", key } : { kind: "none" };
  }

  if (row.mediaType === "GIF" || row.mediaStorage === "EXTERNAL") {
    return url && helpers.isGiphyUrl(url) ? { kind: "external", url } : { kind: "none" };
  }

  if (!url) return { kind: "none" };

  if (row.mediaStorage === "PUBLIC_REF") {
    const key = helpers.publicKeyFromUrl(url);
    return isSafeObjectKey(key) ? { kind: "public", key } : { kind: "none" };
  }

  // --- LEGACY BRIDGE (null / PUBLIC_LEGACY): TEMPORARY, see the header. ---
  if (row.mediaStorage == null || row.mediaStorage === "PUBLIC_LEGACY") {
    const key = helpers.publicKeyFromUrl(url);
    if (key !== null) return isSafeObjectKey(key) ? { kind: "public", key } : { kind: "none" };
    if (helpers.isGiphyUrl(url)) return { kind: "external", url };
    return isHttpsUrl(url) ? { kind: "legacyForeign", url } : { kind: "none" };
  }

  return { kind: "none" };
}
