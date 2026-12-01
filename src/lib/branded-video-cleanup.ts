import { prisma } from "@/lib/prisma";
import { deleteObject, keyFromPublicUrl } from "@/lib/storage";
import { deleteStreamVideo, isStreamConfigured } from "@/lib/cloudflare-stream";
import { brandedKeyFor } from "@/lib/branded-video";
import { findReferencedUrls } from "@/lib/upload-records";

/** The R2 keys a rendition's branded copy can live under: its recorded output, and the key it is always written to. */
function brandedKeys(row: { sourceUrl: string; outputUrl: string | null }): string[] {
  const keys = new Set<string>();
  const sourceKey = keyFromPublicUrl(row.sourceUrl);
  if (sourceKey) keys.add(brandedKeyFor(sourceKey));
  const outputKey = row.outputUrl ? keyFromPublicUrl(row.outputUrl) : null;
  if (outputKey) keys.add(outputKey);
  return [...keys];
}

/**
 * Deletes the branded copy of each source video whose own file has just been deleted: its BrandedVideoRendition row,
 * the `<key>.branded.mp4` object and any temporary Cloudflare Stream copy still encoding. Call it ONLY for sources
 * whose file was deleted (never for one still referenced), so a branded copy goes exactly when its source does.
 *
 * The row is deleted before the files: a render still running finds no row when it finishes and deletes its own
 * output (getOrAdvanceBrandedVideo), so nothing is left behind whichever order the two land in. Never throws.
 */
export async function deleteBrandedCopies(sourceUrls: readonly string[]): Promise<void> {
  const urls = [...new Set(sourceUrls)];
  if (urls.length === 0) return;
  try {
    const rows = await prisma.brandedVideoRendition.findMany({
      where: { sourceUrl: { in: urls } },
      select: { id: true, sourceUrl: true, outputUrl: true, streamUid: true },
    });
    if (rows.length === 0) return;
    await prisma.brandedVideoRendition.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
    await Promise.all(
      rows.map(async (row) => {
        await Promise.all(brandedKeys(row).map((key) => deleteObject(key)));
        if (row.streamUid && isStreamConfigured()) await deleteStreamVideo(row.streamUid);
      }),
    );
  } catch (err) {
    console.error("[branded-video] couldn't delete branded copies", err);
  }
}

/**
 * Whether anything still uses `sourceUrl` (the same check deleteMediaIfUnreferenced makes). A failed check counts as
 * still used: a leftover branded copy is harmless, deleting one a live video needs is not.
 */
export async function isSourceStillReferenced(sourceUrl: string): Promise<boolean> {
  try {
    return (await findReferencedUrls([sourceUrl])).has(sourceUrl);
  } catch (err) {
    console.error("[branded-video] reference check failed, keeping the branded copy", err);
    return true;
  }
}
