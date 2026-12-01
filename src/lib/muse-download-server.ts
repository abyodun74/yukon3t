import { prisma } from "@/lib/prisma";
import { isBlockedEitherWay } from "@/lib/blocks";
import { museFileRefusal, type MuseFileRefusal } from "@/lib/muse-download";

export type MuseFileAccess = { ok: true; videoUrl: string } | { ok: false; reason: MuseFileRefusal };

/**
 * Whether a creator who turned "Allow others to download my Muses" off has this video file as a Muse that is the
 * content being shared or older than it (`createdAt`), for anyone but `viewerId`. Copies reuse the same file
 * (a reshare to Home, a Story or post made from the Muse, a Muse made from that copy), and a copy is never older than
 * what it was copied from, so this follows a creator's "off" to every later copy of their Muse's video, while the
 * post a Muse was made FROM (older than the Muse) keeps its own rules. Conservative on purpose: a file that reached
 * one creator's Muse with downloads off isn't handed out through later copies even when that creator had copied it
 * from someone else.
 */
export async function museDownloadsOffForFile(videoUrl: string, viewerId: string, createdAt: Date): Promise<boolean> {
  const off = await prisma.muse.findFirst({
    where: {
      videoUrl,
      authorId: { not: viewerId },
      createdAt: { lte: createdAt },
      author: { allowMuseDownloads: false },
    },
    select: { id: true },
  });
  return off !== null;
}

/**
 * Whether `viewerId` may take Muse `museId`'s file away right now (lib/muse-download.ts), read from the database:
 * the Muse must exist, be visible to them (PUBLISHED, not blocked either way: the Muse feed's own rule) and pass
 * museFileRefusal and museDownloadsOffForFile. A Muse they can't see is "not_found", exactly like a missing one.
 */
export async function museFileAccess(viewerId: string, museId: string): Promise<MuseFileAccess> {
  const muse = await prisma.muse.findUnique({
    where: { id: museId },
    select: {
      authorId: true,
      mediaType: true,
      videoUrl: true,
      audioUrl: true,
      moderationStatus: true,
      createdAt: true,
      author: { select: { allowMuseDownloads: true } },
    },
  });
  if (!muse || (await isBlockedEitherWay(viewerId, muse.authorId))) return { ok: false, reason: "not_found" };
  const reason = museFileRefusal({ ...muse, authorAllowsDownloads: muse.author.allowMuseDownloads }, viewerId);
  if (reason || !muse.videoUrl) return { ok: false, reason: reason ?? "embed" };
  if (await museDownloadsOffForFile(muse.videoUrl, viewerId, muse.createdAt)) return { ok: false, reason: "not_allowed" };
  return { ok: true, videoUrl: muse.videoUrl };
}
