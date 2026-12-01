// Rules that follow a video FILE to every copy of it (pure; the server half is video-file-rules-server.ts).
//
// Every copy in the app reuses the file of what it was copied from (a Muse reshared to Home, "Send to a friend", a
// Story made from a Muse, that Story reposted to the feed, a Muse made from any of those), and a copy is never older
// than its source. So the "sources" that bind a piece of content are the Muses (and Stories carrying a Muse's sound
// track) that hold the same file and are as old as that content or older. The post or Story a Muse was itself made
// FROM is older than the Muse, so it isn't bound by it.

export type FileSource = {
  kind: "muse" | "story";
  createdAt: Date;
  authorId: string;
  /** Its sound was replaced (Muse.audioUrl, or a Story carrying a Muse's sound track): the file has the original sound. */
  hasAudio: boolean;
  /** The Muse creator's "Allow others to download my Muses" (always true for a Story). */
  allowsDownloads: boolean;
};

function sourcesFor(sources: readonly FileSource[], createdAt: Date): FileSource[] {
  return sources.filter((s) => s.createdAt.getTime() <= createdAt.getTime());
}

/**
 * Why `viewerId` may not take away (download, attach to a share) the file of content created at `createdAt`, or null.
 * - "audio": any source replaced the sound. Applies to everyone, the file's uploader and the creator included.
 * - "not_allowed": a Muse source whose creator (not the viewer) turned downloads off. The file's original uploader
 *   (`uploaderId`, from the storage key the server issued them, so it can't be claimed) is exempt: someone else's
 *   setting on a copy of their own video never stops them. The exemption never lifts "audio".
 */
export function inheritedFileRefusal(
  sources: readonly FileSource[],
  createdAt: Date,
  viewerId: string,
  uploaderId: string | null,
): "audio" | "not_allowed" | null {
  const binding = sourcesFor(sources, createdAt);
  if (binding.some((s) => s.hasAudio)) return "audio";
  if (uploaderId !== null && viewerId === uploaderId) return null;
  if (binding.some((s) => s.kind === "muse" && s.authorId !== viewerId && !s.allowsDownloads)) return "not_allowed";
  return null;
}

/**
 * Whether content created at `createdAt` holds a copy of a Muse's video (a Muse, or a Story carrying a Muse's sound,
 * as old or older): its original file is then never offered for saving or as a file share.
 */
export function isMuseCopy(sources: readonly FileSource[], createdAt: Date): boolean {
  return sourcesFor(sources, createdAt).some((s) => s.kind === "muse" || s.hasAudio);
}

/** The owner segment of a storage key the server issued (`<kind>/<userId>/<uuid>.<ext>`), or null. */
export function uploaderOfKey(key: string | null): string | null {
  const owner = key?.split("/")[1];
  return owner ? owner : null;
}
