import { prisma } from "@/lib/prisma";
import { isStreamConfigured } from "@/lib/cloudflare-stream";
import { advanceBranding, MAX_BRANDING_ATTEMPTS } from "@/lib/branded-video";
import { productionBrandingDeps } from "@/lib/branded-video-db";
import { deleteObject, keyFromPublicUrl } from "@/lib/storage";
import { deleteStreamVideo } from "@/lib/cloudflare-stream";
import { isSourceStillReferenced } from "@/lib/branded-video-cleanup";

export type BrandedVideoResult =
  | { status: "ready"; url: string }
  | { status: "pending" }
  | { status: "failed" }
  /** Cloudflare Stream or the watermark profile isn't configured — caller should fall back to the unwatermarked original immediately, not poll. */
  | { status: "unavailable" };

/** True once both Cloudflare Stream and a watermark profile are configured — see scripts/upload-cloudflare-watermark.mjs for the one-time profile setup this env var comes from. */
export function isBrandingConfigured(): boolean {
  return isStreamConfigured() && Boolean(process.env.CLOUDFLARE_STREAM_WATERMARK_UID);
}

/**
 * Finds (or creates) this video's BrandedVideoRendition row, advances it by
 * one step, and returns its current status — the single entry point both
 * the on-demand server action (src/app/actions/branded-video.ts, called
 * from a native-share attempt) and the brand-shared-videos cron (the
 * authoritative sweeper for anything a share request didn't finish
 * advancing itself) share, so there's exactly one place this state machine
 * is actually driven from.
 *
 * Deliberately does no row-claiming/locking the way the cron's own
 * `driveConversion` does for VideoConversion — this is a low-stakes,
 * best-effort feature (worst case of a rare double-call race is one wasted
 * extra Cloudflare Stream copy, not a correctness bug, since every step is
 * itself idempotent-safe: creating a second Stream copy for the same source
 * just means the first one's uid gets overwritten and never cleaned up,
 * acceptable for how infrequently this actually happens at this feature's
 * expected volume).
 */
export async function getOrAdvanceBrandedVideo(
  sourceUrl: string,
  signal: AbortSignal,
  // Only a caller that has just checked a viewer may see content using `sourceUrl` starts a new job; the cron only
  // continues existing rows, so a row deleted with its source (deleteBrandedCopies) is never brought back.
  { create }: { create: boolean },
): Promise<BrandedVideoResult> {
  const watermarkUid = process.env.CLOUDFLARE_STREAM_WATERMARK_UID;
  if (!isStreamConfigured() || !watermarkUid) return { status: "unavailable" };

  let row = await prisma.brandedVideoRendition.findUnique({ where: { sourceUrl } });
  if (!row && !create) return { status: "failed" };
  if (!row) {
    try {
      row = await prisma.brandedVideoRendition.create({ data: { sourceUrl } });
    } catch {
      // Lost a create race against a concurrent call for the same video — read back what won.
      row = await prisma.brandedVideoRendition.findUnique({ where: { sourceUrl } });
      if (!row) return { status: "pending" };
    }
  }

  if (row.status === "DONE" && row.outputUrl) return { status: "ready", url: row.outputUrl };
  if (row.status === "FAILED") return { status: "failed" };

  const deps = productionBrandingDeps(signal, watermarkUid);
  const step = await advanceBranding({ sourceUrl, streamUid: row.streamUid, attempts: row.attempts }, deps);

  if (step.kind === "done") {
    // Guarded on the row still being there: deleteBrandedCopies deletes it (before the files) when the source is
    // deleted, so a render finishing after that finds nothing to update and removes its own output. The reference
    // check covers a source deleted while this job was being set up.
    const { count } = await prisma.brandedVideoRendition.updateMany({
      where: { id: row.id },
      data: { status: "DONE", outputUrl: step.outputUrl, streamUid: null, lastError: null },
    });
    if (count === 0 || !(await isSourceStillReferenced(sourceUrl))) {
      await prisma.brandedVideoRendition.deleteMany({ where: { id: row.id } });
      const outputKey = keyFromPublicUrl(step.outputUrl);
      if (outputKey) await deleteObject(outputKey);
      return { status: "failed" };
    }
    return { status: "ready", url: step.outputUrl };
  }
  if (step.kind === "failed") {
    const { count } = await prisma.brandedVideoRendition.updateMany({
      where: { id: row.id },
      data: { ...step.patch, lastError: step.reason.slice(0, 200), status: step.terminal ? "FAILED" : "PENDING" },
    });
    if (count === 0) return { status: "failed" };
    if (step.terminal) console.error(`[branded-video] giving up on ${sourceUrl} after ${MAX_BRANDING_ATTEMPTS} attempts: ${step.reason}`);
    return step.terminal ? { status: "failed" } : { status: "pending" };
  }
  if (Object.keys(step.patch).length > 0) {
    const { count } = await prisma.brandedVideoRendition.updateMany({ where: { id: row.id }, data: step.patch });
    if (count === 0) {
      // Deleted with its source while this step started a Stream copy: that copy has no row to finish it.
      if (step.patch.streamUid) await deleteStreamVideo(step.patch.streamUid);
      return { status: "failed" };
    }
  }
  return { status: "pending" };
}
