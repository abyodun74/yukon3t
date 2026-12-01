"use client";

import { prepareMuseDownload } from "@/app/actions/muse-download";
import {
  MUSE_DOWNLOAD_POLL_MS,
  museDownloadNextStep,
  type MuseDownloadAnswer,
} from "@/lib/muse-download";

export type BrandedMuseVideo =
  | { kind: "ready"; url: string }
  | { kind: "timeout" }
  | { kind: "unavailable"; reason: Extract<MuseDownloadAnswer, { status: "unavailable" }>["reason"] }
  | { kind: "error" }
  | { kind: "cancelled" };

/**
 * The yukon3t-branded copy of a Muse's video, asked for every MUSE_DOWNLOAD_POLL_MS while it is being made, for up
 * to MUSE_DOWNLOAD_MAX_WAIT_MS ("Preparing…"); then "timeout" (the caller offers to try again; the copy keeps being
 * made by the brand-shared-videos cron, so a later try is usually instant). Never the original file. Never throws.
 */
export async function prepareBrandedMuseVideo(
  museId: string,
  isCancelled: () => boolean = () => false,
): Promise<BrandedMuseVideo> {
  const startedAt = Date.now();
  for (;;) {
    let answer: MuseDownloadAnswer;
    try {
      answer = await prepareMuseDownload(museId);
    } catch {
      return { kind: "error" };
    }
    if (isCancelled()) return { kind: "cancelled" };
    const step = museDownloadNextStep(answer, Date.now() - startedAt);
    if (answer.status === "ready" && step === "ready") return { kind: "ready", url: answer.url };
    if (answer.status === "unavailable") return { kind: "unavailable", reason: answer.reason };
    if (step === "timeout") return { kind: "timeout" };
    await new Promise((resolve) => setTimeout(resolve, MUSE_DOWNLOAD_POLL_MS));
    if (isCancelled()) return { kind: "cancelled" };
  }
}
