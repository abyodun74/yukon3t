import {
  MEDIA_LIMITS,
  deleteChatObject,
  headChatObject,
  isChatBucketConfigured,
  isChatKeyOwnedBy,
  presignChatGet,
  validateContentType,
  type ChatObjectPurpose,
} from "@/lib/storage";
import { chatMediaPrivateMode, newChatMediaGoesPrivate } from "@/lib/chat-media-flag";
import { deleteChatMediaIfUnreferenced } from "@/lib/chat-media-cleanup";

/**
 * The send half of private chat media (CLAUDE.md "Private chat media", Phases 2 and 3): what sendMessage and
 * sendToConversations do with the chat-bucket keys a composer or the share sheet uploaded to. Kept out of the "use server" actions file (every export there is callable from
 * a browser) and out of storage.ts (the action tests mock that module).
 */

/** The upload kind (storage.ts allowlists and size caps) behind a message kind's chat-bucket object. */
export type PrivateChatMediaKind = "IMAGE" | "VIDEO" | "AUDIO";

const KIND_FOR_MEDIA = { IMAGE: "chat-image", VIDEO: "chat-video", AUDIO: "chat-audio" } as const;

/** How long the moderation API gets to fetch a private chat object it is checking (same as view-once and avatars). */
const MODERATION_URL_TTL_SECONDS = 300;

/**
 * Whether a message sent into this chat right now must carry chat-bucket keys (and may not carry public URLs): the
 * switch allows it for this kind of chat AND the bucket is configured. Evaluated by the server on every send, so a
 * composer working from a stale page is refused (and re-reads the chat's state), never stored the wrong way.
 */
export function privateChatMediaRequired(secret: boolean): boolean {
  const mode = chatMediaPrivateMode();
  if (mode === "off") return false; // the default: nothing else is even consulted
  return newChatMediaGoesPrivate(mode, { secret }, isChatBucketConfigured());
}

/**
 * The shape rule for a send's file fields, before anything else is looked at: a file is either public-bucket URLs or
 * private chat-bucket keys, never both, keys only on a photo / video / voice note, a video's keys need its frame key and
 * nothing else may carry one. null = fine (keys or not); "frame_required" = a video key without its frame;
 * "invalid" = anything else wrong. Shared by sendMessage and sendToConversations.
 */
export function privateKeyShapeRefusal(input: {
  mediaType: string;
  mediaUrl?: string | null;
  mediaThumbnailUrl?: string | null;
  mediaKey?: string | null;
  mediaThumbnailKey?: string | null;
}): null | "invalid" | "frame_required" {
  const { mediaType, mediaUrl, mediaThumbnailUrl, mediaKey, mediaThumbnailKey } = input;
  if (!mediaKey && !mediaThumbnailKey) return null;
  const isFile = mediaType === "IMAGE" || mediaType === "VIDEO" || mediaType === "AUDIO";
  if (mediaUrl || mediaThumbnailUrl || !isFile || !mediaKey) return "invalid";
  if (mediaType === "VIDEO") return mediaThumbnailKey ? null : "frame_required";
  return mediaThumbnailKey ? "invalid" : null;
}

export type PrivateChatUploadCheck =
  | { ok: true; contentType: string; size: number }
  | { ok: false; reason: "invalid" | "too_large" | "missing" | "unavailable" };

/**
 * A client-supplied chat key, before anything else is done with it: the sender's own (`chat/<me>/...` for a photo,
 * video or voice note, `chat-thumb/<me>/...` for a frame), really there, non-empty, within its kind's size cap, and
 * stored as a type its kind allows whose extension is the key's (a file declared as a photo can't be a video). An
 * oversized, empty or wrongly typed object is deleted (the caller's own fresh upload, never referenced). A storage
 * outage deletes nothing: the file may be fine.
 */
export async function checkPrivateChatUpload(input: {
  key: string;
  purpose: ChatObjectPurpose;
  mediaType: PrivateChatMediaKind | "FRAME";
  ownerId: string;
}): Promise<PrivateChatUploadCheck> {
  const { key, purpose, mediaType, ownerId } = input;
  if (!isChatKeyOwnedBy(key, purpose, ownerId)) return { ok: false, reason: "invalid" };
  const kind = mediaType === "FRAME" ? "chat-thumb" : KIND_FOR_MEDIA[mediaType];
  if ((purpose === "chat-thumb") !== (mediaType === "FRAME")) return { ok: false, reason: "invalid" };

  let head;
  try {
    head = await headChatObject(key);
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (!head) return { ok: false, reason: "missing" };
  if (head.size === 0 || head.size > MEDIA_LIMITS[kind]) {
    await deleteChatObject(key);
    return { ok: false, reason: "too_large" };
  }
  const ext = validateContentType(kind, head.contentType);
  if (!ext || ext !== key.split(".").pop()) {
    await deleteChatObject(key);
    return { ok: false, reason: "invalid" };
  }
  return { ok: true, contentType: head.contentType, size: head.size };
}

/**
 * The "clean up a rejected upload" step for chat-bucket keys: deletes the caller's own keys, but only those no
 * message references (a key sent twice, or one that is already some message's file, is never deleted from here).
 * Best effort, never throws.
 */
export async function deleteOwnedChatUploads(keys: readonly (string | null | undefined)[], ownerId: string): Promise<void> {
  try {
    const owned = keys.filter(
      (k): k is string => Boolean(k) && (isChatKeyOwnedBy(k as string, "chat", ownerId) || isChatKeyOwnedBy(k as string, "chat-thumb", ownerId)),
    );
    if (owned.length > 0) await deleteChatMediaIfUnreferenced(owned);
  } catch (err) {
    console.error("[chat-media-send] could not delete a refused chat upload", err);
  }
}

/** A 5-minute presigned GET of one private chat object, for the moderation API to fetch (never stored or returned). */
export function presignChatModerationUrl(key: string): Promise<string> {
  return presignChatGet(key, { expiresIn: MODERATION_URL_TTL_SECONDS, cacheControl: "no-store" });
}
