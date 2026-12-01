"use client";

import { getBrandedVideoStatus } from "@/app/actions/branded-video";

const POLL_INTERVAL_MS = 2500;
// Most videos this app shares are short (a Story/Muse clip, a post video) —
// Cloudflare Stream typically encodes those well within this window. A
// longer video that doesn't finish in time is shared unwatermarked only when
// the server said it may be (see `fallback` below) — the brand-shared-videos
// cron finishes the job in the background regardless, so the *next* time that
// same video is shared it's already branded and this returns instantly.
const MAX_WAIT_MS = 20_000;

export type ResolvedShareVideo =
  | { kind: "file"; url: string }
  /** No file: "rule" = this video may only be shared as a link; "not_ready" = no branded copy in time, none allowed instead. */
  | { kind: "link"; reason: "rule" | "not_ready" };

type StatusAnswer = Awaited<ReturnType<typeof getBrandedVideoStatus>>;

/**
 * For a post's device share: the yukon3t-watermarked copy of the video post `postId` holds, if Cloudflare Stream can
 * produce one within a short bounded wait. Otherwise the original `sourceUrl` ONLY when the server's latest answer
 * allowed that (`fallback: true`, never for a copy of a Muse's video); with no answer at all (every call threw) or a
 * refusal, the share carries the link alone. Never throws. A Muse's own share sheet doesn't use this
 * (muse-download-client.ts, no fallback at all).
 */
export async function resolveBrandedVideoUrl(
  postId: string,
  sourceUrl: string,
  ask: (postId: string) => Promise<StatusAnswer> = getBrandedVideoStatus,
  timing: { waitMs: number; intervalMs: number } = { waitMs: MAX_WAIT_MS, intervalMs: POLL_INTERVAL_MS },
): Promise<ResolvedShareVideo> {
  const deadline = Date.now() + timing.waitMs;
  let fallback = false;
  const giveUp = (): ResolvedShareVideo =>
    fallback ? { kind: "file", url: sourceUrl } : { kind: "link", reason: "not_ready" };
  while (Date.now() < deadline) {
    let result: StatusAnswer;
    try {
      result = await ask(postId);
    } catch {
      return giveUp();
    }
    fallback = result.fallback === true;
    if (result.status === "ready") return { kind: "file", url: result.url };
    if (result.status === "link_only") return { kind: "link", reason: "rule" };
    if (result.status === "failed" || result.status === "unavailable") return giveUp();
    await new Promise((resolve) => setTimeout(resolve, timing.intervalMs));
  }
  return giveUp();
}
