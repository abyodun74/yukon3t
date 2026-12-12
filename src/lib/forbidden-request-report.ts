import { captureError } from "@/lib/error-tracking";

const lastReportedAt = new Map<string, number>();
const REPORT_EVERY_MS = 10 * 60_000;

type HeaderReader = { get(name: string): string | null };

/**
 * A POST route refused a request at the same-origin guard (403 `forbidden`). From a real browser that means the page's
 * Origin and the host it reached us on disagree (a proxy rewriting Host, a www/apex mix-up, an unlisted preview host) or
 * the custom header was stripped: every post and upload from that setup fails, so it must be visible. Logs hostnames
 * and whether the header was present, never cookies or bodies; at most one report per route per 10 minutes per instance.
 */
export function reportForbiddenRequest(tag: string, headers: HeaderReader, now: number = Date.now()): void {
  const last = lastReportedAt.get(tag);
  if (last !== undefined && now - last < REPORT_EVERY_MS) return;
  lastReportedAt.set(tag, now);
  const context = {
    route: tag,
    origin: headers.get("origin"),
    host: headers.get("host"),
    forwardedHost: headers.get("x-forwarded-host"),
    hasGuardHeader: headers.get("x-yk-upload") === "1",
  };
  console.warn(`[${tag}] same-origin guard refused a request`, context);
  void captureError(new Error("same-origin guard refused a request"), context, { fingerprint: ["same-origin-guard", tag] });
}
