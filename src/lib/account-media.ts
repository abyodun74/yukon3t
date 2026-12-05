import { prisma } from "@/lib/prisma";
import { deleteMediaIfUnreferenced } from "@/lib/media-cleanup";
import { keyFromPublicUrl } from "@/lib/storage";
import { deleteOwnedUploads } from "@/lib/owned-uploads";
import { isOwnedUploadKey } from "@/lib/media-keys";
import { deleteStoredAvatar } from "@/lib/avatar-storage";
import { deleteChatMediaIfUnreferenced } from "@/lib/chat-media-cleanup";

// Account deletion (deleteMyAccount) cascades the rows, but the files behind them used to stay in the public bucket,
// reachable by URL, forever: an upload already referenced has no UploadRecord left, so the sweep never sees it (audit
// L7, 2026-10-29). The URLs are collected BEFORE the delete and removed AFTER it, through the same reference check
// every user-facing delete uses: a file another account still uses (their Story or Muse made from this person's post,
// a forwarded message) stays.

// `chatKeys`: files in the private chat bucket (Phase 2) behind the account's messages; deleted only while no message
// (a forward copy in someone else's chat) still references the key.
export type AccountMedia = { urls: string[]; circleCovers: string[]; avatarUrl: string | null; chatKeys: string[] };

const CHUNK = 200;

export async function collectAccountMedia(userId: string, avatarUrl: string | null): Promise<AccountMedia> {
  const [posts, comments, messages, stories, muses, moments, circles] = await Promise.all([
    prisma.post.findMany({ where: { authorId: userId }, select: { mediaUrls: true, videoUrl: true, videoThumbnailUrl: true } }),
    prisma.comment.findMany({
      where: { authorId: userId, OR: [{ audioUrl: { not: null } }, { videoUrl: { not: null } }] },
      select: { audioUrl: true, videoUrl: true, videoThumbnailUrl: true },
    }),
    prisma.message.findMany({
      where: { senderId: userId, OR: [{ mediaUrl: { not: null } }, { mediaKey: { not: null } }] },
      select: { mediaUrl: true, mediaThumbnailUrl: true, mediaKey: true, mediaThumbnailKey: true },
    }),
    prisma.story.findMany({
      where: { authorId: userId },
      select: { mediaUrl: true, mediaThumbnailUrl: true, audioUrl: true },
    }),
    prisma.muse.findMany({ where: { authorId: userId }, select: { videoUrl: true, videoThumbnailUrl: true, audioUrl: true } }),
    prisma.ambientMoment.findMany({ where: { authorId: userId }, select: { imageUrl: true } }),
    prisma.circle.findMany({ where: { createdById: userId, coverImageUrl: { not: null } }, select: { coverImageUrl: true } }),
  ]);
  const urls = [
    ...posts.flatMap((p) => [...p.mediaUrls, p.videoUrl, p.videoThumbnailUrl]),
    ...comments.flatMap((c) => [c.audioUrl, c.videoUrl, c.videoThumbnailUrl]),
    ...messages.flatMap((m) => [m.mediaUrl, m.mediaThumbnailUrl]),
    ...stories.flatMap((s) => [s.mediaUrl, s.mediaThumbnailUrl, s.audioUrl]),
    ...muses.flatMap((m) => [m.videoUrl, m.videoThumbnailUrl, m.audioUrl]),
    ...moments.map((m) => m.imageUrl),
  ].filter((u): u is string => Boolean(u) && keyFromPublicUrl(u as string) !== null);
  // Circle covers are handled separately: only this person's own `circle-cover/` uploads are candidates, and only
  // once no Circle uses them (findReferencedUrls also checks Circle.coverImageUrl, so other URLs used as a cover stay).
  const circleCovers = circles
    .map((c) => c.coverImageUrl)
    .filter((u): u is string => {
      const key = u ? keyFromPublicUrl(u) : null;
      return key !== null && isOwnedUploadKey(key, "circle-cover", userId);
    });
  const chatKeys = messages
    .flatMap((m) => [m.mediaKey, m.mediaThumbnailKey])
    .filter((k): k is string => Boolean(k) && !(k as string).includes(".."));
  return { urls: [...new Set(urls)], circleCovers: [...new Set(circleCovers)], avatarUrl, chatKeys: [...new Set(chatKeys)] };
}

/** Run only after the account row (and its cascades) is gone. Best effort: never throws. */
export async function deleteAccountMedia(userId: string, media: AccountMedia) {
  try {
    for (let i = 0; i < media.urls.length; i += CHUNK) {
      await deleteMediaIfUnreferenced(media.urls.slice(i, i + CHUNK));
    }
    for (let i = 0; i < media.chatKeys.length; i += CHUNK) {
      await deleteChatMediaIfUnreferenced(media.chatKeys.slice(i, i + CHUNK));
    }
    if (media.circleCovers.length > 0) {
      const stillUsed = await prisma.circle.findMany({
        where: { coverImageUrl: { in: media.circleCovers } },
        select: { coverImageUrl: true },
      });
      const used = new Set(stillUsed.map((c) => c.coverImageUrl));
      await deleteOwnedUploads(
        media.circleCovers.filter((u) => !used.has(u)),
        userId,
      );
    }
    await deleteStoredAvatar(media.avatarUrl, userId);
  } catch (err) {
    console.error("[account-media] cleanup after account deletion failed — files left in place", err);
  }
}
