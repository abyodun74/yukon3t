// Re-encodes a video through Cloudflare Stream and writes the result back
// over the original. Two independent reasons a video goes through this:
//
//  1. Compatibility: an iPhone's default "High Efficiency" capture is HEVC
//     in a .mov, which only Safari and hardware-HEVC setups play — a viewer
//     on another browser gets a blank video. isMovUrl below is what finds
//     these.
//  2. Orientation (Muse only): a re-encode also bakes in whatever rotation/
//     mirror transform the source file's container carries as actual pixel
//     data, instead of leaving a player to interpret that transform itself.
//     Reported live: every Muse video plays left-right mirrored regardless
//     of device. The working theory (not device-verified) is that browsers
//     apply a video's rotation metadata reliably but not consistently a
//     horizontal mirror flip specifically (common on a front-camera
//     recording) — and Muse is the one upload path with no native picker
//     fallback (see native-video-picker.ts's callers elsewhere), so it's
//     the one place this app can't let the native picker's own
//     platform-side handling paper over it. Re-encoding fixes it either
//     way regardless of the exact mechanism, since the output has no
//     transform left for a player to (mis)interpret — every Muse video
//     goes through here for this reason, not just its .mov ones.
//     findMuseVideoSources in video-convert-db.ts is what finds these.
//
// Same policy as video-review.ts/cloudflare-stream.ts either way: this app
// does NOT run ffmpeg (or any native media binary) on untrusted uploads, so
// the actual decode/encode happens on Cloudflare Stream, our own code only
// moves URLs and bytes of Stream's own well-formed MP4 output.
//
// How: a cron (api/cron/convert-mov-videos) finds stored candidate URLs
// (from both reasons above), copies each into Stream (which transcodes it),
// asks Stream for its MP4 download, streams that MP4 into R2 under a
// derived key (see outputKeyFor), swaps the stored URL everywhere it was
// saved, then deletes the original and the temporary Stream copy. Until the
// swap lands (typically a few minutes) viewers get the original, which
// plays wherever it always did — so this only ever improves things; a
// conversion that fails (or that Stream can't read) simply leaves the
// original in place.
//
// PRIVATE chat videos (CLAUDE.md "Private chat media", Phase 3, design item T1).
// A chat video in the private chat bucket has no URL: the message row holds
// its key (Message.mediaKey, mediaStorage PRIVATE). Such a source is tracked
// as the reference `r2-chat:<key>` (chatSourceRef) in VideoConversion.sourceUrl
// and goes through the very same steps with the same safety rules, except:
// Stream is handed a presigned GET of the object (CHAT_SOURCE_GET_SECONDS)
// instead of a public URL; the mp4 is written back into the CHAT bucket under
// the server-chosen key outputKeyFor(key) (`chat/<uploader>/<uuid>.mp4`, a key
// no browser was ever given an upload URL for); the swap updates every message
// with that mediaKey (and its mediaContentType to video/mp4); and both the
// unused output (nothing swapped) and the old object are deleted only through
// the key reference check (deleteChatMediaIfUnreferenced), so an object some
// message still points at (a forward made mid-conversion) is never removed.
// This covers secret chats too (Phase 2 left their .mov files unconverted).
// Limit: while Stream holds its temporary copy (minutes), that copy is a
// normal Stream video (unguessable uid, deleted at the end of the job).
//
// The step logic below is a pure state machine over injected dependencies so
// it can be unit-tested without Cloudflare, R2 or a database.

import type { Mp4DownloadState } from "@/lib/cloudflare-stream";

/** Stop after this many failed attempts and leave the original as it is. */
export const MAX_CONVERSION_ATTEMPTS = 3;

/** Same ceiling as every video upload (storage.ts MAX_VIDEO_BYTES). */
export const MAX_CONVERTED_BYTES = 2048 * 1024 * 1024;

/** True for a stored media URL that points at a QuickTime .mov file. */
export function isMovUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    return /\.mov$/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

/**
 * The R2 key this pipeline writes its output to for a given source key —
 * always .mp4, and, critically, always different from the source key even
 * when the source was already .mp4 (every Android-recorded Muse video, and
 * any Muse video that already went through this once for a different
 * reason). That matters because a Muse candidate is recognized as "already
 * done" by checking whether its current videoUrl is some earlier job's own
 * outputUrl (see findMuseVideoSources) — unlike a .mov, there's no
 * extension change alone to signal that. Same owner segment either way, so
 * ownership checks keep working.
 */
export function outputKeyFor(sourceKey: string): string {
  const alreadyMp4 = /\.mp4$/i.test(sourceKey);
  const base = sourceKey.replace(/\.\w+$/, "");
  return alreadyMp4 ? `${base}.norm.mp4` : `${base}.mp4`;
}

/** How a private chat-bucket source is named in VideoConversion.sourceUrl / outputUrl (never a fetchable URL). */
export const CHAT_SOURCE_PREFIX = "r2-chat:";

/** How long the presigned GET handed to Stream for a private source lives (Stream fetches it promptly). */
export const CHAT_SOURCE_GET_SECONDS = 6 * 60 * 60;

const CHAT_VIDEO_KEY = /^chat\/[A-Za-z0-9_-]+\/[0-9a-f-]{36}\.[a-z0-9]+$/;

/** The VideoConversion reference for a chat-bucket key. */
export function chatSourceRef(key: string): string {
  return `${CHAT_SOURCE_PREFIX}${key}`;
}

/** The chat-bucket key behind a reference, or null (not a chat reference, or not a well-formed `chat/` video key). */
export function chatKeyFromSourceRef(ref: string): string | null {
  if (!ref.startsWith(CHAT_SOURCE_PREFIX)) return null;
  const key = ref.slice(CHAT_SOURCE_PREFIX.length);
  return CHAT_VIDEO_KEY.test(key) ? key : null;
}

/** A VideoConversion source as it may appear in logs and error reports: never a chat key (it names the uploader). */
export function describeConversionSource(ref: string): string {
  return ref.startsWith(CHAT_SOURCE_PREFIX) ? "private chat video" : ref;
}

/** Only ever fetch the converted file from Cloudflare Stream itself — the URL comes from an API response, not from us. */
export function isCloudflareStreamUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname.endsWith(".cloudflarestream.com");
  } catch {
    return false;
  }
}

export type ConversionState = {
  sourceUrl: string;
  streamUid: string | null;
  attempts: number;
};

export type ConversionDeps = {
  createStreamCopy(sourceUrl: string): Promise<string | null>;
  getStreamStatus(uid: string): Promise<{ ready: boolean; failed: boolean } | null>;
  requestMp4Download(uid: string): Promise<Mp4DownloadState | null>;
  getMp4Download(uid: string): Promise<Mp4DownloadState | null>;
  deleteStreamVideo(uid: string): Promise<void>;
  keyFromPublicUrl(url: string): string | null;
  /** Streams the MP4 at `downloadUrl` into R2 at `key`; returns its public URL. */
  copyToR2(downloadUrl: string, key: string): Promise<string>;
  deleteObject(key: string): Promise<unknown>;
  /** Points every stored reference to `fromUrl` at `toUrl`; returns how many rows changed. */
  swapUrl(fromUrl: string, toUrl: string): Promise<number>;
  // Private chat sources (see the top of this file).
  /** A presigned GET of a chat-bucket object, for Stream to fetch. */
  presignChatSource(key: string): Promise<string>;
  /** Streams the MP4 at `downloadUrl` into the chat bucket at `key`. */
  copyToChatBucket(downloadUrl: string, key: string): Promise<void>;
  /** Points every PRIVATE message with mediaKey `fromKey` at `toKey` (type video/mp4); returns rows changed. */
  swapChatKey(fromKey: string, toKey: string): Promise<number>;
  /** Deletes a chat-bucket object unless a message still references it (deleteChatMediaIfUnreferenced). */
  deleteChatObjectIfUnreferenced(key: string): Promise<unknown>;
};

export type ConversionStep =
  /** Nothing more to do this tick — call again after a pause. `patch` is what to persist. */
  | { kind: "waiting"; patch: Partial<ConversionState> }
  | { kind: "done"; outputUrl: string; swapped: number }
  /** Counts as a failed attempt; `terminal` once MAX_CONVERSION_ATTEMPTS is used up. */
  | { kind: "failed"; reason: string; terminal: boolean; patch: Partial<ConversionState> };

function fail(state: ConversionState, reason: string, patch: Partial<ConversionState> = {}): ConversionStep {
  const attempts = state.attempts + 1;
  return { kind: "failed", reason, terminal: attempts >= MAX_CONVERSION_ATTEMPTS, patch: { ...patch, attempts } };
}

/**
 * Advances one conversion by one step:
 *  1. hand the source to Cloudflare Stream
 *  2. wait for it to be processed
 *  3. ask for the MP4 download and wait for it
 *  4. copy the MP4 into R2 (see outputKeyFor), swap every stored URL, clean up
 */
export async function advanceConversion(state: ConversionState, deps: ConversionDeps): Promise<ConversionStep> {
  // A private chat source is a key reference; anything else must be one of our public-bucket URLs.
  const chatKey = chatKeyFromSourceRef(state.sourceUrl);
  const sourceKey = state.sourceUrl.startsWith(CHAT_SOURCE_PREFIX) ? chatKey : deps.keyFromPublicUrl(state.sourceUrl);
  if (!sourceKey) {
    // Not one of our own R2 objects: nothing we can (or should) convert.
    return { kind: "failed", reason: "not_our_video", terminal: true, patch: { attempts: MAX_CONVERSION_ATTEMPTS } };
  }
  const outputKey = outputKeyFor(sourceKey);

  if (!state.streamUid) {
    let input = state.sourceUrl;
    if (chatKey) {
      try {
        input = await deps.presignChatSource(chatKey);
      } catch {
        return fail(state, "presign_failed");
      }
    }
    const uid = await deps.createStreamCopy(input);
    if (!uid) return fail(state, "stream_copy_failed");
    return { kind: "waiting", patch: { streamUid: uid } };
  }
  const uid = state.streamUid;

  const status = await deps.getStreamStatus(uid);
  if (!status) return { kind: "waiting", patch: {} }; // transient API blip — not the video's fault
  if (status.failed) {
    await deps.deleteStreamVideo(uid);
    return fail(state, "stream_encode_failed", { streamUid: null });
  }
  if (!status.ready) return { kind: "waiting", patch: {} };

  let download = await deps.getMp4Download(uid);
  if (download?.status === "missing") download = await deps.requestMp4Download(uid);
  if (!download) return { kind: "waiting", patch: {} };
  if (download.status === "error") return fail(state, "stream_download_failed");
  if (download.status !== "ready" || !download.url) return { kind: "waiting", patch: {} };

  if (!isCloudflareStreamUrl(download.url)) return fail(state, "unexpected_download_host");

  let outputUrl: string;
  try {
    if (chatKey) {
      await deps.copyToChatBucket(download.url, outputKey);
      outputUrl = chatSourceRef(outputKey);
    } else {
      outputUrl = await deps.copyToR2(download.url, outputKey);
    }
  } catch (err) {
    return fail(state, `copy_failed:${err instanceof Error ? err.message : "unknown"}`);
  }

  if (chatKey) {
    const swapped = await deps.swapChatKey(chatKey, outputKey);
    // Both by the key reference check: the output if no message took it (deleted while we worked), the original once
    // nothing points at it any more.
    if (swapped === 0) await deps.deleteChatObjectIfUnreferenced(outputKey);
    await deps.deleteChatObjectIfUnreferenced(chatKey);
    await deps.deleteStreamVideo(uid);
    return { kind: "done", outputUrl, swapped };
  }

  const swapped = await deps.swapUrl(state.sourceUrl, outputUrl);
  if (swapped === 0) {
    // The post/message/etc. was deleted while we worked — don't leave an orphaned MP4 behind.
    await deps.deleteObject(outputKey);
  }
  await deps.deleteObject(sourceKey);
  await deps.deleteStreamVideo(uid);
  return { kind: "done", outputUrl, swapped };
}
