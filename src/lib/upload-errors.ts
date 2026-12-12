// Why an upload failed, as a code a person can be told the truth about. Pure and client-safe (upload-client.ts uses it).
// The upload client used to collapse nearly every failure (storage 4xx/5xx, a timeout, a stale Android content:// file,
// a refused presign) into "network", which the composers word as "Couldn't reach the server". Now:
//   offline            fetch rejected and the browser says it is offline
//   network            fetch rejected while the browser says it is online (a dropped or blocked connection)
//   upload_timeout     every try ran out of time (a stalled or very slow connection)
//   storage_unavailable  the storage host answered 408/425/429/5xx on every try
//   storage_rejected   the storage host refused the file (403 expired/bad signature, 400, 412 on a first try...)
//   presign_failed     the upload address couldn't be obtained (route 5xx / 413 / unexpected answer)
//   rate_limited       the upload limiter said not yet (retryAfterMs may accompany it)
//   file_unreadable    the picked file can't be read any more (iOS temp copy, Android content:// invalidated)
//   stale_deployment / unauthorized / not_configured / invalid / too_large   the server's own words

/** What one failed try looked like. */
export type UploadTryFailure =
  | { kind: "status"; status: number }
  | { kind: "timeout" }
  | { kind: "reject" };

export const UPLOAD_ERROR_CODES = [
  "offline",
  "network",
  "upload_timeout",
  "storage_unavailable",
  "storage_rejected",
  "presign_failed",
  "rate_limited",
  "file_unreadable",
] as const;

/** The code for the LAST failed try of a PUT or part, once the retries ran out. */
export function uploadFailureCode(last: UploadTryFailure, online: boolean): string {
  if (last.kind === "timeout") return "upload_timeout";
  if (last.kind === "reject") return online ? "network" : "offline";
  const { status } = last;
  if (status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599)) return "storage_unavailable";
  return "storage_rejected";
}

/** The code for a presign request that failed: `status` of the route's answer, or null when the request itself failed. */
export function presignFailureCode(failure: UploadTryFailure, online: boolean): string {
  if (failure.kind === "timeout") return "upload_timeout";
  if (failure.kind === "reject") return online ? "network" : "offline";
  if (failure.status === 404) return "stale_deployment";
  if (failure.status === 401) return "unauthorized";
  if (failure.status === 403) return "forbidden";
  if (failure.status === 429) return "rate_limited";
  return "presign_failed";
}

/** A failure that never says anything about the connection: the person (or the app) has to act, or the file itself is the problem. */
export function isConnectionUploadCode(code: string): boolean {
  return code === "offline" || code === "network" || code === "upload_timeout" || code === "storage_unavailable";
}
