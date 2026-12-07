// Cloudflare Stream — the untrusted-decode boundary for every server-side
// video job (MOV conversion, branded copies, Record & Post thumbnails).
// Deliberately NOT ffmpeg-in-our-own-function:
// this app has an existing, explicit policy against running a native
// media-processing binary on untrusted user uploads (see storage.ts's
// captureVideoFrameFromFile comment / SECURITY.md's sharp/libvips note —
// post/avatar images are resized client-side specifically to keep libvips
// off untrusted bytes). ffmpeg carries the same class of CVE history with a
// larger surface, so the actual video decode instead happens entirely on
// Cloudflare's infrastructure — our own functions only ever touch Cloudflare
// Stream's own well-formed API responses (thumbnail images, MP4 downloads),
// never the raw uploaded file.
//
// Endpoint shapes below confirmed against Cloudflare's own docs at
// developers.cloudflare.com/stream (upload-via-link, displaying-thumbnails,
// mp4 downloads): don't guess API shapes.
//
// Reuses R2_ACCOUNT_ID (storage.ts) as the Stream account id — Stream and R2
// live under the same top-level Cloudflare account for this app, so a
// second account-id env var would just be a duplicate of one that already
// exists.

const API_BASE = "https://api.cloudflare.com/client/v4";

export function isStreamConfigured() {
  return Boolean(
    process.env.R2_ACCOUNT_ID &&
      process.env.CLOUDFLARE_STREAM_API_TOKEN &&
      process.env.CLOUDFLARE_STREAM_CUSTOMER_CODE,
  );
}

function authHeaders() {
  return {
    Authorization: `Bearer ${process.env.CLOUDFLARE_STREAM_API_TOKEN}`,
    "Content-Type": "application/json",
  };
}

// One shared per-call budget, same reasoning/value as moderation.ts's
// MODERATION_TIMEOUT_MS — bounds how long a stalled Cloudflare API response
// can hold a cron tick open. Actual video processing (copy/encode/caption)
// happens asynchronously on Cloudflare's side regardless of this timeout;
// this only bounds each individual status-check/trigger call.
const CF_API_TIMEOUT_MS = 15_000;

async function cfFetch(path: string, init: RequestInit = {}): Promise<Response | null> {
  const timeoutController = new AbortController();
  const timeout = setTimeout(() => timeoutController.abort(), CF_API_TIMEOUT_MS);
  try {
    return await fetch(`${API_BASE}/accounts/${process.env.R2_ACCOUNT_ID}${path}`, {
      ...init,
      headers: { ...authHeaders(), ...init.headers },
      signal: timeoutController.signal,
    });
  } catch (err) {
    console.error(`[cloudflare-stream] fetch failed for ${path}`, err);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Kicks off a Stream copy of an already-public video URL (our own R2
 * object). Returns the new video's uid, or null on failure. `watermarkUid`
 * (a profile created once via `stream/watermarks`, see
 * scripts/upload-cloudflare-watermark.mjs) bakes that logo into the video at
 * encode time — confirmed against Cloudflare's own docs: this is applied
 * during encoding, not just Stream Player's HLS/DASH playback, so it's
 * present in the generated MP4 download too (see branded-video.ts, the only
 * current caller that passes this).
 */
export async function createStreamCopy(sourceUrl: string, options?: { watermarkUid?: string }): Promise<string | null> {
  const body: { url: string; watermark?: { uid: string } } = { url: sourceUrl };
  if (options?.watermarkUid) body.watermark = { uid: options.watermarkUid };
  const res = await cfFetch("/stream/copy", {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (!res?.ok) return null;
  const data = await res.json();
  return data?.result?.uid ?? null;
}

/**
 * Processing state of a Stream video: `ready` once it's playable, `failed` if
 * Cloudflare gave up on it (unreadable/unsupported input). Neither → still
 * downloading/encoding. null → the status call itself failed (transient).
 */
export async function getStreamStatus(uid: string): Promise<{ ready: boolean; failed: boolean } | null> {
  const res = await cfFetch(`/stream/${uid}`);
  if (!res?.ok) return null;
  const data = await res.json();
  const result = data?.result;
  return { ready: Boolean(result?.readyToStream), failed: result?.status?.state === "error" };
}

export type Mp4DownloadState = { status: "inprogress" | "ready" | "error" | "missing"; url: string | null };

function parseMp4Download(data: unknown): Mp4DownloadState {
  const d = (data as { result?: { default?: { status?: string; url?: string } } } | null)?.result?.default;
  if (!d) return { status: "missing", url: null };
  const status = d.status === "ready" ? "ready" : d.status === "error" ? "error" : "inprogress";
  return { status, url: d.url ?? null };
}

/**
 * Asks Cloudflare to build the MP4 download (H.264 video + AAC audio, however
 * the source was encoded — this is what turns an iPhone's HEVC .mov into
 * something every browser plays). Safe to call again while one is in progress.
 */
export async function requestMp4Download(uid: string): Promise<Mp4DownloadState | null> {
  const res = await cfFetch(`/stream/${uid}/downloads`, { method: "POST" });
  if (!res?.ok) return null;
  return parseMp4Download(await res.json());
}

/** Current state of the MP4 download; "missing" when none was requested yet. */
export async function getMp4Download(uid: string): Promise<Mp4DownloadState | null> {
  const res = await cfFetch(`/stream/${uid}/downloads`);
  if (res?.status === 404) return { status: "missing", url: null };
  if (!res?.ok) return null;
  return parseMp4Download(await res.json());
}

/** True once Cloudflare has finished downloading+encoding the copy and it's playable. */
export async function isStreamReady(uid: string): Promise<boolean | null> {
  const res = await cfFetch(`/stream/${uid}`);
  if (!res?.ok) return null;
  const data = await res.json();
  return Boolean(data?.result?.readyToStream);
}

/** Public thumbnail-image URL for this video at a given offset. */
export function thumbnailUrl(uid: string, seconds: number): string {
  return `https://customer-${process.env.CLOUDFLARE_STREAM_CUSTOMER_CODE}.cloudflarestream.com/${uid}/thumbnails/thumbnail.jpg?time=${Math.max(0, Math.round(seconds))}s&height=480`;
}

/** Best-effort cleanup — never leave a playable copy of reviewed user content sitting on a second platform once a verdict is reached. */
export async function deleteStreamVideo(uid: string): Promise<void> {
  const res = await cfFetch(`/stream/${uid}`, { method: "DELETE" });
  if (!res?.ok) {
    console.error(`[cloudflare-stream] failed to delete video ${uid}`);
  }
}
