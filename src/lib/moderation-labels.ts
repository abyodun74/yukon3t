import { pagesEn } from "@/lib/i18n/en/pages";
import { categoryName } from "@/lib/notification-notice";

// Turns the raw category tokens produced by moderation.ts (OpenAI's own
// moderation category names, e.g. "sexual", "sexual/minors", plus this app's
// "moderation_api_error" sentinel; older records can also carry "profanity"
// and self-harm names from before the 2026-11-22 narrowing)
// into keys and short human-readable phrases. Reasons are "<where>: <categories>"
// strings ("video frame: sexual/minors", and on older records the removed
// long-video review's "frame@30s: sexual,violence" / "audio: hate"). The
// phrases themselves, in every language, are pages.notifications.notices in
// src/lib/i18n.

// Categories that read the same to the person told about them.
const SAME_AS: Record<string, string> = {
  "self-harm/intent": "self-harm",
  "self-harm/instructions": "self-harm",
};

/**
 * Extracts and dedupes violation-category keys out of "<where>: <categories>"
 * reason strings, e.g. "frame@30s: sexual,violence",
 * "audio: hate", "audio: profanity (word1,word2)". Order-preserving so the
 * most-frequently-flagged category tends to surface first. A key the
 * dictionary doesn't know is kept as found (lowercased).
 */
export function violationKeysFromReasons(reasons: string[]): string[] {
  const keys = new Set<string>();
  for (const reason of reasons) {
    const afterPrefix = reason.includes(":") ? reason.slice(reason.indexOf(":") + 1) : reason;
    const withoutDetail = afterPrefix.replace(/\([^)]*\)/g, "");
    for (const token of withoutDetail.split(",")) {
      const key = token.trim().toLowerCase();
      if (!key) continue;
      keys.add(SAME_AS[key] ?? key);
    }
  }
  return [...keys];
}

/** The same categories as English phrases. */
export function violationLabelsFromReasons(reasons: string[]): string[] {
  const notices = pagesEn.notifications.notices;
  return [...new Set(violationKeysFromReasons(reasons).map((key) => categoryName(key, notices)))];
}
