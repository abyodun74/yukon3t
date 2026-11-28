"use client";

import { Capacitor } from "@capacitor/core";
import { captureError } from "@/lib/error-tracking";
import { capturePostHogEvent } from "@/lib/posthog-client";
import { mediaDiagnostic } from "@/lib/media-file";

/** The lease-timeout fields passed on, each prefixed `lease_` in the event. */
export const LEASE_TIMEOUT_FIELDS = [
  "phase",
  "elapsed",
  "lease",
  "overrun",
  "timerLate",
  "hiddenDuring",
  "hiddenFor",
  "hiddenAtTimeout",
  "online",
] as const;
const LEASE_VALUE = /^[a-z0-9+<>-]{1,32}$/i;

/** Only known keys with short bucket / fixed-word values; anything else is dropped. */
export function leaseTimeoutFields(input: Partial<Record<string, unknown>> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input || typeof input !== "object") return out;
  for (const key of LEASE_TIMEOUT_FIELDS) {
    const v = input[key];
    if (typeof v === "string" && LEASE_VALUE.test(v)) out[`lease_${key}`] = v;
  }
  return out;
}

/**
 * Reports one failed step of a photo/video upload (Story composer, share-in sheet, post composer) so the next failure on a real
 * phone is diagnosable: PostHog `media_upload_failed` and a Sentry event, both carrying only mediaDiagnostic's
 * coarse fields (surface, step, error code, kind, a known MIME type or "other", a known extension or "other", size
 * and duration buckets, platform). Never the file name, its bytes, a URL or a storage key. Never throws.
 */
export function reportMediaUploadFailure(input: {
  surface: "story" | "share-target" | "post";
  step: string;
  code: string;
  file?: File | null;
  duration?: number | null;
  /** Which try of the same draft this was (1, 2, 3+): tells "failed once" from "kept failing after a failure". */
  attempt?: number | null;
  /** Whether this try reused the previous try's idempotency key (its outcome was unknown). */
  reusedKey?: boolean | null;
  /**
   * Post composer, lease ran out only: the attempt's coarse facts (post-submit-attempt.ts LeaseTimeoutDiagnostics).
   * Only the known keys, and only short fixed words / buckets, are passed on.
   */
  leaseTimeout?: Partial<Record<(typeof LEASE_TIMEOUT_FIELDS)[number], string>> | null;
}) {
  try {
    const props = mediaDiagnostic({
      surface: input.surface,
      step: input.step,
      code: input.code,
      reportedType: input.file?.type ?? null,
      name: input.file?.name ?? null,
      size: input.file?.size ?? null,
      duration: input.duration ?? null,
      platform: Capacitor.getPlatform(),
    });
    const extra: Record<string, string> = {};
    if (typeof input.attempt === "number" && input.attempt > 0) extra.attempt = input.attempt >= 3 ? "3+" : String(input.attempt);
    if (typeof input.reusedKey === "boolean") extra.reusedKey = input.reusedKey ? "yes" : "no";
    const lease = leaseTimeoutFields(input.leaseTimeout);
    // The core fields win over anything with the same name.
    const event = { ...lease, ...props, ...extra };
    capturePostHogEvent("media_upload_failed", event);
    void captureError(new Error(`media_upload_failed:${props.surface}:${props.step}:${props.code}`), event);
  } catch {
    // Reporting must never become a new failure.
  }
}
