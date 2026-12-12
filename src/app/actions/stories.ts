"use server";

import { revalidatePath } from "next/cache";
import { bestEffort } from "@/lib/best-effort";
import { requireVerifiedUser, requireVerifiedViewer } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { findDirectConversationId } from "@/lib/direct-conversation";
import { storySchema, messageSchema, shareToChatsSchema } from "@/lib/validations";
import { checkRateLimit } from "@/lib/rate-limit";
import { csamMediaChecks } from "@/lib/moderation";
import { decideMediaModeration } from "@/lib/media-moderation-hold";
import { MEDIA_LIMITS, STORY_LIFETIME_MS, verifyUploadedSize, keyFromPublicUrl, storyVideoOverCap } from "@/lib/storage";
import { deleteOwnedUploads } from "@/lib/owned-uploads";
import { checkVideoThumbnail } from "@/lib/video-thumbnail-check";
import { probeStoredVideoSeconds } from "@/lib/video-duration-server";
import { deleteMediaIfUnreferenced } from "@/lib/media-cleanup";
import { isEmojiOnly } from "@/lib/emoji";
import { isBlockedEitherWay } from "@/lib/blocks";
import { isSecretChat, withoutSecretChats } from "@/lib/e2ee/secret-chat";
import { createNonE2eeMessage } from "@/lib/non-e2ee-message";
import { afterMessageSent } from "@/lib/after-message-sent";
import { notifySubscribers } from "@/lib/notify-subscribers";
import { notifyBadgeChange } from "@/lib/realtime-server";
import type { NotificationType } from "@/generated/prisma/client";
import { parseVideoEmbedUrl, type EmbedProvider } from "@/lib/video-embed";
import { captureError } from "@/lib/error-tracking";
import { sendToEachChat } from "@/lib/share-to-chats-server";
import { shareToChatsResult, uniqueShareTargets } from "@/lib/share-to-chats";
import { getBlockedEitherWayIds } from "@/lib/blocks";
import { STORY_TRAY_AUTHOR_WHERE } from "@/lib/profile-access";
import { loadViewableStory } from "@/lib/profile-access-server";
import { collabChatVisibleWhere } from "@/lib/collab-visibility";
import { loadStoryLikersForAuthor, storyLikeStateForViewer } from "@/lib/story-likes-server";
import { mergeViewersWithLikers } from "@/lib/story-likes";
import { parseClientRequestId } from "@/lib/client-request-id";
import { isUniqueConstraintError } from "@/lib/prisma-errors";

/**
 * Groups active stories from the caller's accepted connections (plus their
 * own, if any) into one row per author, for the /home story tray — same
 * accepted-connection-ids shape already used by createGroupChat/replyToStory.
 * Sort: caller's own row first, then any author with an unseen story
 * (most-recently-posted first), then fully-seen authors.
 */
export async function getConnectionsStories() {
  const user = await requireVerifiedViewer();

  const connections = await prisma.connection.findMany({
    where: {
      status: "ACCEPTED",
      OR: [{ requesterId: user.id }, { targetId: user.id }],
    },
    select: { requesterId: true, targetId: true },
  });
  const blockedIds = await getBlockedEitherWayIds(user.id);
  const connectionIds = connections
    .map((c) => (c.requesterId === user.id ? c.targetId : c.requesterId))
    .filter((id) => !blockedIds.has(id));

  // The caller's own, plus connections' whose Stories the profile rule lets them see (profile-access.ts: ACTIVE,
  // named, not an admin, not HIDDEN; blocked either way already dropped above). The same rule every Story action
  // below re-checks through loadViewableStory.
  const stories = await prisma.story.findMany({
    where: {
      expiresAt: { gt: new Date() },
      OR: [
        { authorId: user.id },
        ...(connectionIds.length ? [{ authorId: { in: connectionIds }, author: STORY_TRAY_AUTHOR_WHERE }] : []),
      ],
    },
    orderBy: { createdAt: "asc" },
    include: {
      author: { select: { id: true, name: true, avatarUrl: true } },
      views: { where: { viewerId: user.id }, select: { id: true } },
      _count: { select: { views: true } },
    },
  });

  const byAuthor = new Map<
    string,
    {
      authorId: string;
      authorName: string;
      authorAvatarUrl: string | null;
      isMe: boolean;
      hasUnseen: boolean;
      latestAt: Date;
      stories: {
        id: string;
        mediaType: "IMAGE" | "VIDEO" | "EMBED";
        mediaUrl: string | null;
        mediaThumbnailUrl: string | null;
        audioUrl: string | null;
        embedProvider: EmbedProvider | null;
        embedId: string | null;
        caption: string | null;
        createdAt: Date;
        viewCount: number;
        sharedPostId: string | null;
      }[];
    }
  >();

  for (const story of stories) {
    const isMe = story.authorId === user.id;
    let group = byAuthor.get(story.authorId);
    if (!group) {
      group = {
        authorId: story.author.id,
        authorName: story.author.name ?? "Unknown",
        authorAvatarUrl: story.author.avatarUrl,
        isMe,
        hasUnseen: false,
        latestAt: story.createdAt,
        stories: [],
      };
      byAuthor.set(story.authorId, group);
    }
    // The author never counts their own story as "unseen" — viewStory
    // never records a self-view either, so this must be checked explicitly.
    if (!isMe && story.views.length === 0) group.hasUnseen = true;
    if (story.createdAt > group.latestAt) group.latestAt = story.createdAt;
    group.stories.push({
      id: story.id,
      mediaType: story.mediaType,
      mediaUrl: story.mediaUrl,
      mediaThumbnailUrl: story.mediaThumbnailUrl,
      audioUrl: story.audioUrl,
      embedProvider: story.embedProvider,
      embedId: story.embedId,
      caption: story.caption,
      createdAt: story.createdAt,
      viewCount: story._count.views,
      sharedPostId: story.sharedPostId,
    });
  }

  const groups = [...byAuthor.values()].sort((a, b) => {
    if (a.isMe !== b.isMe) return a.isMe ? -1 : 1;
    if (a.hasUnseen !== b.hasUnseen) return a.hasUnseen ? -1 : 1;
    return b.latestAt.getTime() - a.latestAt.getTime();
  });

  return { groups };
}

/** The Story this author already created for `clientRequestId`, if any. */
async function storyForRequest(authorId: string, clientRequestId: string) {
  return prisma.story.findUnique({
    where: { authorId_clientRequestId: { authorId, clientRequestId } },
    select: { id: true },
  });
}

/**
 * Creates a Story for POST /api/stories (story-upload-modal, share-in). Idempotent on `clientRequestId` (one per item,
 * the same for every retry of it): a key that already has a Story answers success with that Story's id before anything
 * else runs (no checks, no upload deletion, no second notification), so a retry after a lost answer never doubles it.
 * An answer of `server_error` means nothing was stored and the uploads are KEPT, so the same key can be sent again.
 */
export async function createStory(formData: FormData) {
  const user = await requireVerifiedUser();

  const clientRequestId = parseClientRequestId(formData.get("clientRequestId"));
  if (clientRequestId) {
    const existing = await storyForRequest(user.id, clientRequestId);
    if (existing) return { error: null, storyId: existing.id };
  }

  const parsed = storySchema.safeParse({
    mediaType: formData.get("mediaType"),
    mediaUrl: formData.get("mediaUrl") || undefined,
    mediaThumbnailUrl: formData.get("mediaThumbnailUrl") || undefined,
    embedUrl: formData.get("embedUrl") || undefined,
    caption: formData.get("caption") || undefined,
    videoDurationSeconds: formData.get("videoDurationSeconds") || undefined,
  });
  if (!parsed.success) {
    return { error: "invalid" as const };
  }
  const { mediaType, mediaUrl, mediaThumbnailUrl, embedUrl, caption, videoDurationSeconds } = parsed.data;

  // EMBED carries no upload of ours at all — a link another app shared
  // (Instagram/TikTok/etc. only handing over a link, no real file; see
  // ShareReceiverPlugin.java) resolved into the source platform's own
  // player instead. Nothing of ours to check: the caption isn't checked
  // before it appears (reviewed only if reported).
  if (mediaType === "EMBED") {
    const embed = embedUrl ? parseVideoEmbedUrl(embedUrl) : null;
    if (!embed) {
      return { error: "invalid" as const };
    }
    let story;
    try {
      story = await prisma.story.create({
        data: {
          authorId: user.id,
          mediaType: "EMBED",
          embedProvider: embed.provider,
          embedId: embed.id,
          caption: caption || undefined,
          expiresAt: new Date(Date.now() + STORY_LIFETIME_MS),
          clientRequestId,
        },
      });
    } catch (err) {
      // A concurrent try of the same submission won the (authorId, clientRequestId) unique: that one is the Story.
      if (clientRequestId && isUniqueConstraintError(err)) {
        const existing = await storyForRequest(user.id, clientRequestId);
        if (existing) return { error: null, storyId: existing.id };
      }
      console.error("[createStory] failed to create embed story row", err);
      await captureError(err, { action: "createStory", mediaType: "EMBED", userId: user.id });
      return { error: "server_error" as const };
    }
    await bestEffort("createStory", () => notifySubscribers(user.id, "SUBSCRIPTION_STORY", { storyId: story.id }), { userId: user.id });
    await bestEffort("createStory", () => {
      revalidatePath(`/u/${user.id}`);
      revalidatePath("/home");
    });
    return { error: null, storyId: story.id };
  }

  const uploadedUrls = [mediaUrl!, ...(mediaType === "VIDEO" && mediaThumbnailUrl ? [mediaThumbnailUrl] : [])];
  const cleanupUploads = () => deleteOwnedUploads(uploadedUrls, user.id);

  const key = keyFromPublicUrl(mediaUrl!);
  const maxBytes = mediaType === "IMAGE" ? MEDIA_LIMITS["story-image"] : MEDIA_LIMITS["story-video"];
  const sizeOk = key && (await verifyUploadedSize({ key, maxBytes, ownerId: user.id }));
  if (!sizeOk) {
    await cleanupUploads();
    return { error: "too_large" as const };
  }
  // A video story's still frame: required, the author's own upload, size-capped (see video-thumbnail-check.ts).
  if (mediaType === "VIDEO") {
    const thumb = await checkVideoThumbnail(mediaThumbnailUrl, user.id);
    if (thumb === "required") return { error: "frame_required" as const };
    if (thumb !== "ok") {
      await cleanupUploads();
      return { error: thumb === "too_large" ? ("too_large" as const) : ("invalid" as const) };
    }
  }

  // A video's length, as measured from the stored file's MP4/MOV container (probeStoredVideoSeconds), not as the
  // phone reported it: the composer and share-target refuse a known length over MAX_STORY_VIDEO_SECONDS, but let a
  // video through when the phone couldn't read it, and a client value is only a hint. The measured length decides;
  // the phone's is used only when the file can't be measured (a WebM, which has no such header, R2 slow or
  // unreachable). Over the cap either way: refused with the composer's own code ("videoTooLong") and the upload
  // removed. Unknown both ways: accepted, as before (a Story video is still size-capped above). Kept on the Story
  // for a later repost to Feed/Muse, which routes the video scan on it (src/lib/story-reshare.ts).
  const storedDurationSeconds =
    mediaType === "VIDEO" ? ((await probeStoredVideoSeconds(mediaUrl)) ?? videoDurationSeconds ?? undefined) : undefined;
  if (storyVideoOverCap(storedDurationSeconds)) {
    await cleanupUploads();
    return { error: "videoTooLong" as const };
  }

  // The only automatic check: the photo / video still frame for child sexual abuse material (`sexual/minors`),
  // refused and the upload deleted. The caption isn't checked; an API failure is not a flag.
  const decision = decideMediaModeration(
    await csamMediaChecks({
      imageUrls: mediaType === "IMAGE" ? [mediaUrl!] : [],
      thumbnailUrl: mediaType === "VIDEO" ? mediaThumbnailUrl : undefined,
    }),
  );
  if (decision.kind === "reject") {
    await cleanupUploads();
    return { error: "moderation" as const };
  }

  let story;
  try {
    story = await prisma.story.create({
      data: {
        authorId: user.id,
        mediaType,
        mediaUrl,
        mediaThumbnailUrl: mediaType === "VIDEO" ? mediaThumbnailUrl : undefined,
        // Kept for a later repost to Feed/Muse (actions/story-reshare.ts), which routes the video scan on it.
        videoDurationSeconds: mediaType === "VIDEO" ? storedDurationSeconds : undefined,
        caption: caption || undefined,
        expiresAt: new Date(Date.now() + STORY_LIFETIME_MS),
        clientRequestId,
      },
    });
  } catch (err) {
    // A concurrent try of the same submission won the (authorId, clientRequestId) unique: that one is the Story and it
    // uses these very uploads, so they are not touched.
    if (clientRequestId && isUniqueConstraintError(err)) {
      const existing = await storyForRequest(user.id, clientRequestId);
      if (existing) return { error: null, storyId: existing.id };
    }
    // The upload already succeeded by this point (media is sitting in R2). Surface the failed write as its own distinct
    // error, and KEEP the uploads: the client retries this same request (same key) and would otherwise find its
    // media deleted. Uploads no retry ever uses are removed by the upload sweep.
    console.error("[createStory] failed to create story row after successful upload", err);
    await captureError(err, { action: "createStory", userId: user.id });
    return { error: "server_error" as const };
  }

  // Reaches every accepted connection already, not just declared
  // subscribers — accepting a connection request auto-subscribes both
  // sides (see respondToConnectionRequest in actions/connections.ts), and
  // this fires unconditionally regardless of visibility (stories have none;
  // they're always connections-only via getStoriesForTray's own query), so
  // there's no separate connections-only case to add here the way
  // createPost's CONNECTIONS_ONLY branch needs.
  await bestEffort("createStory", () => notifySubscribers(user.id, "SUBSCRIPTION_STORY", { storyId: story.id }), { userId: user.id });

  // /home's story tray (the "Your story" ring + its "add more" badge, see
  // story-tray.tsx) reads hasStories off this same data — without this,
  // that tray only picks up a freshly-posted story via the client's own
  // router.refresh() in this browser tab right now, not for a reload, a new
  // tab, or the native app's WebView navigating there fresh.
  await bestEffort("createStory", () => {
    revalidatePath(`/u/${user.id}`);
    revalidatePath("/home");
  });
  return { error: null, storyId: story.id };
}

/** Author or admin: removes a story before its natural 24h expiry. */
export async function deleteStory(id: string) {
  const user = await requireVerifiedUser();

  const story = await prisma.story.findUnique({ where: { id } });
  if (!story) {
    return { error: "not_found" as const };
  }
  if (story.authorId !== user.id && !user.isAdmin) {
    return { error: "forbidden" as const };
  }

  await prisma.story.delete({ where: { id } });
  // A Story can share its file with the post/Muse it came from — only delete it once nothing else uses it.
  // A Muse's sound track (Story.audioUrl, shareMuseToStory) is the Muse's own file too.
  await deleteMediaIfUnreferenced([story.mediaUrl, story.mediaThumbnailUrl, story.audioUrl]);

  revalidatePath(`/u/${story.authorId}`);
  revalidatePath("/home");
  return { error: null };
}

/** Bell rows a story's author gets about it (story-likes-server.ts, createStoryComment, actions/screenshot.ts). */
const AUTHOR_STORY_NOTIFICATION_TYPES = ["STORY_LIKE", "STORY_COMMENT", "SCREENSHOT_TAKEN"] satisfies NotificationType[];

/**
 * Records that the caller watched a story — a no-op (not an error) for the
 * author's own story, same reasoning a like/RSVP wouldn't count from its
 * own author: "who's viewed my story" should never include yourself. Only a
 * story the caller may see (loadViewableStory), so nobody can add themselves
 * to the viewer list of a story that isn't shown to them.
 */
export async function viewStory(storyId: string) {
  const user = await requireVerifiedUser();

  const story = await loadViewableStory(user.id, storyId);
  if (!story) {
    return { error: "not_found" as const };
  }
  if (story.authorId === user.id) {
    // No view row for the author, but opening the story is what its author-facing rows are about: the likes,
    // comments and screenshot notices on THIS story (AUTHOR_STORY_NOTIFICATION_TYPES) clear, the author's only.
    const read = await prisma.notification.updateMany({
      where: { recipientId: user.id, storyId: story.id, type: { in: AUTHOR_STORY_NOTIFICATION_TYPES }, readAt: null },
      data: { readAt: new Date() },
    });
    if (read.count > 0) await notifyBadgeChange(user.id);
    return { error: null };
  }

  await prisma.storyView.upsert({
    where: { storyId_viewerId: { storyId: story.id, viewerId: user.id } },
    create: { storyId: story.id, viewerId: user.id },
    update: {},
  });

  // Viewed is read: the caller's "<name> added a new story" bell row(s) for THIS story (SUBSCRIPTION_STORY, one per
  // story, notifySubscribers) clear here, however the story was reached (the Home tray, the profile ring, swiping on
  // from another person's stories, the row itself). An author's other stories keep their own rows until each of them is
  // viewed too, so several stories posted at once stop counting only once the last of them has been seen. The bell
  // badge refetches in every open tab/app of the caller's.
  const read = await prisma.notification.updateMany({
    where: { recipientId: user.id, storyId: story.id, type: "SUBSCRIPTION_STORY", readAt: null },
    data: { readAt: new Date() },
  });
  if (read.count > 0) await notifyBadgeChange(user.id);

  return { error: null };
}

// Same "cap it, don't build full pagination yet" tradeoff as
// getPostLikers/getPostComments' own limits — a viral story only ever
// shows its most recent VIEWERS_LIMIT viewers to its author, rather than
// an unbounded fetch growing with view count.
const STORY_VIEWERS_LIMIT = 200;

/**
 * Author-only: who has seen this story so far, what they reacted with (if anything) and whether they liked it, plus
 * the like count. Likes are shown to nobody else (src/lib/story-likes.ts); anyone who liked without a recorded view
 * is listed as a viewer too, and likers blocked either way with the author are left out of both.
 */
export async function getStoryViewers(storyId: string) {
  const user = await requireVerifiedUser();

  const story =
    typeof storyId === "string" && storyId
      ? await prisma.story.findUnique({ where: { id: storyId }, select: { authorId: true } })
      : null;
  if (!story || story.authorId !== user.id) {
    return { viewers: [], totalCount: 0, likeCount: 0 };
  }

  const [views, totalCount, likes] = await Promise.all([
    prisma.storyView.findMany({
      where: { storyId },
      orderBy: { viewedAt: "desc" },
      take: STORY_VIEWERS_LIMIT,
      include: { viewer: { select: { id: true, name: true } } },
    }),
    prisma.storyView.count({ where: { storyId } }),
    loadStoryLikersForAuthor(storyId, user.id),
  ]);
  // Scoped to just the (already-capped) returned viewers, not every reaction
  // on the story — same reasoning as capping views above.
  const reactions = await prisma.storyReaction.findMany({
    where: { storyId, userId: { in: views.map((v) => v.viewerId) } },
    select: { userId: true, emoji: true },
  });
  const reactionByViewerId = new Map(reactions.map((r) => [r.userId, r.emoji]));

  const viewers = mergeViewersWithLikers(
    views.map((v) => ({
      id: v.viewer.id,
      name: v.viewer.name ?? "Unknown",
      viewedAt: v.viewedAt,
      reaction: reactionByViewerId.get(v.viewer.id) ?? null,
    })),
    likes.likers,
    (liker) => ({ id: liker.id, name: liker.name, viewedAt: liker.likedAt, reaction: null }),
  );

  return { viewers, totalCount, likeCount: likes.count };
}

/** Emoji counts for a story plus the caller's own reaction — visible to anyone who can see the story, unlike getStoryViewers' per-person breakdown. */
async function reactionSummary(storyId: string, viewerId: string) {
  const reactions = await prisma.storyReaction.findMany({
    where: { storyId },
    select: { emoji: true, userId: true },
  });

  const counts = new Map<string, number>();
  let mine: string | null = null;
  for (const r of reactions) {
    counts.set(r.emoji, (counts.get(r.emoji) ?? 0) + 1);
    if (r.userId === viewerId) mine = r.emoji;
  }

  return { summary: [...counts.entries()].map(([emoji, count]) => ({ emoji, count })), mine };
}

/**
 * A story's emoji counts and the caller's own reaction, plus its heart (src/lib/story-likes.ts): the caller's own
 * like, and the like count only when the caller is the author (null for everyone else).
 */
export async function getStoryReactionSummary(storyId: string) {
  const user = await requireVerifiedViewer();
  const story = await loadViewableStory(user.id, storyId);
  if (!story) {
    return { error: "not_found" as const, summary: [], mine: null, liked: false, likeCount: null };
  }
  const [result, likeState] = await Promise.all([
    reactionSummary(story.id, user.id),
    storyLikeStateForViewer(user.id, story),
  ]);
  return { error: null, ...result, ...likeState };
}

/**
 * Toggles the caller's reaction on a story: picking the emoji they already
 * reacted with removes it, picking a different one replaces it — same
 * one-active-reaction-per-user shape as toggleMessageReaction.
 */
export async function toggleStoryReaction(storyId: string, emoji: string) {
  const user = await requireVerifiedUser();

  if (!isEmojiOnly(emoji, 1)) {
    return { error: "invalid" as const };
  }

  if (!(await loadViewableStory(user.id, storyId))) {
    return { error: "not_found" as const };
  }

  const existing = await prisma.storyReaction.findUnique({
    where: { storyId_userId: { storyId, userId: user.id } },
  });

  if (existing?.emoji === emoji) {
    await prisma.storyReaction.delete({ where: { id: existing.id } });
  } else {
    await prisma.storyReaction.upsert({
      where: { storyId_userId: { storyId, userId: user.id } },
      create: { storyId, userId: user.id, emoji },
      update: { emoji },
    });
  }

  const result = await reactionSummary(storyId, user.id);
  return { error: null, ...result };
}

/**
 * Replies to a story as a DM to its author, reusing the app's existing
 * connection-gated messaging model rather than introducing a new
 * message-request flow for strangers: a 1:1 Conversation is only ever
 * missing here if there's no accepted connection either (see
 * respondToConnection, which always creates one the moment a connection is
 * accepted), so "not connected" and "no conversation" collapse to the same
 * outcome.
 */
export async function replyToStory(storyId: string, formData: FormData) {
  const user = await requireVerifiedUser();

  if (typeof storyId === "string" && storyId) {
    const raw = await prisma.story.findUnique({ where: { id: storyId }, select: { authorId: true } });
    // Kept as its own answer: the reply sheet tells the user they can't message this person.
    if (raw && raw.authorId !== user.id && (await isBlockedEitherWay(user.id, raw.authorId))) {
      return { error: "blocked" as const };
    }
  }
  const story = await loadViewableStory(user.id, storyId);
  if (!story) {
    return { error: "not_found" as const };
  }
  if (story.authorId === user.id) {
    return { error: "forbidden" as const };
  }

  // The genuine 1:1 with the author (the shared helper), never a group chat the two share.
  const directId = await findDirectConversationId(user.id, story.authorId);
  const conversation = directId
    ? await prisma.conversation.findUnique({
        where: { id: directId },
        select: { id: true, isGroup: true, members: { select: { userId: true, e2eeEnabledAt: true } } },
      })
    : null;
  if (!conversation) {
    return { error: "not_connected" as const };
  }
  // This writes the reply as readable text straight into the DM. In a secret
  // chat (end-to-end encrypted) that would put plaintext into a thread both
  // people believe is encrypted, and the server can't encrypt it for them —
  // so it's declined there; they can send the reply from the chat itself.
  if (isSecretChat(conversation)) {
    return { error: "secret_chat" as const };
  }

  const allowed = await checkRateLimit("messageSend", user.id);
  if (!allowed) {
    return { error: "rate_limited" as const };
  }

  const parsed = messageSchema.safeParse({
    conversationId: conversation.id,
    content: formData.get("content"),
  });
  if (!parsed.success || !parsed.data.content) {
    return { error: "invalid" as const };
  }

  // A reply is a chat message, and chat text is not scanned automatically (it can be reported like any message).
  // Checked again at the insert (createNonE2eeMessage): the chat may have become secret since it was read above.
  const created = await createNonE2eeMessage({
    conversationId: conversation.id,
    senderId: user.id,
    content: parsed.data.content,
    moderationStatus: "PUBLISHED",
    storyId: story.id,
  });
  if (created.error) {
    return { error: "secret_chat" as const };
  }

  // The reply is a normal message of the caller's: the same notifications as sendMessage (afterMessageSent: push and
  // FCM worded "Replied to your story: ..." in the author's language, the MESSAGE bell row that opening the chat
  // clears, badges and the thread's realtime signal, a generic push if the author hides this DM). It used to send only
  // its own push, so the author's open chat, inbox and badges never learned the reply had arrived.
  await afterMessageSent({
    user,
    conversationId: conversation.id,
    memberIds: conversation.members.map((m) => m.userId),
    secret: false,
    content: parsed.data.content,
    mediaType: "NONE",
    storyReply: true,
  });
  return { error: null, conversationId: conversation.id };
}

/**
 * Every conversation (DM or group) the caller belongs to, as share targets
 * for shareStoryToConversations below — same shape MultiSelect's options
 * expect. A DM's label is the other member's name; a group's is its name.
 * Excludes a DM with someone now blocked either way or whose account isn't
 * active (shareTargetRefusal would refuse the send), and, like every
 * share picker, hidden chats and secret chats (a share never goes into one).
 */
export async function getShareableConversations() {
  const user = await requireVerifiedUser();

  const rows = await prisma.conversation.findMany({
    // Never a collab's group chat hidden from the caller by a block with the collab's author.
    where: { members: { some: { userId: user.id, hiddenAt: null } }, ...collabChatVisibleWhere(user.id) },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      isGroup: true,
      name: true,
      members: {
        select: {
          userId: true,
          e2eeEnabledAt: true,
          user: { select: { id: true, name: true, username: true, status: true } },
        },
      },
    },
  });
  const conversations = withoutSecretChats(rows);
  // One query for every DM, not one per DM (a member with many chats waited on each before the sheet showed anything).
  const blockedIds = await getBlockedEitherWayIds(user.id);

  const targets: { value: string; label: string; username: string | null }[] = [];
  for (const conv of conversations) {
    if (conv.isGroup) {
      targets.push({ value: conv.id, label: conv.name ?? "Group", username: null });
      continue;
    }
    const other = conv.members.find((m) => m.userId !== user.id)?.user;
    if (!other) continue;
    // The same peers the send refuses (shareTargetRefusal): never offered, so a pick can't always fail.
    if (blockedIds.has(other.id) || other.status !== "ACTIVE") continue;
    targets.push({ value: conv.id, label: other.name ?? "Unknown", username: other.username ?? null });
  }
  return { conversations: targets };
}

/**
 * Fetches one story for the "open the actual story" tap target on a shared-
 * story message in chat-thread.tsx — that preview only ever stored a static
 * thumbnail + caption on the Message row itself (a snapshot at share time),
 * with no way to see the story full-screen the way the story tray shows it
 * (reactions, viewer's own quick-react bar, etc.). Same visibility rule as
 * every other story read here: still unexpired, and not blocked either way
 * with the author — a forwarded message can otherwise outlive the sender's
 * own connection to whoever it reached. Plus the author's profile rule
 * (loadViewableStory), so a friends-only author's story stays with their
 * connections even when a copy of the link reaches someone else.
 */
export async function getStory(storyId: string) {
  const user = await requireVerifiedViewer();

  const viewable = await loadViewableStory(user.id, storyId);
  const story = viewable
    ? await prisma.story.findUnique({
        where: { id: viewable.id },
        include: {
          author: { select: { id: true, name: true, avatarUrl: true } },
          _count: { select: { views: true } },
        },
      })
    : null;
  if (!story) {
    return { error: "not_found" as const, story: null };
  }

  return {
    error: null,
    story: {
      id: story.id,
      mediaType: story.mediaType,
      mediaUrl: story.mediaUrl,
      mediaThumbnailUrl: story.mediaThumbnailUrl,
      audioUrl: story.audioUrl,
      embedProvider: story.embedProvider,
      embedId: story.embedId,
      caption: story.caption,
      createdAt: story.createdAt,
      viewCount: story._count.views,
      sharedPostId: story.sharedPostId,
    },
    authorId: story.author.id,
    authorName: story.author.name ?? "Unknown",
    authorAvatarUrl: story.author.avatarUrl,
    isOwner: story.authorId === user.id,
  };
}

/**
 * Shares a story into 1-SHARE_MAX_RECIPIENTS of the caller's own conversations at once (unlike replyToStory, which
 * always targets a DM with the story's author): the story-viewer's own "Share" action. Reuses Message.storyId, the
 * exact same field replyToStory sets, so each recipient sees the same inline story preview in chat-thread.tsx. The
 * story is checked once (unexpired, author not blocked either way); every destination on its own (sendToEachChat:
 * member, hidden-chat lock, blocks either way, active peer, `messageSend` per copy; never a secret chat). The copy
 * carries no text of the sharer's. Each copy is a normal message of the caller and gets the usual notifications
 * (afterMessageSent: push, bell row, badges and the thread's realtime signal), the same as a shared post or Muse;
 * without them the recipient's open chat, inbox and badges never learned the story had arrived. Answers counts only.
 */
/** A shared story's message text: the inbox preview and the push body (the bubble shows its own story chip). */
const STORY_SHARE_CONTENT = "Shared a story";

export async function shareStoryToConversations(storyId: string, conversationIds: string[]) {
  const user = await requireVerifiedUser();

  const ids = shareToChatsSchema.safeParse(conversationIds);
  if (!ids.success || typeof storyId !== "string") {
    return { error: "invalid" as const };
  }
  const targetIds = uniqueShareTargets(ids.data);

  if (!(await checkRateLimit("shareToChats", user.id))) {
    return { error: "rate_limited" as const };
  }

  const story = await loadViewableStory(user.id, storyId);
  if (!story) {
    return { error: "not_found" as const };
  }

  const tally = await sendToEachChat({
    userId: user.id,
    targetIds,
    send: async (target) => {
      const created = await createNonE2eeMessage({
        conversationId: target.id,
        senderId: user.id,
        content: STORY_SHARE_CONTENT,
        storyId: story.id,
        isForwardedStory: true,
      });
      if (created.error) return created.error;
      await afterMessageSent({
        user,
        conversationId: target.id,
        memberIds: target.members.map((m) => m.userId),
        secret: false,
        content: STORY_SHARE_CONTENT,
        mediaType: "NONE",
      });
      return null;
    },
  });
  return shareToChatsResult(tally);
}

const STORY_COMMENTS_LIMIT = 50;

/**
 * A story's public comment thread — distinct from replyToStory above, which
 * is a private DM and never lands here. Same access check as every other
 * story action here (loadViewableStory: unexpired, no block either way, and
 * the author's profile rule — PUBLIC to anyone, CONNECTIONS_ONLY to accepted
 * connections, never a HIDDEN, inactive or admin account): an id alone grants
 * nothing.
 */
export async function getStoryComments(storyId: string) {
  const user = await requireVerifiedViewer();

  const story = await loadViewableStory(user.id, storyId);
  if (!story) {
    return { error: "not_found" as const, comments: [] };
  }

  const comments = await prisma.storyComment.findMany({
    where: { storyId: story.id, moderationStatus: "PUBLISHED" },
    orderBy: { createdAt: "asc" },
    take: STORY_COMMENTS_LIMIT,
    include: { author: { select: { id: true, name: true, avatarUrl: true } } },
  });

  return { error: null, comments };
}

export async function createStoryComment(storyId: string, formData: FormData) {
  const user = await requireVerifiedUser();

  const allowed = await checkRateLimit("comment", user.id);
  if (!allowed) {
    return { error: "rate_limited" as const };
  }

  const story = await loadViewableStory(user.id, storyId);
  if (!story) {
    return { error: "not_found" as const };
  }

  const content = String(formData.get("content") ?? "").trim();
  if (!content || content.length > 1000) {
    return { error: "invalid" as const };
  }

  const comment = await prisma.storyComment.create({
    data: {
      storyId: story.id,
      authorId: user.id,
      content,
      moderationStatus: "PUBLISHED",
    },
    include: { author: { select: { id: true, name: true, avatarUrl: true } } },
  });

  if (story.authorId !== user.id) {
    await prisma.notification.create({
      data: {
        recipientId: story.authorId,
        actorId: user.id,
        type: "STORY_COMMENT",
        storyId: story.id,
      },
    });
  }

  return { error: null, comment };
}

/** Author of the comment, the story's own author, or an admin can remove a story comment — same three-way authorization shape as deleteMessageForEveryone/deleteComment. */
export async function deleteStoryComment(commentId: string) {
  const user = await requireVerifiedUser();

  const comment = await prisma.storyComment.findUnique({
    where: { id: commentId },
    include: { story: { select: { authorId: true } } },
  });
  if (!comment) {
    return { error: "not_found" as const };
  }
  if (comment.authorId !== user.id && comment.story.authorId !== user.id && !user.isAdmin) {
    return { error: "forbidden" as const };
  }

  // deleteMany: a doubled delete (two taps, two tabs) answers not_found instead of throwing on the missing row.
  const { count } = await prisma.storyComment.deleteMany({ where: { id: commentId } });
  if (count === 0) {
    return { error: "not_found" as const };
  }
  return { error: null };
}
