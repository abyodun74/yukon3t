"use server";

import { z } from "zod";
import { requireVerifiedUser } from "@/lib/auth-guards";
import { checkRateLimit } from "@/lib/rate-limit";
import { getOrAdvanceBrandedVideo, isBrandingConfigured, type BrandedVideoResult } from "@/lib/branded-video-service";
import { brandablePostVideo } from "@/lib/branded-video-access";
import { captureError } from "@/lib/error-tracking";

// Bounds a single call's own Cloudflare Stream round-trip — the client's own
// poll loop (src/lib/branded-video-client.ts) is what provides the overall
// wait, this only stops one call from hanging the request indefinitely.
const REQUEST_TIMEOUT_MS = 12_000;

const postIdSchema = z.string().cuid();

/**
 * On-demand entry point for branding a video before a native share attaches
 * it — see branded-video-service.ts's own doc comment for the full picture.
 * Called repeatedly by the client's short poll loop while "Share via
 * device" shows "Preparing…"; each call both checks and opportunistically
 * advances the underlying job by one step, so the very first call already
 * starts the Cloudflare Stream copy rather than waiting for the next
 * brand-shared-videos cron tick.
 *
 * Takes the post, never a URL: the video is the one that post holds, and only when the caller may see it
 * (brandablePostVideo); anything else answers "unavailable", exactly like a missing one. "link_only": the post is a
 * Muse reshare whose file this viewer may not take (the Muse's own rules), so the share carries the link and no file.
 * A Muse's own share sheet uses prepareMuseDownload instead.
 *
 * Every answer says whether the client may fall back to the post's ORIGINAL file when no branded copy comes in time
 * (`fallback`): never for a copy of a Muse's video (video-file-rules.ts isMuseCopy), nor when the check itself failed, nor for a
 * post the viewer can't see. The client also never falls back without such an answer (a thrown call, no answer yet).
 */
export async function getBrandedVideoStatus(
  postId: string,
): Promise<(BrandedVideoResult | { status: "link_only" }) & { fallback: boolean }> {
  const user = await requireVerifiedUser();

  if (!postIdSchema.safeParse(postId).success) return { status: "unavailable", fallback: false };

  // Judged before anything that can answer "pending" or "unavailable", so a link-only video is never handed out
  // through a busy limiter or missing configuration.
  let video: Awaited<ReturnType<typeof brandablePostVideo>>;
  try {
    video = await brandablePostVideo(user.id, postId);
  } catch (err) {
    console.error("[getBrandedVideoStatus] access check failed", err);
    await captureError(err, { action: "getBrandedVideoStatus", postId });
    return { status: "unavailable", fallback: false };
  }
  if (!video) return { status: "unavailable", fallback: false };
  if (video.kind === "link_only") return { status: "link_only", fallback: false };
  const fallback = !video.museCopy;

  const allowed = await checkRateLimit("brandedVideo", user.id);
  if (!allowed) return { status: "pending", fallback };

  if (!isBrandingConfigured()) return { status: "unavailable", fallback };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return { ...(await getOrAdvanceBrandedVideo(video.url, controller.signal, { create: true })), fallback };
  } catch (err) {
    console.error("[getBrandedVideoStatus] failed", err);
    await captureError(err, { action: "getBrandedVideoStatus", postId });
    return { status: "pending", fallback };
  } finally {
    clearTimeout(timeout);
  }
}
