"use server";

import { z } from "zod";
import { requireVerifiedUser } from "@/lib/auth-guards";
import { checkRateLimit } from "@/lib/rate-limit";
import { getOrAdvanceBrandedVideo, isBrandingConfigured, type BrandedVideoResult } from "@/lib/branded-video-service";
import { brandableVideoUrlFor } from "@/lib/branded-video-access";
import { captureError } from "@/lib/error-tracking";

// Bounds a single call's own Cloudflare Stream round-trip — the client's own
// poll loop (src/lib/branded-video-client.ts) is what provides the overall
// wait, this only stops one call from hanging the request indefinitely.
const REQUEST_TIMEOUT_MS = 12_000;

const targetSchema = z.object({ kind: z.enum(["post", "muse"]), id: z.string().cuid() });

export type BrandedVideoTarget = z.infer<typeof targetSchema>;

/**
 * On-demand entry point for branding a video before a native share attaches
 * it — see branded-video-service.ts's own doc comment for the full picture.
 * Called repeatedly by the client's short poll loop while "Share via
 * device" shows "Preparing…"; each call both checks and opportunistically
 * advances the underlying job by one step, so the very first call already
 * starts the Cloudflare Stream copy rather than waiting for the next
 * brand-shared-videos cron tick.
 *
 * Takes the post or Muse, never a URL: the video is the one that content holds, and only when the caller may see it
 * (brandableVideoUrlFor). Anything else answers "unavailable", exactly like a missing one.
 */
export async function getBrandedVideoStatus(target: BrandedVideoTarget): Promise<BrandedVideoResult> {
  const user = await requireVerifiedUser();

  const parsed = targetSchema.safeParse(target);
  if (!parsed.success) return { status: "unavailable" };

  const allowed = await checkRateLimit("brandedVideo", user.id);
  if (!allowed) return { status: "pending" };

  if (!isBrandingConfigured()) return { status: "unavailable" };

  const sourceUrl = await brandableVideoUrlFor(user.id, parsed.data);
  if (!sourceUrl) return { status: "unavailable" };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await getOrAdvanceBrandedVideo(sourceUrl, controller.signal, { create: true });
  } catch (err) {
    console.error("[getBrandedVideoStatus] failed", err);
    await captureError(err, { action: "getBrandedVideoStatus", kind: parsed.data.kind, id: parsed.data.id });
    return { status: "pending" };
  } finally {
    clearTimeout(timeout);
  }
}
