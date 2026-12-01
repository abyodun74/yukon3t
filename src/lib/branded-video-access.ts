import { prisma } from "@/lib/prisma";
import { getVisiblePostsWhere } from "@/lib/post-visibility";
import { musicReplacesVideoSound } from "@/lib/post-music";
import { museDownloadsOffForFile, museFileAccess } from "@/lib/muse-download-server";
import { isMuseCopyVideo } from "@/lib/muse-copy";

/** `museCopy`: a copy of a Muse's video (lib/muse-copy.ts), which never falls back to its original file. */
export type BrandablePostVideo = { kind: "brand"; url: string; museCopy: boolean } | { kind: "link_only" } | null;

/**
 * The video file a branded copy may be made of for a device share of post `postId` by `viewerId`. Only the uploaded
 * VIDEO the post itself holds, and only when the viewer may see the post now (getVisiblePostsWhere: the feed's own
 * rule: moderation, blocks, audience, private Circles); null otherwise, the same as a post that doesn't exist. A post
 * whose music replaces its video's sound never hands its file out (the file still has the original sound; same rule
 * as the share sheet).
 *
 * A Muse reshared to Home (toggleMuseRepost's post, same file) follows the Muse's own file rules (museFileAccess:
 * replacement audio, the creator's "Allow others to download my Muses"): when the Muse's file isn't theirs to take,
 * "link_only", and the share sheet shares the link without any file; so does any other later copy of such a Muse's
 * video (museDownloadsOffForFile), while a post a Muse was made from keeps its own rules.
 *
 * Any other copy of a Muse's video is branded too, but marked `museCopy`: the share sheet must never fall back to its
 * original file (getBrandedVideoStatus answers `fallback: false`). Throws if a check fails; the caller fails closed.
 *
 * Muses themselves go through prepareMuseDownload (actions/muse-download.ts), which never falls back to the original.
 */
export async function brandablePostVideo(viewerId: string, postId: string): Promise<BrandablePostVideo> {
  const post = await prisma.post.findFirst({
    where: { id: postId, ...(await getVisiblePostsWhere(viewerId)) },
    select: { authorId: true, createdAt: true, mediaType: true, videoUrl: true, musicTrack: true },
  });
  if (!post || post.mediaType !== "VIDEO" || !post.videoUrl || musicReplacesVideoSound(post)) return null;

  // Matched on the resharer too, which keeps it on MuseRepost's (userId, museId) index (as getMuseForPost does).
  const reshareOf = await prisma.museRepost.findFirst({
    where: { userId: post.authorId, postId },
    select: { museId: true },
  });
  if (reshareOf && !(await museFileAccess(viewerId, reshareOf.museId)).ok) return { kind: "link_only" };
  // Any other copy of a Muse whose creator turned downloads off (a Story repost, a post made from it).
  if (await museDownloadsOffForFile(post.videoUrl, viewerId, post.createdAt)) return { kind: "link_only" };
  return { kind: "brand", url: post.videoUrl, museCopy: await isMuseCopyVideo(post.videoUrl, post.createdAt) };
}
