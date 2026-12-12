// What one try of "create a Story / Muse / Collab" means, and what to do next. Pure and client-safe, so the retry loop
// (posting-client.ts) and every composer read an outcome the same way instead of each guessing from a thrown error (the
// old catch blocks called ANY throw "couldn't reach the server").
//
// The routes behind this (POST /api/stories, /api/muse, /api/collab, like /api/posts) answer in one of these shapes:
//   - 2xx JSON `{ error: null, ... }`: created (or already created: the same clientRequestId answers success again);
//   - 2xx JSON `{ error: "<code>" }`: the server's verdict, final (moderation, too_large, invalid...), except
//     `server_error` (the write failed part-way: nothing is stored, the same key is safe to send again);
//   - 429 JSON `{ error: "rate_limited", retryAfterMs }` (+ Retry-After): wait, then send the same request again;
//   - 401: signed out; 404: the route is not on this server (a newer client against an older deploy);
//   - 408 / 5xx / a non-JSON body: the try may or may not have stored anything: send the same key again.
// A fetch that rejects (offline, dropped connection) or that our own timer aborts is the same "unknown" outcome.

/** One try as the transport saw it. `timeout` = our own AbortController fired; `network` = fetch rejected; `aborted` = the caller gave up. */
export type PostingTransport =
  | { kind: "response"; status: number; json: unknown; retryAfterMs?: number | null }
  | { kind: "network" }
  | { kind: "timeout" }
  | { kind: "aborted" };

/** Why a try did not settle the matter but is worth repeating. */
export type PostingRetryCode = "network" | "timeout" | "server_error";

export type PostingVerdict =
  | { type: "ok"; json: Record<string, unknown> }
  /** Unknown outcome: the same request (same key) is safe to send again after a backoff. */
  | { type: "retry"; code: PostingRetryCode }
  /** A limiter said not yet: quiet wait, then send the same request again. Not an error. */
  | { type: "wait"; waitMs: number }
  /** Final. `code` is the server's code, or stale_deployment / unauthorized / aborted. No automatic retry. */
  | { type: "stop"; code: string; json: Record<string, unknown> | null };

/** The wait used when a limiter said "not yet" without saying for how long. */
export const DEFAULT_RATE_WAIT_MS = 15_000;
export const MIN_RATE_WAIT_MS = 2_000;
export const MAX_RATE_WAIT_MS = 60_000;

export function clampRateWaitMs(ms: number | null | undefined): number {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return DEFAULT_RATE_WAIT_MS;
  return Math.min(MAX_RATE_WAIT_MS, Math.max(MIN_RATE_WAIT_MS, Math.round(ms)));
}

/** Retry-After (seconds, the only form our own routes send) as milliseconds, or null. */
export function retryAfterHeaderMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : null;
}

function asRecord(json: unknown): Record<string, unknown> | null {
  return json && typeof json === "object" && !Array.isArray(json) ? (json as Record<string, unknown>) : null;
}

export function classifyPostingTransport(transport: PostingTransport): PostingVerdict {
  if (transport.kind === "aborted") return { type: "stop", code: "aborted", json: null };
  if (transport.kind === "timeout") return { type: "retry", code: "timeout" };
  if (transport.kind === "network") return { type: "retry", code: "network" };

  const { status } = transport;
  const body = asRecord(transport.json);
  const code = body && typeof body.error === "string" ? body.error : null;

  // A route that exists answered in JSON: that is its verdict.
  if (status >= 200 && status <= 299 && body && "error" in body) {
    if (body.error === null || body.error === undefined) return { type: "ok", json: body };
    if (code === "rate_limited") {
      return { type: "wait", waitMs: clampRateWaitMs(typeof body.retryAfterMs === "number" ? body.retryAfterMs : transport.retryAfterMs) };
    }
    // The write failed after the checks passed and nothing is stored (the uploads are kept): the same key is safe again.
    if (code === "server_error") return { type: "retry", code: "server_error" };
    return { type: "stop", code: code ?? "other", json: body };
  }
  if (status === 404) return { type: "stop", code: "stale_deployment", json: body };
  if (status === 401) return { type: "stop", code: "unauthorized", json: body };
  // 403 = the same-origin guard refused the request (a Host/Origin mismatch or a stripped header), not "signed out".
  if (status === 403) return { type: "stop", code: "forbidden", json: body };
  if (status === 429) {
    return { type: "wait", waitMs: clampRateWaitMs(typeof body?.retryAfterMs === "number" ? body.retryAfterMs : transport.retryAfterMs) };
  }
  if (status === 400 && code) return { type: "stop", code, json: body };
  if (status === 413) return { type: "stop", code: "too_large", json: body };
  // 408, 5xx (502/503/504 from the edge included), or a 2xx that was not our JSON (a captive portal, a proxy page).
  return { type: "retry", code: "server_error" };
}

/** Codes after which another automatic try is pointless, and the person has to act (reload, sign in, pick the file again). */
export function needsPersonToAct(code: string): boolean {
  return code === "stale_deployment" || code === "unauthorized" || code === "forbidden" || code === "file_unreadable";
}

/** Codes that mean the connection or the server, not the post: retrying the item later may work as is. */
export function isTransientFailure(code: string): boolean {
  return code === "network" || code === "timeout" || code === "server_error" || code === "rate_limited" || code === "offline";
}
