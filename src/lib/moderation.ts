import { captureError } from "@/lib/error-tracking";

/**
 * The one automatic content check left (owner decision 2026-12-07): images and video still frames are checked for
 * child sexual abuse material (OpenAI moderation's `sexual/minors` category) and, if flagged, rejected and deleted at
 * once. Nothing else is checked before it appears: no text, no other category, no video-body scan. Everything else is
 * reviewed only when someone reports it (src/app/actions/reports.ts, /admin/moderation).
 */

export type ModerationResult = {
  allowed: boolean;
  flaggedCategories: string[];
  // Set when the check itself didn't run. "rejected": OpenAI refused this
  // particular input (HTTP 400), so asking again gives the same answer.
  // "unavailable": outage, rate limit, timeout — worth retrying later.
  apiError?: "rejected" | "unavailable";
};

// A stalled/slow OpenAI response would otherwise hold the calling write
// action open for as long as the API takes. Bounding it caps that worst case;
// a timeout is treated the same as any other API error below.
const MODERATION_TIMEOUT_MS = 8000;

// Content that fails open here publishes unchecked, so make it visible.
// Fire-and-forget: captureError never throws, and the caller shouldn't wait on it.
function reportModerationFailOpen(reason: string, error?: unknown, detail?: string) {
  console.error(`[moderation] callModerationApi failed open: ${reason}${detail ? ` (${detail})` : ""}`);
  void captureError(error ?? new Error(`Moderation API failed open: ${reason}`), {
    where: "callModerationApi",
    reason,
    detail,
  });
}

// OpenAI's own explanation of a non-2xx response (e.g. which part of the
// input it refused) — without it an "HTTP 400" report can't be acted on.
async function moderationErrorDetail(res: Response): Promise<string | undefined> {
  try {
    const body = await res.json();
    const message = body?.error?.message;
    return typeof message === "string" ? message.slice(0, 300) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The only OpenAI moderation category this app acts on: sexual content involving minors. Every other category OpenAI
 * returns (and its own overall `flagged`) is ignored.
 */
export const CSAM_MODERATION_CATEGORIES: ReadonlySet<string> = new Set(["sexual/minors"]);

/** The categories in `allowlist` that OpenAI's `categories` object marks true, in allowlist order. Pure. */
export function flaggedModerationCategories(categories: unknown, allowlist: ReadonlySet<string>): string[] {
  if (!categories || typeof categories !== "object") return [];
  const record = categories as Record<string, unknown>;
  return [...allowlist].filter((category) => record[category] === true);
}

async function callImageModerationApi(url: string): Promise<ModerationResult> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return { allowed: true, flaggedCategories: [] };
  }

  const timeoutController = new AbortController();
  const timeout = setTimeout(() => timeoutController.abort(), MODERATION_TIMEOUT_MS);

  try {
    const res = await fetch("https://api.openai.com/v1/moderations", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ model: "omni-moderation-latest", input: [{ type: "image_url", image_url: { url } }] }),
      signal: timeoutController.signal,
    });

    if (!res.ok) {
      // An API failure is never a flag: the caller decides whether that fails open (everywhere but view-once) or
      // refuses (view-once, where nothing is left to review afterwards).
      reportModerationFailOpen(`HTTP ${res.status}`, undefined, await moderationErrorDetail(res));
      return {
        allowed: true,
        flaggedCategories: ["moderation_api_error"],
        apiError: res.status === 400 ? "rejected" : "unavailable",
      };
    }

    const data = await res.json();
    const flaggedCategories = flaggedModerationCategories(data.results?.[0]?.categories, CSAM_MODERATION_CATEGORIES);
    return flaggedCategories.length > 0 ? { allowed: false, flaggedCategories } : { allowed: true, flaggedCategories: [] };
  } catch (err) {
    // Covers both a real network/API error and the timeout abort above.
    reportModerationFailOpen(timeoutController.signal.aborted ? "timeout" : "network error", err);
    return { allowed: true, flaggedCategories: ["moderation_api_error"], apiError: "unavailable" };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * The child-sexual-abuse-material check on one image (a photo, or the still frame that stands in for a video): only
 * `sexual/minors` refuses it. Allowed without an OPENAI_API_KEY (local dev); production must set it. An API failure
 * comes back allowed with `apiError` set, never as a flag. For an animated GIF OpenAI only looks at the first frame.
 */
export async function moderateImage(url: string): Promise<ModerationResult> {
  return callImageModerationApi(url);
}

/** One labelled check out of csamMediaChecks: which picture it was ("photo 2", "video frame"). */
export type MediaModerationCheck = { source: string; result: ModerationResult };

/** Each attached image and a video's still frame checked separately (moderateImage), each labelled with what it was. */
export async function csamMediaChecks({
  imageUrls = [],
  thumbnailUrl,
}: {
  imageUrls?: string[];
  thumbnailUrl?: string | null;
}): Promise<MediaModerationCheck[]> {
  const labelled: Array<{ source: string; url: string }> = [
    ...imageUrls.map((url, i) => ({ source: imageUrls.length > 1 ? `photo ${i + 1}` : "photo", url })),
    ...(thumbnailUrl ? [{ source: "video frame", url: thumbnailUrl }] : []),
  ];
  const results = await Promise.all(labelled.map((check) => moderateImage(check.url)));
  return labelled.map((check, i) => ({ source: check.source, result: results[i] }));
}
