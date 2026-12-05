import { isGiphyUrl } from "@/lib/giphy";
import { isStorageConfigured, keyFromPublicUrl } from "@/lib/storage";
import { resolveMessageMedia, type ChatMediaRow, type ChatMediaTarget } from "@/lib/chat-media-resolve";
import type { ChatMediaVariant } from "@/lib/chat-media-links";

/**
 * Where an (already authorised) message's file is, with this deployment's public bucket (chat-media-resolve.ts). Used
 * by the chat-media routes (chat-media-access.ts) and the Download route (chat-media-download-server.ts).
 */
export function chatMediaTargetFor(row: ChatMediaRow, variant: ChatMediaVariant): ChatMediaTarget {
  return resolveMessageMedia(row, variant, {
    publicKeyFromUrl: (url) => (isStorageConfigured() ? keyFromPublicUrl(url) : null),
    isGiphyUrl,
  });
}
