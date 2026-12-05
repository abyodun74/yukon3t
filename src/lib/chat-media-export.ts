import { absoluteChatMediaUrl } from "@/lib/chat-media-links";
import { clientMediaSources } from "@/lib/chat-media-client-message";

/**
 * The person's own sent messages as the data export ("Download my data", exportMyData) carries them (CLAUDE.md "Private
 * chat media"). The stored file URL / storage key is never written into the file; each photo, video and voice note is
 * instead the absolute link to its chat-media route (`https://yukon3t.com/api/chat-media/<id>/m`, a video's frame
 * `/t`), which opens it for them while they are signed in and still a member of that chat. Owner decision D5: someone
 * who left the chat loses access to its media, their own included, so those links then answer 404 (the export still
 * has the message text, type and times). A GIF keeps its Giphy URL. A message held for review (FLAGGED) keeps its link
 * (the route lets its sender open it); removed, deleted and view-once messages carry none (view-once rows never had one).
 */
type ExportableMessage = {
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

export function exportSentMessage<T extends ExportableMessage>(
  row: T,
  appUrl: string | undefined = process.env.NEXT_PUBLIC_APP_URL,
) {
  // The export is the sender's own: a held message's media opens for its sender, so it keeps its link.
  const { mediaSrc, posterSrc } = clientMediaSources({
    ...row,
    moderationStatus: row.moderationStatus === "FLAGGED" ? "PUBLISHED" : row.moderationStatus,
  });
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { mediaKey, mediaThumbnailKey, mediaStorage, mediaContentType, ...rest } = row;
  const absolute = (src: string | null) => (src && src.startsWith("/") ? absoluteChatMediaUrl(src, appUrl) : src);
  return { ...rest, mediaUrl: absolute(mediaSrc), mediaThumbnailUrl: absolute(posterSrc) };
}
