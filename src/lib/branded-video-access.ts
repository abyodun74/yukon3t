import { prisma } from "@/lib/prisma";
import { getVisiblePostsWhere } from "@/lib/post-visibility";
import { musicReplacesVideoSound } from "@/lib/post-music";
import { museFileAccess } from "@/lib/muse-download-server";
import { inheritedFileRefusal, isMuseCopy } from "@/lib/video-file-rules";
import { fileUploader, loadFileSources } from "@/lib/video-file-rules-server";

/** `museCopy`: a copy of a Muse's video (video-file-rules.ts isMuseCopy), which never falls back to its original file. */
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
 * "link_only", and the share sheet shares the link without any file; so does any other copy that inherits a refusal
 * from the file's older Muses or sound-track Stories (video-file-rules.ts: replacement audio for everyone, a creator's
 * "off" for everyone but the video's uploader), e.g. a Story made from an audio Muse and reposted to the feed. A post
 * a Muse was made from (older than the Muse) keeps its own rules.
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
  const sources = (await loadFileSources([post.videoUrl])).get(post.videoUrl) ?? [];
  if (inheritedFileRefusal(sources, post.createdAt, viewerId, fileUploader(post.videoUrl))) return { kind: "link_only" };
  return { kind: "brand", url: post.videoUrl, museCopy: isMuseCopy(sources, post.createdAt) };
}
