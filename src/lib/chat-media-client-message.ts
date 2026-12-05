import { isGiphyUrl } from "@/lib/giphy";
import { chatMediaPath } from "@/lib/chat-media-links";

/**
 * The ONE way a chat message row becomes something a browser receives (CLAUDE.md "Private chat media", Phase 1): both
 * thread pages, getConversationMessages, sendMessage, editMessage. It drops every storage field (mediaUrl,
 * mediaThumbnailUrl, mediaKey, mediaThumbnailKey, mediaStorage, mediaContentType) and adds what the bubble renders:
 *  - `mediaSrc`:  `/api/chat-media/<id>/m` for a photo, video or voice note; the Giphy URL for a GIF (Giphy is public
 *    and pre-moderated, unchanged); null when there's nothing to show (no media, view-once, deleted for everyone, held
 *    or removed by moderation: the bubble shows a chip / tombstone / "under review" for those anyway);
 *  - `posterSrc`: `/api/chat-media/<id>/t` for a video with a still frame, else null.
 * The route authorises every load (src/app/api/chat-media/), so a path in a payload is not a capability. A Story
 * preview inside a message (`story`) is Story media with Story's own audience rules and is left as it is (later pass).
 * chat-media-exposure.test.ts fails if a producer stops going through this.
 */
type StorageFields = {
  id: string;
  mediaType: string;
  mediaUrl: string | null;
  mediaThumbnailUrl: string | null;
  viewOnce: boolean;
  moderationStatus: string;
  deletedForEveryoneAt: Date | null;
  mediaKey?: string | null;
  mediaThumbnailKey?: string | null;
  mediaStorage?: string | null;
  mediaContentType?: string | null;
};

type Stripped<T> = Omit<
  T,
  "mediaUrl" | "mediaThumbnailUrl" | "mediaKey" | "mediaThumbnailKey" | "mediaStorage" | "mediaContentType"
>;

export type ClientMessage<T> = Stripped<T> & { mediaSrc: string | null; posterSrc: string | null };

export function clientMediaSources(row: StorageFields): { mediaSrc: string | null; posterSrc: string | null } {
  const none = { mediaSrc: null, posterSrc: null };
  if (row.viewOnce || row.deletedForEveryoneAt || row.moderationStatus !== "PUBLISHED") return none;
  if (row.mediaType === "GIF") {
    return { mediaSrc: row.mediaUrl && isGiphyUrl(row.mediaUrl) ? row.mediaUrl : null, posterSrc: null };
  }
  if (row.mediaType !== "IMAGE" && row.mediaType !== "VIDEO" && row.mediaType !== "AUDIO") return none;
  const hasMain = Boolean(row.mediaUrl || row.mediaKey);
  if (!hasMain) return none;
  const hasFrame = row.mediaType === "VIDEO" && Boolean(row.mediaThumbnailUrl || row.mediaThumbnailKey);
  return {
    mediaSrc: chatMediaPath(row.id, "m"),
    posterSrc: hasFrame ? chatMediaPath(row.id, "t") : null,
  };
}

export function toClientMessage<T extends StorageFields>(row: T): ClientMessage<T> {
  const sources = clientMediaSources(row);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { mediaUrl, mediaThumbnailUrl, mediaKey, mediaThumbnailKey, mediaStorage, mediaContentType, ...rest } = row;
  return { ...rest, ...sources };
}

export function toClientMessages<T extends StorageFields>(rows: T[]): ClientMessage<T>[] {
  return rows.map(toClientMessage);
}
