"use server";

import { revalidatePath } from "next/cache";
import { requireVerifiedUser, requireVerifiedViewer } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { museSchema } from "@/lib/validations";
import { checkRateLimit } from "@/lib/rate-limit";
import { moderateMediaChecks, moderateText } from "@/lib/moderation";
import {
  decideMediaModeration,
  MEDIA_HOLD_PERFORMED_BY,
  MEDIA_REJECT_PERFORMED_BY,
  mediaRejectAuditReason,
  museMediaHoldAuditReason,
} from "@/lib/media-moderation-hold";
import {
  MEDIA_LIMITS,
  HIVE_VIDEO_MODERATION_MAX_SECONDS,
  MAX_STORY_VIDEO_SECONDS,
  STORY_LIFETIME_MS,
  verifyUploadedSize,
  keyFromPublicUrl,
} from "@/lib/storage";
import { deleteOwnedUploads } from "@/lib/owned-uploads";
import { isStreamConfigured, createStreamCopy } from "@/lib/cloudflare-stream";
import { isEmojiOnly } from "@/lib/emoji";
import { deleteMediaIfUnreferenced } from "@/lib/media-cleanup";
import { getBlockedEitherWayIds, isBlockedEitherWay } from "@/lib/blocks";
import { getVisiblePostsWhere } from "@/lib/post-visibility";
import { pushActivityNotification } from "@/lib/notify-push";
import { notifySubscribers } from "@/lib/notify-subscribers";
import { publishEvent } from "@/lib/realtime-server";
import { REALTIME_CHANNELS } from "@/lib/realtime-channels";
import { isUniqueConstraintError } from "@/lib/prisma-errors";
import { parseVideoEmbedUrl } from "@/lib/video-embed";
import { captureError } from "@/lib/error-tracking";
import { museFileRefusal } from "@/lib/muse-download";
import { inheritedFileRefusal } from "@/lib/video-file-rules";
import { fileUploader, loadFileSources } from "@/lib/video-file-rules-server";
import { isRotationCursor, loadRotatedPage, orderByIds } from "@/lib/feed-rotation";
import { museRotationSource } from "@/lib/feed-rotation-sources";
import { getFeedOrder } from "@/lib/feed-order-server";
import {
  inheritGroupLikers,
  isGroupLiker,
  likeGroupForNewMember,
  likeVisibleMembers,
  lockLikeGroup,
  recomputeLikeGroup,
  recomputeLikeGroups,
  unlikeGroup,
} from "@/lib/like-groups";

/**
 * Creates a new short-form public Muse video. Modeled closely on createStory
 * (src/app/actions/stories.ts) rather than createPost — no device step-up
 * gate and no Circle/channel checks, since a Muse is always public and
 * outside the Circle system. Every Muse is capped at
 * MAX_MUSE_VIDEO_DURATION_SECONDS (5 minutes), which is well past Hive's own
 * HIVE_VIDEO_MODERATION_MAX_SECONDS scan limit — a Muse over that limit
 * takes the same long-form-review fork as createPost (see
 * videoNeedsManualReview below), publishing FLAGGED and pending until the
 * moderate-long-videos cron clears it. A Muse at or under the Hive limit is
 * unaffected: still picked up by moderate-videos' short-form Hive scan alone.
 */
export async function createMuse(formData: FormData) {
  const user = await requireVerifiedUser();

  const allowed = await checkRateLimit("postCreate", user.id);
  if (!allowed) {
    return { error: "rate_limited" as const };
  }

  const parsed = museSchema.safeParse({
    caption: formData.get("caption") || undefined,
    mediaType: formData.get("mediaType") || undefined,
    videoUrl: formData.get("videoUrl") || undefined,
    videoThumbnailUrl: formData.get("videoThumbnailUrl") || undefined,
    embedUrl: formData.get("embedUrl") || undefined,
    // `|| undefined`: an EMBED sends no duration, and z.coerce.number() would turn a missing field (null) into 0 and
    // refuse it. VIDEO still requires one (checked below).
    videoDurationSeconds: formData.get("videoDurationSeconds") || undefined,
    audioUrl: formData.get("audioUrl") || undefined,
  });
  if (!parsed.success) {
    return { error: "invalid" as const };
  }
  // museSchema's own .max(MAX_MUSE_VIDEO_DURATION_SECONDS) already rejects
  // (as "invalid") anything longer before this point is reached.
  const { caption, mediaType, videoUrl, videoThumbnailUrl, embedUrl, videoDurationSeconds, audioUrl } = parsed.data;

  // EMBED carries no upload of ours at all — see Muse.mediaType's own doc
  // comment for the full "moderated by the source, not us" reasoning
  // (same trust boundary createPost's own EMBED branch already uses). Only
  // the caption gets text-moderated; no size check, no Hive scan, no
  // Cloudflare Stream copy, no duration cap — there's no video body of
  // ours to run any of that against.
  if (mediaType === "EMBED") {
    const embed = embedUrl ? parseVideoEmbedUrl(embedUrl) : null;
    if (!embed) {
      return { error: "invalid" as const };
    }
    // A flagged caption is held for an admin (stored FLAGGED, shown only to the author and admins), like a Post's
    // embed: nothing flagged is refused or deleted automatically.
    const modResult = await moderateText(caption);
    let muse;
    try {
      muse = await prisma.muse.create({
        data: {
          authorId: user.id,
          caption: caption || undefined,
          mediaType: "EMBED",
          embedProvider: embed.provider,
          embedId: embed.id,
          moderationStatus: modResult.allowed ? "PUBLISHED" : "FLAGGED",
        },
      });
    } catch (err) {
      console.error("[createMuse] failed to create embed muse row", err);
      await captureError(err, { action: "createMuse", mediaType: "EMBED", userId: user.id });
      return { error: "server_error" as const };
    }
    if (!modResult.allowed) {
      revalidatePath("/admin/moderation");
      return { error: null, museId: muse.id, held: true as const };
    }
    await notifySubscribers(user.id, "SUBSCRIPTION_MUSE", { museId: muse.id });
    revalidatePath("/muse");
    revalidatePath(`/u/${user.id}`);
    return { error: null, museId: muse.id };
  }
  if (!videoUrl || !videoDurationSeconds) {
    return { error: "invalid" as const };
  }

  const uploadedUrls = [
    videoUrl,
    ...(videoThumbnailUrl ? [videoThumbnailUrl] : []),
    ...(audioUrl ? [audioUrl] : []),
  ];
  const cleanupUploads = () => deleteOwnedUploads(uploadedUrls, user.id);

  const videoKey = keyFromPublicUrl(videoUrl);
  const videoSizeOk = videoKey && (await verifyUploadedSize({
    key: videoKey,
    maxBytes: MEDIA_LIMITS["muse-video"],
    ownerId: user.id,
  }));
  if (!videoSizeOk) {
    await cleanupUploads();
    return { error: "too_large" as const };
  }
  if (videoThumbnailUrl) {
    const thumbKey = keyFromPublicUrl(videoThumbnailUrl);
    const thumbSizeOk = thumbKey && (await verifyUploadedSize({
      key: thumbKey,
      maxBytes: MEDIA_LIMITS["video-thumb"],
      ownerId: user.id,
    }));
    if (!thumbSizeOk) {
      await cleanupUploads();
      return { error: "too_large" as const };
    }
  }
  if (audioUrl) {
    const audioKey = keyFromPublicUrl(audioUrl);
    const audioSizeOk = audioKey && (await verifyUploadedSize({
      key: audioKey,
      maxBytes: MEDIA_LIMITS["muse-audio"],
      ownerId: user.id,
    }));
    if (!audioSizeOk) {
      await cleanupUploads();
      return { error: "too_large" as const };
    }
  }

  // Same rule as createPost (decideMediaModeration): only a must-delete category (sexual content involving minors) is
  // rejected and its upload deleted at once; anything else flagged in the caption or the video's still frame is stored
  // hidden (FLAGGED, media kept) for an admin on /admin/moderation, never deleted automatically.
  const decision = decideMediaModeration(
    await moderateMediaChecks({ text: caption, thumbnailUrl: videoThumbnailUrl }),
  );
  if (decision.kind === "reject") {
    await cleanupUploads();
    await prisma.auditLog.create({
      data: {
        targetId: user.id,
        action: "CONTENT_REMOVED",
        performedBy: MEDIA_REJECT_PERFORMED_BY,
        reason: mediaRejectAuditReason("VIDEO", decision.reasons),
      },
    });
    console.warn(`[createMuse] VIDEO muse by ${user.id} rejected: ${decision.reasons.join("; ")}`);
    revalidatePath("/admin/moderation");
    return { error: "moderation" as const };
  }
  const heldAtPosting = decision.kind === "hold";

  // Same reasoning as createPost's own videoNeedsManualReview — the Hive
  // video scan doesn't cover past HIVE_VIDEO_MODERATION_MAX_SECONDS,
  // so a longer Muse publishes hidden pending a human/automated long-form
  // look instead of going out immediately.
  // A Muse held at posting skips both automated video passes, like a held Post: it waits for an admin either way.
  const videoNeedsManualReview = !heldAtPosting && videoDurationSeconds > HIVE_VIDEO_MODERATION_MAX_SECONDS;

  // Kicks off the Cloudflare Stream copy now rather than leaving it to the
  // moderate-long-videos cron's own discovery — same eager-start reasoning
  // as createPost's streamUidPromise. Best-effort: createStreamCopy fails
  // closed to null, and advanceLongVideoReview creates its own copy on the
  // cron's first pass if this one never lands.
  const streamUid =
    videoNeedsManualReview && isStreamConfigured() ? await createStreamCopy(videoUrl) : null;

  let muse;
  try {
    muse = await prisma.muse.create({
      data: {
        authorId: user.id,
        caption: caption || undefined,
        mediaType: "VIDEO",
        videoUrl,
        videoThumbnailUrl,
        videoDurationSeconds,
        audioUrl,
        moderationStatus: heldAtPosting || videoNeedsManualReview ? "FLAGGED" : "PUBLISHED",
        // Pre-claimed so moderate-videos' `videoModeratedAt IS NULL` scan
        // never picks this up and wastes/fails a Hive call it was never
        // going to handle — same reasoning as Post's own videoModeratedAt.
        videoModeratedAt: heldAtPosting || videoNeedsManualReview ? new Date() : undefined,
        videoStreamUid: streamUid ?? undefined,
        // What moderate-long-videos' candidate query keys on (see
        // schema.prisma) — cleared by its verdict or by an admin's
        // decision, whichever lands first.
        videoLongReviewNeeded: videoNeedsManualReview,
      },
    });
  } catch (err) {
    // Same reasoning as createStory's own try/catch: the upload already
    // succeeded by this point, so an uncaught DB failure here shouldn't
    // orphan the just-uploaded media or get misreported client-side as an
    // upload failure.
    console.error("[createMuse] failed to create muse row after successful upload", err);
    await captureError(err, { action: "createMuse", mediaType: "VIDEO", userId: user.id });
    await cleanupUploads();
    return { error: "server_error" as const };
  }

  // A Muse is always public (see this function's own doc comment) — no
  // CONNECTIONS_ONLY-style split needed the way createPost's does, and this
  // already reaches every accepted connection too, not just declared
  // subscribers (accepting a connection request auto-subscribes both
  // sides — see respondToConnectionRequest in actions/connections.ts).
  // Skipped for a Muse held for manual review (see videoNeedsManualReview
  // above), same "don't point people at something not visible yet"
  // reasoning as createPost/createStory's own gates.
  if (muse.moderationStatus === "PUBLISHED") {
    await notifySubscribers(user.id, "SUBSCRIPTION_MUSE", { museId: muse.id });
  }

  revalidatePath("/muse");
  revalidatePath(`/u/${user.id}`);

  if (heldAtPosting) {
    // What /admin/moderation shows next to the held Muse. Written after the row exists so it can name it; a failure
    // here must not turn a stored Muse into an error, so it is logged.
    try {
      await prisma.auditLog.create({
        data: {
          targetId: user.id,
          action: "CONTENT_FLAGGED_FOR_REVIEW",
          performedBy: MEDIA_HOLD_PERFORMED_BY,
          reason: museMediaHoldAuditReason(muse.id, decision.reasons),
        },
      });
    } catch (err) {
      console.error(`[createMuse] couldn't record the review hold for muse ${muse.id}`, err);
    }
    console.warn(`[createMuse] VIDEO muse by ${user.id} held for review: ${decision.reasons.join("; ")}`);
    revalidatePath("/admin/moderation");
    return { error: null, museId: muse.id, held: true as const };
  }
  return { error: null, museId: muse.id };
}

const MUSE_FEED_PAGE_SIZE = 10;

const museFeedInclude = (viewerId: string) =>
  ({
    author: { select: { id: true, name: true, avatarUrl: true } },
    reactions: { where: { userId: viewerId }, select: { emoji: true } },
    reposts: { where: { userId: viewerId }, select: { id: true } },
  }) as const;

type DownloadHintMuse = {
  mediaType: string;
  videoUrl: string | null;
  audioUrl: string | null;
  moderationStatus: string;
  createdAt: Date;
};

/**
 * For each Muse, whether the viewer is offered Download and a device share with the file attached
 * (lib/muse-download.ts, with every rule its file inherits: video-file-rules.ts). Two queries for the whole page,
 * whatever its size. Only a yes/no hint for the UI (no other creator's setting reaches the browser), and false for all
 * if the check fails; prepareMuseDownload decides again on every call.
 */
async function museDownloadHints(muses: readonly DownloadHintMuse[], viewerId: string): Promise<boolean[]> {
  try {
    const sources = await loadFileSources(muses.flatMap((m) => (m.videoUrl ? [m.videoUrl] : [])));
    return muses.map((m) => {
      if (!m.videoUrl) return false;
      const inherited = inheritedFileRefusal(sources.get(m.videoUrl) ?? [], m.createdAt, viewerId, fileUploader(m.videoUrl));
      return museFileRefusal(m, inherited) === null;
    });
  } catch (err) {
    console.error("[muse] download hint check failed, offering no Download", err);
    return muses.map(() => false);
  }
}

/** The author fields a Muse card shows; the download setting stays on the server (museDownloadHints). */
function museCardAuthor(author: { id: string; name: string | null; avatarUrl: string | null }) {
  return { id: author.id, name: author.name, avatarUrl: author.avatarUrl };
}

/**
 * The /muse public discovery feed, cursor-paginated (no existing precedent for this in the codebase: Post/Story feeds
 * are always Circle/Connection-scoped, never a global cross-author stream). Excludes authors the caller has blocked or
 * been blocked by, same helper already used to filter Discover.
 *
 * Order: by default a fresh recency-weighted mix every 15 minutes (src/lib/feed-rotation.ts); with the Latest switch
 * (getFeedOrder) newest first. The cursor says which: a rotation cursor ("r1.") continues that mix whatever the switch
 * says now, a plain Muse id continues newest first, and no cursor starts in the reader's chosen order.
 */
export async function getMuseFeed({ cursor }: { cursor?: string | null } = {}) {
  const user = await requireVerifiedViewer();
  const blockedIds = await getBlockedEitherWayIds(user.id);
  const where = {
    moderationStatus: "PUBLISHED" as const,
    authorId: { notIn: [...blockedIds] },
  };

  const rotated = cursor ? isRotationCursor(cursor) : (await getFeedOrder()) === "mixed";
  let items;
  let nextCursor: string | null;
  if (rotated) {
    const page = await loadRotatedPage(museRotationSource(where), {
      viewerId: user.id,
      feedKey: "muse",
      nowMs: Date.now(),
      cursor: cursor ?? null,
      pageSize: MUSE_FEED_PAGE_SIZE,
    });
    const rows = page.ids.length
      ? await prisma.muse.findMany({
          // The same rules again: an id from the list grants nothing by itself.
          where: { AND: [where, { id: { in: page.ids } }] },
          include: museFeedInclude(user.id),
        })
      : [];
    items = orderByIds(page.ids, rows);
    nextCursor = page.nextCursor;
  } else {
    items = await prisma.muse.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: MUSE_FEED_PAGE_SIZE,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: museFeedInclude(user.id),
    });
    nextCursor = items.length === MUSE_FEED_PAGE_SIZE ? items[items.length - 1].id : null;
  }

  const authorIds = [...new Set(items.map((m) => m.authorId).filter((id) => id !== user.id))];
  const downloadable = await museDownloadHints(items, user.id);
  const followingIds = authorIds.length
    ? new Set(
        (
          await prisma.subscription.findMany({
            where: { subscriberId: user.id, subscribedToId: { in: authorIds } },
            select: { subscribedToId: true },
          })
        ).map((s) => s.subscribedToId),
      )
    : new Set<string>();

  return {
    items: items.map((m, i) => ({
      id: m.id,
      caption: m.caption,
      mediaType: m.mediaType,
      videoUrl: m.videoUrl,
      videoThumbnailUrl: m.videoThumbnailUrl,
      videoDurationSeconds: m.videoDurationSeconds,
      embedProvider: m.embedProvider,
      embedId: m.embedId,
      audioUrl: m.audioUrl,
      createdAt: m.createdAt,
      likeCount: m.likeCount,
      commentCount: m.commentCount,
      shareCount: m.shareCount,
      repostCount: m.repostCount,
      viewCount: m.viewCount,
      author: museCardAuthor(m.author),
      myReaction: m.reactions[0]?.emoji ?? null,
      isReposted: m.reposts.length > 0,
      isFollowingAuthor: followingIds.has(m.authorId),
      sharedPostId: m.sharedPostId,
      likeGroupId: m.likeGroupId,
      downloadable: downloadable[i],
    })),
    nextCursor,
  };
}

/** Single Muse fetch backing the /muse/[id] permalink page (shared/deep links) — same shape as one getMuseFeed item. */
export async function getMuseById(id: string) {
  const user = await requireVerifiedViewer();
  return museItemForViewer(id, user);
}

/**
 * The Muse a Home video post plays, for opening that post in the Muse viewer (MuseViewerOverlay): the Muse it is a
 * reshare of (toggleMuseRepost's post). `item: null` when the post isn't one, or the viewer can't see the post or the
 * Muse; the viewer then shows the post itself. Matched on the resharer as well, which keeps it on MuseRepost's
 * (userId, museId) index. The Muse comes with its own likeGroupId, so its card syncs likes only with cards of its own
 * group: the post card underneath when the Muse's author made that reshare, never someone else's reshare (which has
 * no group and keeps its own count).
 */
export async function getMuseForPost(postId: string) {
  const user = await requireVerifiedViewer();

  const post = await prisma.post.findFirst({
    where: { id: postId, ...(await getVisiblePostsWhere(user.id)) },
    select: { authorId: true },
  });
  if (!post) return { error: "not_found" as const, item: null };

  const repost = await prisma.museRepost.findFirst({
    where: { userId: post.authorId, postId },
    select: { museId: true },
  });
  if (!repost) return { error: null, item: null };
  return museItemForViewer(repost.museId, user);
}

async function museItemForViewer(id: string, user: { id: string; isAdmin: boolean }) {
  const m = await prisma.muse.findUnique({
    where: { id },
    include: museFeedInclude(user.id),
  });
  // Same author/admin exception /post/[id] already has: the point of
  // notifying an author their Muse is held pending review (see
  // moderate-long-videos' reviewOneMuse) is defeated if the link that
  // notification carries 404s for them specifically.
  const isOwnMuse = m?.authorId === user.id;
  if (!m || (m.moderationStatus !== "PUBLISHED" && !isOwnMuse && !user.isAdmin) || (await isBlockedEitherWay(user.id, m.authorId))) {
    return { error: "not_found" as const, item: null };
  }

  const isFollowingAuthor =
    m.authorId === user.id
      ? false
      : Boolean(
          await prisma.subscription.findUnique({
            where: { subscriberId_subscribedToId: { subscriberId: user.id, subscribedToId: m.authorId } },
          }),
        );

  return {
    error: null,
    item: {
      id: m.id,
      caption: m.caption,
      mediaType: m.mediaType,
      videoUrl: m.videoUrl,
      videoThumbnailUrl: m.videoThumbnailUrl,
      videoDurationSeconds: m.videoDurationSeconds,
      embedProvider: m.embedProvider,
      embedId: m.embedId,
      audioUrl: m.audioUrl,
      createdAt: m.createdAt,
      likeCount: m.likeCount,
      commentCount: m.commentCount,
      shareCount: m.shareCount,
      repostCount: m.repostCount,
      viewCount: m.viewCount,
      author: museCardAuthor(m.author),
      myReaction: m.reactions[0]?.emoji ?? null,
      isReposted: m.reposts.length > 0,
      isFollowingAuthor,
      sharedPostId: m.sharedPostId,
      likeGroupId: m.likeGroupId,
      downloadable: (await museDownloadHints([m], user.id))[0],
    },
  };
}

/** Author or admin: removes a Muse outside its natural lifetime (it has none — permanent until deleted). */
export async function deleteMuse(id: string) {
  const user = await requireVerifiedUser();

  const muse = await prisma.muse.findUnique({ where: { id } });
  if (!muse) {
    return { error: "not_found" as const };
  }
  if (muse.authorId !== user.id && !user.isAdmin) {
    return { error: "forbidden" as const };
  }

  await prisma.muse.delete({ where: { id } });
  // Its reactions went with it; the author's own feed copy (same group) keeps its likes, and the shared count drops
  // only by people who had liked nothing else in the group. Other people's copies are independent and untouched.
  if (muse.likeGroupId) await recomputeLikeGroups([muse.likeGroupId]);
  // A Muse's video can be shared with the post it came from, or reshared to Home / a Story / a message — only delete
  // the files nothing else still uses.
  await deleteMediaIfUnreferenced([muse.videoUrl, muse.videoThumbnailUrl, muse.audioUrl]);

  revalidatePath("/muse");
  revalidatePath(`/u/${muse.authorId}`);
  return { error: null };
}

/**
 * Toggles the caller's like on a Muse. A Muse's like is a MuseReaction row (one per person); the Muse viewer's heart
 * sends the heart emoji to like and the person's current emoji to unlike (src/lib/muse-controls.ts likeToggleEmoji),
 * so sending the emoji they already reacted with removes it. Rows from before the heart-only button (any other emoji)
 * still count as likes and are never converted; a different emoji replaces the old one without changing the count or
 * notifying again. Muse.likeCount is the denormalized total (for a like group, the group's distinct likers). Answers
 * the caller's liked state and the count to show.
 */
export async function toggleMuseReaction(museId: string, emoji: string) {
  const user = await requireVerifiedUser();

  if (!isEmojiOnly(emoji, 1)) {
    return { error: "invalid" as const };
  }

  const muse = await prisma.muse.findUnique({ where: { id: museId } });
  if (!muse || muse.moderationStatus !== "PUBLISHED") {
    return { error: "not_found" as const };
  }
  if (await isBlockedEitherWay(user.id, muse.authorId)) {
    return { error: "not_found" as const };
  }

  // A reaction of any emoji is this Muse's "like" (likeCount). Switching emoji keeps the like; only a new one notifies.
  let likeCount: number;
  let newLiker: boolean;
  let liked: boolean;
  if (muse.likeGroupId) {
    // The author's own copy of the same video on Home (their reshare post, or their post it was made from): one like
    // for the whole same-author group (src/lib/like-groups.ts). Other people's copies are never in it.
    const groupId = muse.likeGroupId;
    const [visiblePostsWhere, blockedIds] = await Promise.all([
      getVisiblePostsWhere(user.id),
      getBlockedEitherWayIds(user.id),
    ]);
    ({ likeCount, newLiker, liked } = await prisma.$transaction(async (tx) => {
      await lockLikeGroup(tx, groupId);
      const existing = await tx.museReaction.findUnique({
        where: { museId_userId: { museId, userId: user.id } },
        select: { id: true, emoji: true },
      });
      if (existing?.emoji === emoji) {
        await unlikeGroup(tx, groupId, user.id);
        return { likeCount: await recomputeLikeGroup(tx, groupId), newLiker: false, liked: false };
      }
      if (existing) {
        await tx.museReaction.update({ where: { id: existing.id }, data: { emoji } });
        return { likeCount: await recomputeLikeGroup(tx, groupId), newLiker: false, liked: true };
      }
      const wasLiker = await isGroupLiker(tx, groupId, user.id);
      await tx.museReaction.create({ data: { museId, userId: user.id, emoji } });
      await likeVisibleMembers(tx, { groupId, userId: user.id, visiblePostsWhere, blockedIds });
      return { likeCount: await recomputeLikeGroup(tx, groupId), newLiker: !wasLiker, liked: true };
    }));
    revalidatePath("/home");
  } else {
    const existing = await prisma.museReaction.findUnique({
      where: { museId_userId: { museId, userId: user.id } },
    });
    newLiker = !existing;
    liked = existing?.emoji !== emoji;
    if (existing?.emoji === emoji) {
      const [, updated] = await prisma.$transaction([
        prisma.museReaction.delete({ where: { id: existing.id } }),
        prisma.muse.update({ where: { id: museId }, data: { likeCount: { decrement: 1 } } }),
      ]);
      likeCount = updated.likeCount;
    } else if (existing) {
      await prisma.museReaction.update({ where: { id: existing.id }, data: { emoji } });
      likeCount = muse.likeCount;
    } else {
      const [, updated] = await prisma.$transaction([
        prisma.museReaction.create({ data: { museId, userId: user.id, emoji } }),
        prisma.muse.update({ where: { id: museId }, data: { likeCount: { increment: 1 } } }),
      ]);
      likeCount = updated.likeCount;
    }
  }

  if (newLiker && muse.authorId !== user.id) {
    await prisma.notification.create({
      data: { recipientId: muse.authorId, actorId: user.id, type: "MUSE_LIKE", museId },
    });
    await pushActivityNotification(muse.authorId, "MUSE_LIKE", user.name, `/muse/${museId}`);
  }

  revalidatePath("/muse");
  return { error: null, liked, likeCount };
}

// A Muse's comments and replies: actions/muse-comments.ts.

/**
 * Logs one "share" event (native device share sheet, copy-link, etc.) and
 * bumps Muse.shareCount — mirrors recordShare (actions/shares.ts) for Post.
 * Fire-and-forget from the client immediately after the native share sheet
 * is invoked, same as recordShare's own callers.
 */
export async function recordMuseShare(museId: string) {
  const user = await requireVerifiedUser();

  const allowed = await checkRateLimit("museShare", user.id);
  if (!allowed) {
    return { error: "rate_limited" as const };
  }

  const muse = await prisma.muse.findUnique({ where: { id: museId } });
  if (!muse || muse.moderationStatus !== "PUBLISHED") {
    return { error: "not_found" as const };
  }
  if (await isBlockedEitherWay(user.id, muse.authorId)) {
    return { error: "not_found" as const };
  }

  const [, updated] = await prisma.$transaction([
    prisma.museShare.create({ data: { userId: user.id, museId } }),
    prisma.muse.update({ where: { id: museId }, data: { shareCount: { increment: 1 } } }),
  ]);

  if (muse.authorId !== user.id) {
    await prisma.notification.create({
      data: { recipientId: muse.authorId, actorId: user.id, type: "MUSE_SHARE", museId },
    });
    await pushActivityNotification(muse.authorId, "MUSE_SHARE", user.name, `/muse/${museId}`);
  }

  revalidatePath("/muse");
  return { error: null, shareCount: updated.shareCount };
}

/**
 * Toggles the caller's reshare of a Muse. A reshare puts the actual VIDEO on the resharer's Home feed and profile — a
 * video post that plays the same file (never a link) and credits the Muse's author — and bumps repostCount / notifies
 * the author. Undoing it takes that post down again. See MuseRepost in schema.prisma.
 */
export async function toggleMuseRepost(museId: string) {
  const user = await requireVerifiedUser();

  const allowed = await checkRateLimit("museRepost", user.id);
  if (!allowed) {
    return { error: "rate_limited" as const };
  }

  const muse = await prisma.muse.findUnique({
    where: { id: museId },
    include: { author: { select: { name: true, username: true } } },
  });
  if (!muse || muse.moderationStatus !== "PUBLISHED") {
    return { error: "not_found" as const };
  }
  if (await isBlockedEitherWay(user.id, muse.authorId)) {
    return { error: "not_found" as const };
  }

  const existing = await prisma.museRepost.findUnique({
    where: { userId_museId: { userId: user.id, museId } },
  });

  if (existing) {
    // Only the reshare post's own group is recounted: the Muse's author's own reshare shares the Muse's group;
    // anyone else's reshare is independent (no group), so the Muse's count is untouched.
    const resharePost = existing.postId
      ? await prisma.post.findUnique({ where: { id: existing.postId }, select: { likeGroupId: true } })
      : null;
    const groupId = resharePost?.likeGroupId ?? null;
    const updated = await prisma.$transaction(async (tx) => {
      if (groupId) await lockLikeGroup(tx, groupId);
      if (existing.postId) await tx.post.deleteMany({ where: { id: existing.postId, authorId: user.id } });
      await tx.museRepost.delete({ where: { id: existing.id } });
      // The post's likes went with it; the rest of its group keeps its own (recount: someone who liked only that post
      // is gone).
      if (groupId) await recomputeLikeGroup(tx, groupId);
      return tx.muse.update({ where: { id: museId }, data: { repostCount: { decrement: 1 } } });
    });
    // The file stays: the Muse itself still uses it.
    revalidatePath("/muse");
    revalidatePath("/home");
    revalidatePath(`/u/${user.id}`);
    return { error: null, reposted: false, repostCount: updated.repostCount };
  }

  let postId: string;
  let repostCount: number;
  try {
    ({ postId, repostCount } = await prisma.$transaction(async (tx) => {
      // The Muse's own author resharing it: the reshare post joins the Muse's like group (src/lib/like-groups.ts), one
      // like count for their video on Home and on Muse; their first reshare starts the group under the Muse's id.
      // Anyone else's reshare is an independent post (no group: its own likes, its own count, nothing inherited).
      // Lock first, before any row is written (a like toggle takes the lock before touching rows).
      const likeGroupId = likeGroupForNewMember(muse, user.id);
      if (likeGroupId) {
        await lockLikeGroup(tx, likeGroupId);
        if (!muse.likeGroupId) {
          await tx.muse.updateMany({ where: { id: museId, likeGroupId: null }, data: { likeGroupId } });
        }
      }
      // Already moderated when the Muse was published, so the copy skips a
      // second pass (videoModeratedAt) — except an EMBED Muse, which was
      // never ours to Hive-scan in the first place (see mediaType's own doc
      // comment on the Muse model) and reposts as its own EMBED post instead
      // of a VIDEO one, same provider/id, no videoModeratedAt to set.
      const post =
        muse.mediaType === "EMBED"
          ? await tx.post.create({
              data: {
                authorId: user.id,
                content: reshareText(muse.author, muse.caption),
                mediaType: "EMBED",
                embedProvider: muse.embedProvider,
                embedId: muse.embedId,
                visibility: "PUBLIC",
                moderationStatus: "PUBLISHED",
                likeGroupId,
              },
            })
          : await tx.post.create({
              data: {
                authorId: user.id,
                content: reshareText(muse.author, muse.caption),
                mediaType: "VIDEO",
                videoUrl: muse.videoUrl,
                videoThumbnailUrl: muse.videoThumbnailUrl,
                videoDurationSeconds: muse.videoDurationSeconds,
                visibility: "PUBLIC",
                moderationStatus: "PUBLISHED",
                videoModeratedAt: new Date(),
                likeGroupId,
              },
            });
      await tx.museRepost.create({ data: { userId: user.id, museId, postId: post.id } });
      if (likeGroupId) {
        // Everyone who already liked the author's video (on the Muse or their other copy) has liked this post too.
        await inheritGroupLikers(tx, likeGroupId, { kind: "post", id: post.id, authorId: user.id });
        await recomputeLikeGroup(tx, likeGroupId);
      }
      const updated = await tx.muse.update({ where: { id: museId }, data: { repostCount: { increment: 1 } } });
      return { postId: post.id, repostCount: updated.repostCount };
    }));
  } catch (err) {
    // A fast double tap raced past the check above — the reshare exists already, which is the outcome asked for.
    if (isUniqueConstraintError(err)) return { error: null, reposted: true, repostCount: muse.repostCount };
    throw err;
  }

  if (muse.authorId !== user.id) {
    await prisma.notification.create({
      data: { recipientId: muse.authorId, actorId: user.id, type: "MUSE_REPOST", museId },
    });
    await pushActivityNotification(muse.authorId, "MUSE_REPOST", user.name, `/muse/${museId}`);
  }
  // Same fan-out as any new public video post: subscribers hear about it and open Home feeds refresh.
  await notifySubscribers(user.id, "SUBSCRIPTION_POST", { postId });
  await publishEvent(REALTIME_CHANNELS.homeFeed("all"), "changed");

  revalidatePath("/muse");
  revalidatePath("/home");
  revalidatePath(`/u/${user.id}`);
  return { error: null, reposted: true, repostCount };
}

/** The caption a reshared Muse carries on Home: credits the Muse's author, then their caption. */
function reshareText(author: { name: string | null; username: string | null }, caption: string | null) {
  const credit = `🎬 Muse by ${author.name ?? (author.username ? `@${author.username}` : "someone")}`;
  return (caption?.trim() ? `${credit}\n${caption.trim()}` : credit).slice(0, 500);
}

/**
 * Shares a Muse to the caller's Story as the actual video (a Story is a 24-hour photo/video) — the same file plays,
 * not a link. A Muse can run up to 5 minutes and a Story only takes MAX_STORY_VIDEO_SECONDS, so a longer one is
 * refused ("too_long"). Counts as a share.
 *
 * A Muse with its own added sound track (Muse.audioUrl) keeps it on the Story: Story.audioUrl points at the same file
 * (never a copy; the media reference check, findReferencedUrls, keeps it while either uses it), and the Story viewer
 * plays the video muted with that track in step, like the Muse viewer. The Story shows no link back to the Muse
 * (Story.sharedMuseId is kept for repost access checks only).
 */
export async function shareMuseToStory(museId: string) {
  const user = await requireVerifiedUser();

  if (!(await checkRateLimit("museShare", user.id))) {
    return { error: "rate_limited" as const };
  }

  const muse = await prisma.muse.findUnique({ where: { id: museId } });
  if (!muse || muse.moderationStatus !== "PUBLISHED") {
    return { error: "not_found" as const };
  }
  if (await isBlockedEitherWay(user.id, muse.authorId)) {
    return { error: "not_found" as const };
  }
  // An EMBED Muse has no video file of ours with a known duration to check
  // against (see mediaType's own doc comment on the Muse model) — same
  // "no cap, moderated by the source" treatment Post's own EMBED type
  // already gets, so this check is skipped entirely for one.
  if (muse.mediaType !== "EMBED" && (muse.videoDurationSeconds ?? 0) > MAX_STORY_VIDEO_SECONDS) {
    return { error: "too_long" as const };
  }

  // For a later repost of this Story (actions/story-reshare.ts): the Muse it came from, read only to check that the Muse
  // is still live and its author not blocked with the reposter (no link is rendered from it), and the durable
  // Story.isReshare marker, which outlives sharedMuseId being cleared when the Muse is deleted.
  const museSource = { sharedMuseId: muse.id, isReshare: true };
  const { storyId, shareCount } = await prisma.$transaction(async (tx) => {
    const story =
      muse.mediaType === "EMBED"
        ? await tx.story.create({
            data: {
              authorId: user.id,
              mediaType: "EMBED",
              embedProvider: muse.embedProvider,
              embedId: muse.embedId,
              caption: muse.caption ? muse.caption.trim().slice(0, 200) : undefined,
              ...museSource,
              expiresAt: new Date(Date.now() + STORY_LIFETIME_MS),
            },
          })
        : await tx.story.create({
            data: {
              authorId: user.id,
              mediaType: "VIDEO",
              mediaUrl: muse.videoUrl,
              mediaThumbnailUrl: muse.videoThumbnailUrl,
              // A repost of this Story to Feed or Muse routes its video check on the length.
              videoDurationSeconds: muse.videoDurationSeconds,
              // The Muse's own sound track, replacing the video's sound (played in step by the Story viewer).
              audioUrl: muse.audioUrl,
              caption: muse.caption ? muse.caption.trim().slice(0, 200) : undefined,
              ...museSource,
              expiresAt: new Date(Date.now() + STORY_LIFETIME_MS),
            },
          });
    await tx.museShare.create({ data: { userId: user.id, museId } });
    const updated = await tx.muse.update({ where: { id: museId }, data: { shareCount: { increment: 1 } } });
    return { storyId: story.id, shareCount: updated.shareCount };
  });

  if (muse.authorId !== user.id) {
    await prisma.notification.create({
      data: { recipientId: muse.authorId, actorId: user.id, type: "MUSE_SHARE", museId },
    });
    await pushActivityNotification(muse.authorId, "MUSE_SHARE", user.name, `/muse/${museId}`);
  }
  await notifySubscribers(user.id, "SUBSCRIPTION_STORY", { storyId });

  revalidatePath("/muse");
  revalidatePath("/home");
  revalidatePath(`/u/${user.id}`);
  return { error: null, shareCount };
}

/**
 * Bumps Muse.viewCount by one — called once per card-visible event from
 * MuseFeed's own IntersectionObserver, debounced client-side to fire at most
 * once per card per mount. Deliberately a raw counter with no per-viewer
 * StoryView-style dedup row: unlike a 24h-ephemeral story, a Muse never
 * expires, so a unique-per-viewer log here would be an unbounded table for a
 * permanent, potentially-viral feed. Best-effort — swallows a rate-limit hit
 * silently rather than surfacing an error to the viewer, since a missed view
 * tick is inconsequential.
 */
export async function recordMuseView(museId: string) {
  const user = await requireVerifiedUser();

  const allowed = await checkRateLimit("museView", user.id);
  if (!allowed) {
    return { error: "rate_limited" as const };
  }

  try {
    await prisma.muse.update({ where: { id: museId }, data: { viewCount: { increment: 1 } } });
  } catch {
    // Muse already deleted out from under this view tick — nothing to do.
    return { error: "not_found" as const };
  }
  return { error: null };
}
