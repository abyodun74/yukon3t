import { prisma } from "@/lib/prisma";
import { keyFromPublicUrl } from "@/lib/storage";
import { inheritedFileRefusal, uploaderOfKey, type FileSource } from "@/lib/video-file-rules";

/**
 * The FileSources (video-file-rules.ts) of every file in `urls`, in two queries whatever the number of files (a feed
 * page asks once). Throws if a query fails; callers fail closed.
 */
export async function loadFileSources(urls: readonly string[]): Promise<Map<string, FileSource[]>> {
  const list = [...new Set(urls)];
  const out = new Map<string, FileSource[]>(list.map((u) => [u, []]));
  if (list.length === 0) return out;
  const [muses, stories] = await Promise.all([
    prisma.muse.findMany({
      where: { videoUrl: { in: list } },
      select: {
        videoUrl: true,
        createdAt: true,
        authorId: true,
        audioUrl: true,
        author: { select: { allowMuseDownloads: true } },
      },
    }),
    prisma.story.findMany({
      where: { mediaUrl: { in: list }, audioUrl: { not: null } },
      select: { mediaUrl: true, createdAt: true, authorId: true },
    }),
  ]);
  for (const m of muses) {
    if (!m.videoUrl) continue;
    out.get(m.videoUrl)?.push({
      kind: "muse",
      createdAt: m.createdAt,
      authorId: m.authorId,
      hasAudio: Boolean(m.audioUrl),
      allowsDownloads: m.author.allowMuseDownloads,
    });
  }
  for (const s of stories) {
    if (!s.mediaUrl) continue;
    out.get(s.mediaUrl)?.push({ kind: "story", createdAt: s.createdAt, authorId: s.authorId, hasAudio: true, allowsDownloads: true });
  }
  return out;
}

/** The uploader of a file in our public bucket (the owner in the key the server issued), or null. */
export function fileUploader(url: string): string | null {
  return uploaderOfKey(keyFromPublicUrl(url));
}

/** inheritedFileRefusal for one file, read from the database. Throws if the read fails (callers fail closed). */
export async function fileRefusalFor(videoUrl: string, createdAt: Date, viewerId: string) {
  const sources = (await loadFileSources([videoUrl])).get(videoUrl) ?? [];
  return inheritedFileRefusal(sources, createdAt, viewerId, fileUploader(videoUrl));
}
