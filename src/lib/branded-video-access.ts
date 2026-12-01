import { prisma } from "@/lib/prisma";
import { getVisiblePostsWhere } from "@/lib/post-visibility";
import { isBlockedEitherWay } from "@/lib/blocks";
import { musicReplacesVideoSound } from "@/lib/post-music";

/**
 * The video file a branded copy may be made of for `viewerId`, or null. Only the uploaded VIDEO the post or Muse
 * itself holds, and only when the viewer may see that content now: a post through getVisiblePostsWhere (the feed's
 * own rule: moderation, blocks, audience, private Circles), a Muse PUBLISHED (or the viewer's own) and not blocked
 * either way. A post whose music replaces its video's sound never hands its file out (the file still has the
 * original sound; same rule as the share sheet). Any refusal is null, the same as content that doesn't exist.
 */
export async function brandableVideoUrlFor(
  viewerId: string,
  target: { kind: "post" | "muse"; id: string },
): Promise<string | null> {
  if (target.kind === "post") {
    const post = await prisma.post.findFirst({
      where: { id: target.id, ...(await getVisiblePostsWhere(viewerId)) },
      select: { mediaType: true, videoUrl: true, musicTrack: true },
    });
    if (!post || post.mediaType !== "VIDEO" || !post.videoUrl || musicReplacesVideoSound(post)) return null;
    return post.videoUrl;
  }

  const muse = await prisma.muse.findUnique({
    where: { id: target.id },
    select: { authorId: true, moderationStatus: true, mediaType: true, videoUrl: true },
  });
  if (!muse || muse.mediaType !== "VIDEO" || !muse.videoUrl) return null;
  if (muse.moderationStatus !== "PUBLISHED" && muse.authorId !== viewerId) return null;
  if (await isBlockedEitherWay(viewerId, muse.authorId)) return null;
  return muse.videoUrl;
}
