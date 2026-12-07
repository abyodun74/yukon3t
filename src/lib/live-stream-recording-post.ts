// The "Record & Post" pipeline: turns one finished Daily cloud recording
// into a real Post on the Home Feed (or in the stream's own Circle) with no
// human re-upload step — see LiveStreamRecordingPost in schema.prisma for
// the row this advances, and requestLiveStreamRecordingPost
// (actions/live-streams.ts) for where one comes from.
//
// One call does one step
// (in_progress) or reaches a terminal outcome (done/flagged/terminal error),
// and what to do next is re-derived from live external state (Daily's own
// recording status, Cloudflare's own readiness) plus which of the row's
// pipeline columns are still null — never from a separate stage enum of its
// own. So it's safe to call repeatedly against the same row regardless of
// who's calling or how many times, and a killed/timed-out call loses at most
// that one call's API work. The process-live-stream-recordings cron loops it
// per row within its own poll budget.
//
// This owns the row itself: every step persists its
// own progress and the terminal outcomes write status DONE/FAILED and notify
// the host here. The cron only owns the claim and its own time budget.
//
// Order of steps, each a no-op once already satisfied:
//   a. Daily finished the recording → stream-copy it into R2
//   b. hand that R2 copy to Cloudflare Stream
//   c. capture a thumbnail frame into R2, then delete the Stream copy
//   d. check that frame for child sexual abuse material (moderateImage, the
//      same `sexual/minors`-only check every video post's frame gets) and
//      create the Post. Nothing else is checked (reviewed only if reported).
import { Readable } from "node:stream";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getRecording, getRecordingAccessLink } from "@/lib/daily";
import { createStreamCopy, deleteStreamVideo, isStreamReady, thumbnailUrl } from "@/lib/cloudflare-stream";
import { MEDIA_LIMITS, deleteObject, keyFromPublicUrl, uploadBuffer, uploadStream } from "@/lib/storage";
import { moderateImage } from "@/lib/moderation";
import { classifyPostCategory } from "@/lib/feed-category";
import { toPgVector } from "@/lib/embeddings";
import { notifySubscribers } from "@/lib/notify-subscribers";
import { isMembersOnlyPost } from "@/lib/post-visibility";
import { publishEvent } from "@/lib/realtime-server";
import { REALTIME_CHANNELS } from "@/lib/realtime-channels";
import { notifyLiveRecordingPostFailed } from "@/lib/live-recording-post-notice";

export type RecordingPostResult =
  // One step landed (or we're still waiting on Daily/Cloudflare) — whatever
  // progress exists is already persisted, so the caller should simply call
  // again later. The expected state for most ticks.
  | { kind: "in_progress" }
  // `terminal: false` — a Daily/Cloudflare/R2 call itself failed; the row
  // stays PENDING and a later tick retries from exactly here.
  // `terminal: true` — something this pipeline can never recover from (no
  // destination channel, Daily never finished, the thumbnail failed the
  // CSAM check); the row is already FAILED and the host already notified by
  // the time this returns. Same shape as video-convert.ts's ConversionStep.
  | { kind: "error"; reason: string; terminal: boolean }
  | { kind: "done"; postId: string }
  | { kind: "flagged"; reasons: string[] };

/** Row shape advanceRecordingPost needs — the cron's claim query selects exactly this. */
export type RecordingPostRow = {
  id: string;
  liveStreamId: string;
  recordingId: string;
  hostId: string;
  circleId: string | null;
  r2VideoUrl: string | null;
  videoDurationSeconds: number | null;
  thumbnailUrl: string | null;
  streamUid: string | null;
  createdAt: Date;
};

/**
 * How long a row is allowed to keep making no terminal progress before it's
 * given up on. Rule for this feature is explicitly "don't retry forever":
 * a recording Daily never finishes (an aborted/errored cloud recording,
 * which Daily simply leaves in a non-"finished" state) would otherwise be
 * re-polled by every tick indefinitely. Generous enough that a genuinely
 * long recording plus Cloudflare's own copy/encode/caption processing never
 * trips it.
 */
const GIVE_UP_AFTER_MS = 24 * 60 * 60 * 1000;

/**
 * Bounds one attempt at streaming the recording out of Daily and into R2.
 * Kept under the cron route's own maxDuration so a stalled transfer is
 * abandoned cleanly (uploadStream aborts without leaving a half-written
 * object) and retried next tick, rather than having the platform kill the
 * whole function mid-write.
 */
const COPY_TIMEOUT_MS = 240_000;

/** Seconds into the video the Post's thumbnail frame is taken from — not 0, which is very often a black opening frame. */
const THUMBNAIL_AT_SECONDS = 1;

/**
 * Marks the row FAILED, discards the copies this pipeline made, tells the
 * host (best-effort), and returns the matching terminal result.
 *
 * The copies are deleted rather than left behind for two separate reasons: a
 * video whose frame failed the CSAM check must not keep sitting in the public
 * media bucket or on Cloudflare Stream, and no Post ever references these
 * objects, so on any other terminal failure they're simply orphans — a
 * full-length stream recording's worth of them.
 */
async function failRow(
  row: RecordingPostRow,
  reason: string,
  options: {
    /** The flagged categories when the CSAM check is what stopped this (so the host can be told which violation), a single plain token otherwise. */
    reasons: string[];
    moderated: boolean;
    /** True once step (c) has deleted the Stream copy, so trying again here would only log a 404. */
    streamDeleted?: boolean;
  },
): Promise<RecordingPostResult> {
  await prisma.liveStreamRecordingPost.update({
    where: { id: row.id },
    data: { status: "FAILED", failReason: reason, claimedAt: null },
  });
  console.error(`[live-stream-recording-post] ${row.id} failed: ${reason}`);

  // Best-effort, same contract as deleteObject/deleteStreamVideo themselves
  // — a storage hiccup here must not turn a handled failure into a thrown
  // one, or stop the host being told.
  for (const url of [row.r2VideoUrl, row.thumbnailUrl]) {
    const key = url ? keyFromPublicUrl(url) : null;
    if (key) await deleteObject(key);
  }
  if (row.streamUid && !options.streamDeleted) await deleteStreamVideo(row.streamUid);

  await notifyLiveRecordingPostFailed(row.hostId, row.liveStreamId, options.reasons, {
    moderated: options.moderated,
  });
  return options.moderated && options.reasons.length > 0
    ? { kind: "flagged", reasons: options.reasons }
    : { kind: "error", reason, terminal: true };
}

/**
 * Streams the finished recording straight from Daily's signed download link
 * into R2 — never buffered in memory, same shape as copyDownloadToR2 in
 * video-convert-db.ts. The key is minted in the standard
 * `${kind}/${userId}/${uuid}.${ext}` form (see createUploadUrl) with the
 * host as owner, so every ownership check elsewhere in the app keeps working
 * on the resulting object.
 */
async function copyRecordingToR2(downloadUrl: string, hostId: string): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), COPY_TIMEOUT_MS);
  try {
    const res = await fetch(downloadUrl, { cache: "no-store", signal: controller.signal });
    if (!res.ok || !res.body) throw new Error(`download_${res.status}`);
    const length = Number(res.headers.get("content-length") ?? 0);
    if (length > MEDIA_LIMITS["post-video"]) throw new Error("too_large");
    return await uploadStream({
      key: `post-video/${hostId}/${randomUUID()}.mp4`,
      body: Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]),
      contentType: "video/mp4",
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Creates the Post this whole pipeline exists for, mirroring createPost's own
 * sharedPostData field-for-field (actions/circles.ts) — the scoping was
 * already frozen onto the row at record-start time, so nothing here re-reads
 * the LiveStream's circle/target.
 */
async function createRecordingPost(
  row: RecordingPostRow & { r2VideoUrl: string; thumbnailUrl: string; videoDurationSeconds: number },
  title: string,
): Promise<RecordingPostResult> {
  // A Circle post is only ever surfaced through its channelId filter, never
  // a bare circleId one (see the post query in circles/[slug]/page.tsx), so
  // without a destination channel the post would exist and be visible to
  // nobody at all. Defended against rather than assumed: better a notified
  // failure than an invisible orphan.
  let channelId: string | undefined;
  if (row.circleId) {
    const channel = await prisma.channel.findFirst({
      where: { circleId: row.circleId, type: "TEXT" },
      orderBy: { position: "asc" },
      select: { id: true },
    });
    if (!channel) {
      return failRow(row, "no_destination_channel", {
        reasons: ["no_destination_channel"],
        moderated: false,
        streamDeleted: true,
      });
    }
    channelId = channel.id;
  }

  // The same check createPost runs on a video post's still frame: child sexual abuse material (`sexual/minors`) only.
  // An API failure is not a flag.
  const modResult = await moderateImage(row.thumbnailUrl);
  if (!modResult.allowed) {
    return failRow(row, `moderation:${modResult.flaggedCategories.join(",")}`, {
      reasons: modResult.flaggedCategories,
      moderated: true,
      streamDeleted: true,
    });
  }

  const { category: feedCategory, embedding } = await classifyPostCategory(title);

  const post = await prisma.post.create({
    data: {
      authorId: row.hostId,
      circleId: row.circleId ?? undefined,
      channelId,
      content: title,
      // Circle posts are always stored PUBLIC (membership is the real
      // boundary there — see sharedPostData's own comment in createPost),
      // and an unscoped stream's recording is an ordinary public post, so
      // this is PUBLIC either way; what differs is circleId/channelId.
      visibility: "PUBLIC",
      feedCategory,
      mediaType: "VIDEO",
      videoUrl: row.r2VideoUrl,
      videoThumbnailUrl: row.thumbnailUrl,
      videoDurationSeconds: row.videoDurationSeconds,
      moderationStatus: "PUBLISHED",
    },
  });
  if (embedding) {
    await prisma.$executeRaw`UPDATE "Post" SET "embedding" = ${toPgVector(embedding)}::vector WHERE "id" = ${post.id}`;
  }

  await prisma.liveStreamRecordingPost.update({
    where: { id: row.id },
    data: { status: "DONE", postId: post.id, claimedAt: null },
  });

  // Same fan-out createPost does for a freshly PUBLISHED PUBLIC post, and
  // the same members-only gate: a PRIVATE Circle's (or private channel's)
  // post is stored PUBLIC too, so telling the host's subscribers about it
  // would reveal something they can't open.
  const membersOnly = await isMembersOnlyPost(post);
  if (!membersOnly) {
    await notifySubscribers(row.hostId, "SUBSCRIPTION_POST", { postId: post.id });
    await Promise.all([
      publishEvent(REALTIME_CHANNELS.homeFeed("all"), "changed"),
      publishEvent(REALTIME_CHANNELS.homeFeed(feedCategory), "changed"),
    ]);
  }

  revalidatePath("/circles", "layout");
  revalidatePath("/home");
  revalidatePath(`/u/${row.hostId}`);
  return { kind: "done", postId: post.id };
}

/** Advances one LiveStreamRecordingPost row by one step — see this file's top comment for the full sequence. */
export async function advanceRecordingPost(row: RecordingPostRow): Promise<RecordingPostResult> {
  if (Date.now() - row.createdAt.getTime() > GIVE_UP_AFTER_MS) {
    return failRow(row, "timed_out", { reasons: ["timed_out"], moderated: false });
  }

  // (a) Daily still owns the bytes — wait for it to finish, then take our
  // own copy. Daily's download links are short-lived and signed, so one is
  // fetched fresh here rather than ever being stored.
  if (!row.r2VideoUrl) {
    const recording = await getRecording(row.recordingId);
    if (!recording) return { kind: "error", reason: "daily_recording_unavailable", terminal: false };
    if (recording.status !== "finished") return { kind: "in_progress" };
    // A finished recording always carries its duration (the Post stores it).
    // Retried rather than failed outright (the give-up window above is what
    // bounds it).
    if (recording.durationSeconds === null) {
      return { kind: "error", reason: "daily_recording_missing_duration", terminal: false };
    }

    let r2VideoUrl: string;
    try {
      const downloadUrl = await getRecordingAccessLink(row.recordingId);
      r2VideoUrl = await copyRecordingToR2(downloadUrl, row.hostId);
    } catch (err) {
      console.error(`[live-stream-recording-post] R2 copy failed for ${row.id}`, err);
      return { kind: "error", reason: "r2_copy_failed", terminal: false };
    }

    await prisma.liveStreamRecordingPost.update({
      where: { id: row.id },
      data: { r2VideoUrl, videoDurationSeconds: Math.round(recording.durationSeconds) },
    });
    return { kind: "in_progress" };
  }

  // (b) Hand our copy to Cloudflare Stream — the untrusted-decode boundary
  // that renders the thumbnail frame (see cloudflare-stream.ts); this app
  // never decodes the video itself.
  if (!row.streamUid) {
    const uid = await createStreamCopy(row.r2VideoUrl);
    if (!uid) return { kind: "error", reason: "stream_copy_failed", terminal: false };
    await prisma.liveStreamRecordingPost.update({ where: { id: row.id }, data: { streamUid: uid } });
    return { kind: "in_progress" };
  }

  // (c) Capture the Post's thumbnail into our own bucket (a Stream-hosted
  // thumbnail URL would 404 once the Stream copy is deleted below).
  if (!row.thumbnailUrl) {
    const ready = await isStreamReady(row.streamUid);
    if (ready === null) return { kind: "error", reason: "stream_status_failed", terminal: false };
    if (!ready) return { kind: "in_progress" };

    let publicUrl: string;
    try {
      const res = await fetch(thumbnailUrl(row.streamUid, THUMBNAIL_AT_SECONDS), { cache: "no-store" });
      if (!res.ok) throw new Error(`thumbnail_${res.status}`);
      const body = new Uint8Array(await res.arrayBuffer());
      if (body.byteLength === 0 || body.byteLength > MEDIA_LIMITS["video-thumb"]) {
        throw new Error("thumbnail_size");
      }
      ({ publicUrl } = await uploadBuffer({
        kind: "video-thumb",
        contentType: "image/jpeg",
        userId: row.hostId,
        body,
      }));
    } catch (err) {
      console.error(`[live-stream-recording-post] thumbnail capture failed for ${row.id}`, err);
      return { kind: "error", reason: "thumbnail_failed", terminal: false };
    }

    await prisma.liveStreamRecordingPost.update({
      where: { id: row.id },
      data: { thumbnailUrl: publicUrl },
    });
    return { kind: "in_progress" };
  }

  // Set together with r2VideoUrl in step (a) — narrowing for the step
  // below, which genuinely needs it.
  if (row.videoDurationSeconds === null) {
    return { kind: "error", reason: "missing_duration", terminal: false };
  }

  // The Stream copy has done its job (the thumbnail is in R2). Best-effort,
  // like deleteStreamVideo itself (it logs and never throws).
  await deleteStreamVideo(row.streamUid);

  // (d)
  const liveStream = await prisma.liveStream.findUnique({
    where: { id: row.liveStreamId },
    select: { title: true, targetUserId: true },
  });
  if (!liveStream) {
    return failRow(row, "live_stream_gone", {
      reasons: ["live_stream_gone"],
      moderated: false,
      streamDeleted: true,
    });
  }
  // Re-checked here as well as in the server action: there is no Post
  // visibility tier for "private to exactly one other person," so a
  // target-scoped stream's recording must never become a post no matter how
  // its row came to exist.
  if (liveStream.targetUserId) {
    return failRow(row, "target_scoped_stream", {
      reasons: ["target_scoped_stream"],
      moderated: false,
      streamDeleted: true,
    });
  }

  return createRecordingPost(
    {
      ...row,
      r2VideoUrl: row.r2VideoUrl,
      thumbnailUrl: row.thumbnailUrl,
      videoDurationSeconds: row.videoDurationSeconds,
    },
    liveStream.title,
  );
}
