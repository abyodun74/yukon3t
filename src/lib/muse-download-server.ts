import { prisma } from "@/lib/prisma";
import { isBlockedEitherWay } from "@/lib/blocks";
import { museFileRefusal, type MuseFileRefusal } from "@/lib/muse-download";
import { fileRefusalFor } from "@/lib/video-file-rules-server";

export type MuseFileAccess = { ok: true; videoUrl: string } | { ok: false; reason: MuseFileRefusal };

/**
 * Whether `viewerId` may take Muse `museId`'s file away right now (lib/muse-download.ts), read from the database:
 * the Muse must exist, be visible to them (PUBLISHED, not blocked either way: the Muse feed's own rule) and pass
 * museFileRefusal with the rules its file inherits (video-file-rules.ts: replacement audio and "downloads off" on any
 * Muse or Story the file came from). A Muse they can't see is "not_found", exactly like a missing one. Throws if a
 * read fails; callers fail closed.
 */
export async function museFileAccess(viewerId: string, museId: string): Promise<MuseFileAccess> {
  const muse = await prisma.muse.findUnique({
    where: { id: museId },
    select: { authorId: true, mediaType: true, videoUrl: true, audioUrl: true, moderationStatus: true, createdAt: true },
  });
  if (!muse || (await isBlockedEitherWay(viewerId, muse.authorId))) return { ok: false, reason: "not_found" };
  const early = museFileRefusal(muse, null);
  if (early || !muse.videoUrl) return { ok: false, reason: early ?? "embed" };
  const inherited = await fileRefusalFor(muse.videoUrl, muse.createdAt, viewerId);
  if (inherited) return { ok: false, reason: inherited };
  return { ok: true, videoUrl: muse.videoUrl };
}
