import { CSAM_MODERATION_CATEGORIES, type MediaModerationCheck } from "@/lib/moderation";

/**
 * What createPost and createMuse do with the child-sexual-abuse-material check on a photo/video upload (each photo and
 * a video's still frame, src/lib/moderation.ts). Pure rules, shared by those actions and the admin moderation page.
 *
 *  - publish: nothing flagged. A moderation API failure (outage, timeout, a refused input) is not a verdict about the
 *    content and is never treated as one: it publishes.
 *  - reject: a picture was flagged `sexual/minors`. The upload is deleted at once and never kept; only an audit record
 *    without the media remains, which the admin page lists under "Rejected automatically".
 *
 * Nothing is held for review any more (owner decision 2026-12-07): everything else publishes immediately and is reviewed
 * only when someone reports it. The hold/scan readers further down stay only so the admin page can still explain the
 * FLAGGED items held before that change; nothing writes those rows now.
 */

/** AuditLog.performedBy sentinel for an automatic CSAM rejection (that column isn't a foreign key). */
export const MEDIA_REJECT_PERFORMED_BY = "system:media-moderation-reject";

export type MediaModerationDecision = { kind: "publish"; reasons: string[] } | { kind: "reject"; reasons: string[] };

/** One line per flagged picture, e.g. "video frame: sexual/minors". */
export function decideMediaModeration(checks: MediaModerationCheck[]): MediaModerationDecision {
  // A failed check says nothing about the content: never a rejection.
  const flagged = checks.filter(
    (check) =>
      !check.result.allowed &&
      !check.result.apiError &&
      check.result.flaggedCategories.some((category) => CSAM_MODERATION_CATEGORIES.has(category)),
  );
  if (flagged.length === 0) return { kind: "publish", reasons: [] };
  const reasons = flagged.map(
    (check) =>
      `${check.source}: ${check.result.flaggedCategories.filter((c) => CSAM_MODERATION_CATEGORIES.has(c)).join(",")}`,
  );
  return { kind: "reject", reasons };
}

// --- AuditLog reason strings -------------------------------------------------
// AuditLog rows point at a user, not at a post, so a held post's id travels in the reason text.

const HOLD_PREFIX = "Media post held for admin review at posting";
const REJECT_PREFIX = "Media upload rejected and deleted at posting";

export function mediaRejectAuditReason(mediaType: string, reasons: string[]): string {
  return `${REJECT_PREFIX} (${mediaType}, must-delete category, media not kept): ${reasons.join("; ")}`;
}

// --- Readers for rows written before 2026-12-07 ------------------------------
// The automatic holds (at posting, by the Hive video scan) are gone; these only read the rows they left so
// /admin/moderation can still say why an old FLAGGED item is hidden while an admin publishes or removes it.

/** performedBy of a hold at posting (createPost / createMuse, before 2026-12-07). */
export const MEDIA_HOLD_PERFORMED_BY = "system:media-moderation-hold";
/** Written by the even older 14-day expiry sweep; the admin page still lists those rows. */
export const MEDIA_HOLD_EXPIRED_PERFORMED_BY = "system:media-hold-expired";

/** The held Muse's id out of a hold reason string, or null. */
export function museIdFromMediaAuditReason(reason: string): string | null {
  if (!reason.startsWith(HOLD_PREFIX)) return null;
  const match = /\(muse:([A-Za-z0-9_-]+), VIDEO\)/.exec(reason);
  return match ? match[1] : null;
}

/** The held post's id out of a hold reason string, or null. */
export function postIdFromMediaAuditReason(reason: string): string | null {
  const match = /\(post:([A-Za-z0-9_-]+)[,)]/.exec(reason);
  return match ? match[1] : null;
}

/** The "<where>: <categories>" lines back out of a hold or rejection reason string. */
export function reasonsFromMediaAuditReason(reason: string): string[] {
  const start = reason.indexOf("): ");
  if (start === -1) return [];
  return reason
    .slice(start + 3)
    .split("; ")
    .map((part) => part.trim())
    .filter(Boolean);
}

/** The media type out of either reason string ("VIDEO", "IMAGE"), or null. */
export function mediaTypeFromMediaAuditReason(reason: string): string | null {
  const match = /\((?:post:[A-Za-z0-9_-]+, )?([A-Z]+)[,)]/.exec(reason);
  return match ? match[1] : null;
}

// --- Video scan holds (the removed moderate-videos cron) ---------------------

/** Every performedBy the removed moderate-videos cron wrote its hold rows under (scan failed; unsure or flagged). */
export const VIDEO_SCAN_HOLD_PERFORMED_BY_ALL: readonly string[] = [
  "system:video-scan-failed-hold",
  "system:video-scan-review-hold",
];

const VIDEO_SCAN_FAILED_REASON = "automatic video scan could not process this file";
const VIDEO_SCAN_UNSURE_REASON = "automatic video scan was unsure";
const VIDEO_SCAN_FLAGGED_REASON = "automatic video scan flagged this video";

const SCAN_FAILED_PREFIX = `Video held for admin review: ${VIDEO_SCAN_FAILED_REASON}`;
const UNSURE_PREFIX = `Video held for admin review: ${VIDEO_SCAN_UNSURE_REASON}`;
const FLAGGED_PREFIX = `Video held for admin review: ${VIDEO_SCAN_FLAGGED_REASON}`;

export type VideoScanHoldKind = "post" | "comment" | "muse";
export type VideoScanHoldType = "scan_failed" | "unsure" | "flagged";

/** Which kind of video scan hold a reason string records, or null for any other string. */
export function videoScanHoldTypeFromAuditReason(reason: string): VideoScanHoldType | null {
  if (reason.startsWith(SCAN_FAILED_PREFIX)) return "scan_failed";
  if (reason.startsWith(UNSURE_PREFIX)) return "unsure";
  if (reason.startsWith(FLAGGED_PREFIX)) return "flagged";
  return null;
}

/**
 * The line /admin/moderation shows first for a video scan hold, from its audit reason, e.g. "Held for review:
 * automatic video scan was unsure — too dark to tell". The detail is the part after "(kind:id, VIDEO): ".
 */
export function videoScanHoldHeadline(reason: string): string {
  const detail = reasonsFromMediaAuditReason(reason).join("; ");
  switch (videoScanHoldTypeFromAuditReason(reason)) {
    case "unsure":
      return `Held for review: ${VIDEO_SCAN_UNSURE_REASON} — ${detail || "no reason given"}`;
    case "flagged":
      return `Hidden: ${VIDEO_SCAN_FLAGGED_REASON} — ${detail || "flagged"}`;
    default:
      return `Held for review: ${VIDEO_SCAN_FAILED_REASON}`;
  }
}

/** The held item out of a video scan hold reason string (any of the three kinds), or null. */
export function videoScanHoldTargetFromAuditReason(reason: string): { kind: VideoScanHoldKind; id: string } | null {
  const match = /\((post|comment|muse):([A-Za-z0-9_-]+), VIDEO\)/.exec(reason);
  return match ? { kind: match[1] as VideoScanHoldKind, id: match[2] } : null;
}

/** Map key for a held item: "post:<id>", "comment:<id>", "muse:<id>". */
export function videoScanHoldKey(kind: VideoScanHoldKind, id: string): string {
  return `${kind}:${id}`;
}
