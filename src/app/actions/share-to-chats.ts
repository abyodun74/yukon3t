"use server";

import { requireVerifiedUser } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { messageSchema, shareToChatsSchema } from "@/lib/validations";
import { checkRateLimit } from "@/lib/rate-limit";
import { moderateChatImage } from "@/lib/moderation";
import { MEDIA_LIMITS, verifyUploadedSize, keyFromPublicUrl } from "@/lib/storage";
import { deleteOwnedUploads } from "@/lib/owned-uploads";
import { checkVideoThumbnail } from "@/lib/video-thumbnail-check";
import { isBlockedEitherWay } from "@/lib/blocks";
import { checkSecretSend } from "@/lib/e2ee/secret-chat";
import { isGiphyUrl } from "@/lib/giphy";
import { afterMessageSent } from "@/lib/after-message-sent";
import { sendToEachChat } from "@/lib/share-to-chats-server";
import { createNonE2eeMessage } from "@/lib/non-e2ee-message";
import {
  checkPrivateChatUpload,
  deleteOwnedChatUploads,
  presignChatModerationUrl,
  privateChatMediaRequired,
  privateKeyShapeRefusal,
} from "@/lib/chat-media-send";
import { shareToChatsResult, uniqueShareTargets } from "@/lib/share-to-chats";
import { canSeeCircle } from "@/lib/circle-visibility";
import { circleShareMessage, isCircleShareable } from "@/lib/circle-share";
import { canViewCollab } from "@/lib/collab-permissions";
import { collabHiddenFromViewer } from "@/lib/collab-visibility-server";
import { collabShareMessage, isCollabShareable } from "@/lib/collab-share";

/**
 * "Send to a friend" from the post share sheet (the post's link) and from sharing in from another app (its text and/or
 * the photo/video just uploaded), to 1-SHARE_MAX_RECIPIENTS of the caller's chats at once. The same message goes to
 * each: the same checks as sendMessage run once on the content (upload ownership and size, the Giphy host, media
 * moderation that refuses; chat text is not scanned), then every destination is checked on its own
 * (sendToEachChat: member, hidden-chat lock, blocks either way, active peer, `messageSend` limit). Nothing shared ever
 * goes into a secret chat, text or not: a secret chat counts as failed (shareTargetRefusal, and createNonE2eeMessage
 * again at the insert). Each copy is a normal message of the caller and gets the usual notifications
 * (afterMessageSent).
 *
 * FormData: `conversationIds` (repeated), `content`, `mediaType`, and the file as `mediaUrl` / `mediaThumbnailUrl`
 * (public bucket) or `mediaKey` / `mediaThumbnailKey` (private chat bucket, CLAUDE.md "Private chat media" Phase 3).
 * Which one is decided here on every call, like sendMessage: while CHAT_MEDIA_PRIVATE=all (and the bucket is set up) a
 * new photo/video/voice note must come as the sender's own chat-bucket keys, otherwise as public URLs; a mismatch is
 * refused as `mode_changed` with `privateMedia` (the current answer) and its uploads deleted. Every destination gets a
 * message pointing at the SAME object (no per-chat copy); deleting goes by key reference count. Answers counts only
 * (`sent`/`failed`), never which chat failed or why; nothing sent is "unavailable" or "rate_limited".
 */
export async function sendToConversations(formData: FormData) {
  const user = await requireVerifiedUser();

  const ids = shareToChatsSchema.safeParse(formData.getAll("conversationIds"));
  const parsed = messageSchema.safeParse({
    content: formData.get("content") ?? "",
    mediaType: formData.get("mediaType") || "NONE",
    mediaUrl: formData.get("mediaUrl") || undefined,
    mediaThumbnailUrl: formData.get("mediaThumbnailUrl") || undefined,
    mediaKey: formData.get("mediaKey") || undefined,
    mediaThumbnailKey: formData.get("mediaThumbnailKey") || undefined,
  });
  if (!ids.success || !parsed.success) {
    return { error: "invalid" as const };
  }
  const targetIds = uniqueShareTargets(ids.data);
  const { content, mediaType, mediaUrl, mediaThumbnailUrl, mediaKey, mediaThumbnailKey } = parsed.data;
  const hasKeys = Boolean(mediaKey || mediaThumbnailKey);
  const keyShape = privateKeyShapeRefusal({ mediaType, mediaUrl, mediaThumbnailUrl, mediaKey, mediaThumbnailKey });
  if (keyShape) {
    await deleteOwnedChatUploads([mediaKey, mediaThumbnailKey], user.id);
    return { error: keyShape };
  }

  if (!(await checkRateLimit("shareToChats", user.id))) {
    return { error: "rate_limited" as const };
  }

  const uploadedUrls = [
    ...(mediaType !== "NONE" && mediaUrl ? [mediaUrl] : []),
    ...(mediaType === "VIDEO" && mediaThumbnailUrl ? [mediaThumbnailUrl] : []),
  ];
  const uploadedKeys = hasKeys ? [mediaKey, ...(mediaType === "VIDEO" ? [mediaThumbnailKey] : [])] : [];
  const cleanupUploads = async () => {
    await deleteOwnedUploads(uploadedUrls, user.id);
    if (uploadedKeys.length > 0) await deleteOwnedChatUploads(uploadedKeys, user.id);
  };

  // Ciphertext-looking text is refused outright: these destinations are written by the server, never encrypted on a
  // device, so it could only be an attempt to hide text from reports and admin review (see checkSecretSend).
  if (checkSecretSend({ secret: false, content })) {
    await cleanupUploads();
    return { error: "invalid" as const };
  }

  // Where the file must be (see the doc comment). Destinations are never secret chats (sendToEachChat refuses them),
  // so the answer is the one for an ordinary chat.
  const isFileMessage = mediaType === "AUDIO" || mediaType === "VIDEO" || mediaType === "IMAGE";
  let privateContentType: string | null = null;
  if (isFileMessage) {
    const mustBePrivate = privateChatMediaRequired(false);
    if (mustBePrivate !== hasKeys) {
      await cleanupUploads();
      return { error: "mode_changed" as const, privateMedia: mustBePrivate };
    }
  }

  if (hasKeys && mediaKey) {
    const kind = mediaType as "AUDIO" | "VIDEO" | "IMAGE";
    const main = await checkPrivateChatUpload({ key: mediaKey, purpose: "chat", mediaType: kind, ownerId: user.id });
    if (!main.ok) {
      await cleanupUploads();
      return { error: main.reason === "invalid" ? ("invalid" as const) : ("too_large" as const) };
    }
    privateContentType = main.contentType;
    if (mediaType === "VIDEO" && mediaThumbnailKey) {
      const thumb = await checkPrivateChatUpload({ key: mediaThumbnailKey, purpose: "chat-thumb", mediaType: "FRAME", ownerId: user.id });
      if (!thumb.ok) {
        await cleanupUploads();
        return { error: thumb.reason === "invalid" ? ("invalid" as const) : ("too_large" as const) };
      }
    }
  } else if (isFileMessage) {
    const key = mediaUrl ? keyFromPublicUrl(mediaUrl) : null;
    const maxBytes =
      mediaType === "AUDIO"
        ? MEDIA_LIMITS["message-audio"]
        : mediaType === "VIDEO"
          ? MEDIA_LIMITS["message-video"]
          : MEDIA_LIMITS["message-image"];
    const ok = key && (await verifyUploadedSize({ key, maxBytes, ownerId: user.id }));
    if (!ok) {
      await cleanupUploads();
      return { error: "too_large" as const };
    }
    // A video's still frame: required, the sender's own upload, size-capped (see video-thumbnail-check.ts).
    if (mediaType === "VIDEO") {
      const thumb = await checkVideoThumbnail(mediaThumbnailUrl, user.id);
      if (thumb === "required") return { error: "frame_required" as const };
      if (thumb !== "ok") {
        await cleanupUploads();
        return { error: thumb === "too_large" ? ("too_large" as const) : ("invalid" as const) };
      }
    }
  } else if (mediaType === "GIF") {
    if (!mediaUrl || !isGiphyUrl(mediaUrl)) {
      return { error: "invalid" as const };
    }
  }

  // Same rule as sendMessage: the text is chat text and is not scanned automatically; only the picture (a photo, or a
  // video's still frame) is checked, against the chat media categories, and a flagged one is refused.
  if (mediaType === "VIDEO" || mediaType === "IMAGE") {
    // A private file through a 5-minute presigned GET (never stored or returned), like sendMessage.
    const privateKey = mediaType === "VIDEO" ? mediaThumbnailKey : mediaKey;
    const imageUrl = privateKey ? await presignChatModerationUrl(privateKey) : mediaType === "VIDEO" ? mediaThumbnailUrl : mediaUrl;
    if (imageUrl && !(await moderateChatImage(imageUrl)).allowed) {
      await cleanupUploads();
      return { error: "moderation" as const };
    }
  }

  const tally = await sendToEachChat({
    userId: user.id,
    targetIds,
    send: async (target) => {
      const created = await createNonE2eeMessage({
        conversationId: target.id,
        senderId: user.id,
        content,
        mediaType,
        mediaUrl: mediaType !== "NONE" ? mediaUrl : undefined,
        mediaThumbnailUrl: mediaType === "VIDEO" ? mediaThumbnailUrl : undefined,
        ...(privateContentType
          ? {
              mediaStorage: "PRIVATE" as const,
              mediaKey,
              mediaThumbnailKey: mediaType === "VIDEO" ? mediaThumbnailKey : undefined,
              mediaContentType: privateContentType,
            }
          : {}),
        moderationStatus: "PUBLISHED",
      });
      if (created.error) return created.error;
      await afterMessageSent({
        user,
        conversationId: target.id,
        memberIds: target.members.map((m) => m.userId),
        secret: false,
        content,
        mediaType,
      });
      return null;
    },
  });

  // Nothing points at a fresh upload that went nowhere: delete it, as sendMessage does on a refusal.
  if (tally.sent === 0) await cleanupUploads();
  return shareToChatsResult(tally);
}

/**
 * Sends a Muse to 1-SHARE_MAX_RECIPIENTS of the caller's chats as the actual VIDEO (a video message that plays in the
 * chat), not a link. Reuses the Muse's already-moderated file, so there is no upload or size check, and no ownership
 * check either, which sendMessage rightly demands of a fresh upload (the file belongs to the Muse's author). The Muse is
 * checked once (published, not an embed, author not blocked either way), every destination on its own (sendToEachChat;
 * a secret chat never takes it). One share is counted, and the author notified once, per
 * send that reached at least one chat, however many chats it reached.
 */
export async function shareMuseToConversations(museId: string, conversationIds: string[]) {
  const user = await requireVerifiedUser();

  const ids = shareToChatsSchema.safeParse(conversationIds);
  if (!ids.success || typeof museId !== "string") {
    return { error: "invalid" as const };
  }
  const targetIds = uniqueShareTargets(ids.data);

  if (!(await checkRateLimit("shareToChats", user.id))) {
    return { error: "rate_limited" as const };
  }

  const muse = await prisma.muse.findUnique({
    where: { id: museId },
    select: {
      authorId: true,
      moderationStatus: true,
      mediaType: true,
      videoUrl: true,
      videoThumbnailUrl: true,
    },
  });
  if (!muse || muse.moderationStatus !== "PUBLISHED") {
    return { error: "not_found" as const };
  }
  // Chat messages have no EMBED media type of their own (see MessageMediaType): a message's mediaUrl always has to be a
  // real file this app hosts, which an EMBED Muse doesn't have.
  if (muse.mediaType === "EMBED" || !muse.videoUrl) {
    return { error: "not_found" as const };
  }
  if (await isBlockedEitherWay(user.id, muse.authorId)) {
    return { error: "not_found" as const };
  }

  const tally = await sendToEachChat({
    userId: user.id,
    targetIds,
    send: async (target) => {
      const created = await createNonE2eeMessage({
        conversationId: target.id,
        senderId: user.id,
        // Empty text is what a plain video message carries.
        content: "",
        mediaType: "VIDEO",
        mediaUrl: muse.videoUrl,
        mediaThumbnailUrl: muse.videoThumbnailUrl,
        // The Muse's own public file, by reference (owner decision: no copy; CLAUDE.md "Private chat media"). Served
        // through the chat-media route like every chat file; the Muse-copy save rules keep matching it by URL.
        mediaStorage: "PUBLIC_REF",
        moderationStatus: "PUBLISHED",
      });
      if (created.error) return created.error;
      await afterMessageSent({
        user,
        conversationId: target.id,
        memberIds: target.members.map((m) => m.userId),
        secret: false,
        content: "",
        mediaType: "VIDEO",
      });
      return null;
    },
  });

  const result = shareToChatsResult(tally);
  if (result.error) return result;

  const [, updated] = await prisma.$transaction([
    prisma.museShare.create({ data: { userId: user.id, museId } }),
    prisma.muse.update({ where: { id: museId }, data: { shareCount: { increment: 1 } } }),
  ]);
  if (muse.authorId !== user.id) {
    await prisma.notification.create({
      data: { recipientId: muse.authorId, actorId: user.id, type: "MUSE_SHARE", museId },
    });
  }
  return { ...result, shareCount: updated.shareCount };
}

/**
 * Shares a Circle to 1-SHARE_MAX_RECIPIENTS of the caller's chats (the long-press / Share sheet on a Circle,
 * circle-share-sheet.tsx). Only a PUBLIC Circle is ever shared (owner decision, see src/lib/circle-share.ts): a PRIVATE
 * one doesn't exist for non-members and is invite-only, so it, a missing one and one the caller can't see all answer
 * the same generic "unavailable" a send that reached no chat answers, before any chat is touched, and nothing about it
 * (name, picture) can be put into a chat by a crafted request. The browser sends ids only; the message is built here
 * (circleShareMessage: the Circle's name and its public link, nothing a non-member can't already see) and is never
 * free text, so there is nothing new to moderate (the name passed moderateText when the Circle was created or
 * renamed). Every destination is checked on its own (sendToEachChat: member, hidden-chat lock, blocks either way,
 * active peer, never a secret chat, `messageSend` per copy) and written only through createNonE2eeMessage, with the
 * usual notifications (afterMessageSent). Answers counts only.
 */
export async function shareCircleToConversations(circleId: string, conversationIds: string[]) {
  const user = await requireVerifiedUser();

  const ids = shareToChatsSchema.safeParse(conversationIds);
  if (!ids.success || typeof circleId !== "string" || !circleId) {
    return { error: "invalid" as const };
  }
  const targetIds = uniqueShareTargets(ids.data);

  if (!(await checkRateLimit("shareToChats", user.id))) {
    return { error: "rate_limited" as const };
  }

  const circle = await prisma.circle.findUnique({
    where: { id: circleId },
    select: {
      name: true,
      slug: true,
      visibility: true,
      members: { where: { userId: user.id }, select: { id: true } },
    },
  });
  if (
    !circle ||
    !canSeeCircle(circle, { isMember: circle.members.length > 0 }) ||
    !isCircleShareable(circle)
  ) {
    return { error: "unavailable" as const };
  }
  const content = circleShareMessage(circle);

  const tally = await sendToEachChat({
    userId: user.id,
    targetIds,
    send: async (target) => {
      const created = await createNonE2eeMessage({
        conversationId: target.id,
        senderId: user.id,
        content,
        mediaType: "NONE",
        moderationStatus: "PUBLISHED",
      });
      if (created.error) return created.error;
      await afterMessageSent({
        user,
        conversationId: target.id,
        memberIds: target.members.map((m) => m.userId),
        secret: false,
        content,
        mediaType: "NONE",
      });
      return null;
    },
  });

  return shareToChatsResult(tally);
}

/**
 * Shares a collab to 1-SHARE_MAX_RECIPIENTS of the caller's chats (the long-press / Share sheet on a collab,
 * collab-share-sheet.tsx), mirroring shareCircleToConversations. Only a PUBLIC, OPEN collab is ever shared (owner
 * decision, see src/lib/collab-share.ts): a PRIVATE one is invite-only, a CLOSED one was ended by its organizer or
 * removed by moderation (the same state), so they, a missing one, one the caller can't see (canViewCollab), one whose
 * author is no longer ACTIVE and one whose author is blocked either way with the caller all answer the same generic
 * "unavailable" a send that reached no chat answers, before any chat is touched. The browser sends ids only; the
 * message is built here (collabShareMessage: the title, already moderated when the collab was created or edited, and
 * its public link; nothing a non-participant can't already see) and is never free text, so there is nothing new to
 * moderate. Every destination is checked on its own (sendToEachChat: member, hidden-chat lock, blocks either way,
 * active peer, never a secret chat, `messageSend` per copy) and written only through createNonE2eeMessage, with the
 * usual notifications (afterMessageSent). Answers counts only.
 */
export async function shareCollabToConversations(collabId: string, conversationIds: string[]) {
  const user = await requireVerifiedUser();

  const ids = shareToChatsSchema.safeParse(conversationIds);
  if (!ids.success || typeof collabId !== "string" || !collabId) {
    return { error: "invalid" as const };
  }
  const targetIds = uniqueShareTargets(ids.data);

  if (!(await checkRateLimit("shareToChats", user.id))) {
    return { error: "rate_limited" as const };
  }

  const collab = await prisma.collabBoardPost.findUnique({
    where: { id: collabId },
    select: {
      id: true,
      title: true,
      visibility: true,
      status: true,
      authorId: true,
      author: { select: { status: true } },
    },
  });
  if (
    !collab ||
    !canViewCollab(collab, false, user, false) ||
    !isCollabShareable(collab) ||
    collab.author.status !== "ACTIVE" ||
    (await collabHiddenFromViewer(collab, user.id))
  ) {
    return { error: "unavailable" as const };
  }
  const content = collabShareMessage(collab);

  const tally = await sendToEachChat({
    userId: user.id,
    targetIds,
    send: async (target) => {
      const created = await createNonE2eeMessage({
        conversationId: target.id,
        senderId: user.id,
        content,
        mediaType: "NONE",
        moderationStatus: "PUBLISHED",
      });
      if (created.error) return created.error;
      await afterMessageSent({
        user,
        conversationId: target.id,
        memberIds: target.members.map((m) => m.userId),
        secret: false,
        content,
        mediaType: "NONE",
      });
      return null;
    },
  });

  return shareToChatsResult(tally);
}
