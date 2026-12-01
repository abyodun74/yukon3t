"use server";

import { z } from "zod";
import { requireVerifiedUser } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { checkRateLimit } from "@/lib/rate-limit";
import { getOrAdvanceBrandedVideo, isBrandingConfigured } from "@/lib/branded-video-service";
import { museFileAccess } from "@/lib/muse-download-server";
import type { MuseDownloadAnswer } from "@/lib/muse-download";
import { captureError } from "@/lib/error-tracking";

// Bounds one call's Cloudflare round trip; the client's "Preparing…" loop (muse-download-client.ts) is the overall wait.
const REQUEST_TIMEOUT_MS = 12_000;

const museIdSchema = z.string().cuid();

/**
 * The yukon3t-branded copy of a Muse's video, for Download and for attaching to a device share. Signed-in verified
 * members only; the Muse must be visible to them and its file theirs to take (museFileAccess: PUBLISHED, not blocked
 * either way, an uploaded VIDEO without replacement audio, and the creator allows downloads unless it's their own).
 *
 * Answers "ready" with the branded copy's URL, "pending" while it is being made (the caller asks again), or
 * "unavailable" with a reason. Never the original file: a copy that can't be made is "unavailable", not a fallback.
 * The first call for a video starts its branded copy (a Cloudflare Stream encode); later calls advance it a step.
 *
 * Rate limits: `museDownload` for a call that hands a download out or starts a new copy, `museDownloadPoll` for the
 * calls made while a copy is being prepared, so a slow encode is never cut off by its own polling.
 */
export async function prepareMuseDownload(museId: string): Promise<MuseDownloadAnswer> {
  const user = await requireVerifiedUser();

  if (!museIdSchema.safeParse(museId).success) return { status: "unavailable", reason: "not_found" };

  let access: Awaited<ReturnType<typeof museFileAccess>>;
  try {
    access = await museFileAccess(user.id, museId);
  } catch (err) {
    // Can't tell whether the file may leave: it doesn't.
    console.error("[prepareMuseDownload] access check failed", err);
    return { status: "unavailable", reason: "failed" };
  }
  if (!access.ok) return { status: "unavailable", reason: access.reason };
  if (!isBrandingConfigured()) return { status: "unavailable", reason: "not_configured" };

  const rendition = await prisma.brandedVideoRendition.findUnique({
    where: { sourceUrl: access.videoUrl },
    select: { status: true },
  });
  if (rendition?.status === "FAILED") return { status: "unavailable", reason: "failed" };
  const polling = rendition?.status === "PENDING";
  if (!(await checkRateLimit(polling ? "museDownloadPoll" : "museDownload", user.id))) {
    return { status: "unavailable", reason: "rate_limited" };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const result = await getOrAdvanceBrandedVideo(access.videoUrl, controller.signal, { create: true });
    if (result.status === "ready") return { status: "ready", url: result.url };
    if (result.status === "pending") return { status: "pending" };
    return { status: "unavailable", reason: result.status === "unavailable" ? "not_configured" : "failed" };
  } catch (err) {
    console.error("[prepareMuseDownload] failed", err);
    await captureError(err, { action: "prepareMuseDownload", museId });
    return { status: "pending" };
  } finally {
    clearTimeout(timeout);
  }
}
