import { prisma } from "@/lib/prisma";
import { checkRateLimit } from "@/lib/rate-limit";
import { isMembershipLocked } from "@/lib/hidden-chats";
import { collabChatHiddenFor } from "@/lib/collab-chat-visibility-server";
import { isBlockedEitherWay } from "@/lib/blocks";
import { isSecretChat } from "@/lib/e2ee/secret-chat";
import { isMuseCopy } from "@/lib/video-file-rules";
import { loadFileSources } from "@/lib/video-file-rules-server";
import {
  headPublicObject,
  isStorageConfigured,
  keyFromPublicUrl,
  presignPublicDownload,
} from "@/lib/storage";
import {
  CHAT_MEDIA_DOWNLOAD_LINK_SECONDS,
  chatMediaFileName,
  chatMediaKind,
  contentTypeMatchesKind,
  type ChatMediaDownloadAnswer,
} from "@/lib/chat-media-download";

/**
 * A download of one chat photo or video for `viewerId` (rules in src/lib/chat-media-download.ts). The same checks as
 * reading the chat, then the ones that make media non-saveable:
 *  - the viewer is still a member, the chat isn't a Collab chat hidden from them by a block, and isn't hidden-and-locked
 *    for them (`hidden_locked`, like every other message action);
 *  - the message isn't deleted for everyone or for them, is PUBLISHED, and is an IMAGE or VIDEO with a stored URL;
 *  - never view-once (`view_once`: its file is in the private bucket and its key is never handed out; the message row
 *    has no URL at all), never a secret chat, never a 1:1 with a block either way or a group message whose sender and
 *    the viewer have a block between them, never a copy of a Muse's video;
 *  - the URL must be one of our own public-bucket objects (keyFromPublicUrl: never a Giphy or any other URL, so this is
 *    no open proxy), and the stored object's type must match the message's kind.
 * Refusals that would say whether a message exists or who blocked whom are all `unavailable`. Errors fail closed.
 * The answer is a presigned R2 GET (5 min) that downloads as an attachment with a sanitised file name. Nobody is told
 * and nothing is recorded about the download.
 */
export async function prepareChatMediaDownload(viewerId: string, messageId: string): Promise<ChatMediaDownloadAnswer> {
  if (!isStorageConfigured()) return { ok: false, error: "not_configured" };

  const message = await prisma.message.findUnique({
    where: { id: messageId },
    select: {
      id: true,
      conversationId: true,
      senderId: true,
      mediaType: true,
      mediaUrl: true,
      viewOnce: true,
      deletedForEveryoneAt: true,
      deletedForUserIds: true,
      moderationStatus: true,
      createdAt: true,
    },
  });
  if (!message) return { ok: false, error: "unavailable" };

  const membership = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId: message.conversationId, userId: viewerId } },
    select: { hiddenAt: true },
  });
  if (!membership || (await collabChatHiddenFor(viewerId, message.conversationId))) {
    return { ok: false, error: "unavailable" };
  }
  if (await isMembershipLocked(membership, viewerId)) return { ok: false, error: "hidden_locked" };

  if (message.deletedForEveryoneAt || message.deletedForUserIds.includes(viewerId)) {
    return { ok: false, error: "unavailable" };
  }
  // Before anything else about the media: a view-once message is never saveable, whatever else is true of it.
  if (message.viewOnce) return { ok: false, error: "view_once" };

  const kind = chatMediaKind(message.mediaType);
  if (!kind || !message.mediaUrl || message.moderationStatus !== "PUBLISHED") {
    return { ok: false, error: "not_saveable" };
  }

  const conversation = await prisma.conversation.findUnique({
    where: { id: message.conversationId },
    select: { isGroup: true, members: { select: { userId: true, e2eeEnabledAt: true } } },
  });
  if (!conversation) return { ok: false, error: "unavailable" };
  if (isSecretChat(conversation)) return { ok: false, error: "not_saveable" };
  if (!conversation.isGroup) {
    const other = conversation.members.find((m) => m.userId !== viewerId);
    if (other && (await isBlockedEitherWay(viewerId, other.userId))) return { ok: false, error: "unavailable" };
  } else if (message.senderId !== viewerId && (await isBlockedEitherWay(viewerId, message.senderId))) {
    return { ok: false, error: "unavailable" };
  }

  // Only our own stored objects, never a URL from anywhere else.
  const key = keyFromPublicUrl(message.mediaUrl);
  if (!key || key.includes("..") || key.startsWith("/")) return { ok: false, error: "not_saveable" };

  if (kind === "video") {
    // A copy of a Muse's video (shared with "Send to a friend", forwarded on) leaves the app only as the Muse's branded
    // copy (src/lib/original-video-save.ts has the same rule for the player's own download).
    const sources = await loadFileSources([message.mediaUrl]);
    if (isMuseCopy(sources.get(message.mediaUrl) ?? [], message.createdAt)) return { ok: false, error: "not_saveable" };
  }

  // Counted only once everything else allows it, so refusals don't use anyone's budget.
  if (!(await checkRateLimit("chatMediaDownload", viewerId))) return { ok: false, error: "rate_limited" };

  const head = await headPublicObject(key);
  if (!head) return { ok: false, error: "unavailable" };
  if (!contentTypeMatchesKind(head.contentType, kind)) return { ok: false, error: "not_saveable" };

  const fileName = chatMediaFileName(kind, head.contentType, message.createdAt);
  const url = await presignPublicDownload(key, {
    fileName,
    contentType: head.contentType,
    ttlSeconds: CHAT_MEDIA_DOWNLOAD_LINK_SECONDS,
  });
  return { ok: true, url, fileName, kind };
}
