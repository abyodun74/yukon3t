import { prisma } from "@/lib/prisma";

/**
 * Whether `videoUrl`, as held by content created at `createdAt`, is a copy of a Muse's video: some Muse has that file
 * and is as old as the content or older. Every copy of a Muse (a reshare to Home, "Send to a friend", a Story made from
 * it, a post or Muse made from those) reuses the Muse's file and is never older than it, so this finds all of them,
 * while the post or Story a Muse was itself made FROM (older than the Muse) is not a copy. Deleted Muses no longer
 * count. A Muse copy's original file is never offered for saving or as a file share (only the rules-checked branded
 * copy of the Muse is: actions/muse-download.ts).
 *
 * Throws when the check fails; callers fail closed (treat the video as a Muse copy).
 */
export async function isMuseCopyVideo(videoUrl: string, createdAt: Date): Promise<boolean> {
  const muse = await prisma.muse.findFirst({
    where: { videoUrl, createdAt: { lte: createdAt } },
    select: { id: true },
  });
  return muse !== null;
}
