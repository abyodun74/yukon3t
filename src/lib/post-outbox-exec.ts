// What the outbox worker does with one item: uploads the files that have not reached storage yet (through the same
// upload client the composers use: presign route, multipart for big videos, retries, write-once keys), then creates the
// post through the same Phase 1 submit functions (POST /api/stories|muse|collab|posts) with the item's clientRequestId.
// Nothing here re-implements a retry or a classifier: it maps those results onto the outbox's three answers
// (ok / retry / hard), and saves each finished upload so a later try never repeats it.

import { uploadFileDirect, captureVideoFrameDetailed } from "@/lib/upload-client";
import type { UploadKind } from "@/lib/storage";
import { submitCreateCollab, submitCreateMuse, submitCreateStory, type PostingResult } from "@/lib/posting-client";
import { submitCreatePost } from "@/lib/post-create-client";
import type { CreateAnswer } from "@/lib/post-submit-attempt";
import { isRetryableCode, type ExecuteContext, type ExecuteResult, type OutboxItem } from "@/lib/post-outbox";

/** Form entries whose name starts with this are instructions to the executor, never sent to the server. */
export const OUTBOX_PRIVATE_FIELD_PREFIX = "__";
/** Post: JSON array of image URLs that were already uploaded (pasted/URL images), appended after the uploaded files. */
export const OUTBOX_URL_IMAGES_FIELD = "__urlImages";

export type ExecDeps = {
  uploadFile: (file: File, kind: UploadKind) => ReturnType<typeof uploadFileDirect>;
  captureFrame: (file: File) => ReturnType<typeof captureVideoFrameDetailed>;
  submitStory: (fd: FormData, signal: AbortSignal) => Promise<PostingResult>;
  submitMuse: (fd: FormData, signal: AbortSignal) => Promise<PostingResult>;
  submitCollab: (fd: FormData, signal: AbortSignal) => Promise<PostingResult>;
  submitPost: (fd: FormData, signal: AbortSignal, uploadKeys: string[]) => Promise<CreateAnswer>;
};

export const realExecDeps: ExecDeps = {
  uploadFile: (file, kind) => uploadFileDirect(file, kind),
  captureFrame: (file) => captureVideoFrameDetailed(file),
  submitStory: (fd, signal) => submitCreateStory(fd, { signal }),
  submitMuse: (fd, signal) => submitCreateMuse(fd, { signal }),
  submitCollab: (fd, signal) => submitCreateCollab(fd, { signal }),
  submitPost: (fd, signal, uploadKeys) => submitCreatePost(fd, { signal, uploadKeys }),
};

function failure(code: string): ExecuteResult {
  return isRetryableCode(code) ? { type: "retry", code } : { type: "hard", code };
}

/** Roles whose upload may be skipped when it cannot be made (a poster frame the post can do without). */
function frameIsOptional(item: OutboxItem): boolean {
  return item.kind !== "story";
}

async function uploadPending(ctx: ExecuteContext, deps: ExecDeps): Promise<ExecuteResult | null> {
  const { item } = ctx;
  for (const upload of item.uploads) {
    if (upload.result) continue;
    if (ctx.signal.aborted) return { type: "retry", code: "aborted" };

    let file: File | null;
    if (upload.deriveFrameOf) {
      const source = await ctx.getFile(upload.deriveFrameOf);
      if (!source) {
        if (frameIsOptional(item)) continue;
        return { type: "hard", code: "file_unreadable" };
      }
      const captured = await deps.captureFrame(source);
      if (!captured.frame) {
        if (frameIsOptional(item)) continue;
        // A Story needs its still frame (createStory refuses a video without one).
        return { type: "hard", code: "frameFailed" };
      }
      file = captured.frame;
    } else {
      file = await ctx.getFile(upload.id);
      if (!file) return { type: "hard", code: "file_unreadable" };
    }

    const result = await deps.uploadFile(file, upload.uploadKind as UploadKind);
    if (!result.ok) {
      if (upload.role === "thumb" && frameIsOptional(item) && !isRetryableCode(result.error)) continue;
      return failure(result.error);
    }
    await ctx.saveUpload(upload.id, { url: result.publicUrl, key: result.key });
  }
  return null;
}

function resultsFor(item: OutboxItem, role: string): { url: string; key?: string }[] {
  return item.uploads.filter((u) => u.role === role && u.result).map((u) => u.result as { url: string; key?: string });
}

/** The FormData the create route expects: every stored entry, the uploaded files' URLs under the kind's own names. */
export function buildOutboxFormData(item: OutboxItem): { fd: FormData; keys: string[] } {
  const fd = new FormData();
  let urlImages: string[] = [];
  for (const [name, value] of item.fields) {
    if (name === OUTBOX_URL_IMAGES_FIELD) {
      try {
        const parsed = JSON.parse(value) as unknown;
        if (Array.isArray(parsed)) urlImages = parsed.filter((v): v is string => typeof v === "string");
      } catch {
        // ignore a bad value
      }
      continue;
    }
    if (name.startsWith(OUTBOX_PRIVATE_FIELD_PREFIX)) continue;
    fd.append(name, value);
  }
  const keys: string[] = [];
  const collect = (r: { url: string; key?: string }[]) => {
    for (const x of r) if (x.key) keys.push(x.key);
  };
  const first = (role: string) => resultsFor(item, role)[0];

  if (item.kind === "story") {
    const media = first("media");
    const thumb = first("thumb");
    if (media) fd.set("mediaUrl", media.url);
    if (thumb) fd.set("mediaThumbnailUrl", thumb.url);
    collect(resultsFor(item, "media"));
    collect(resultsFor(item, "thumb"));
  } else if (item.kind === "muse") {
    const video = first("video");
    const thumb = first("thumb");
    const audio = first("audio");
    if (video) fd.set("videoUrl", video.url);
    if (thumb) fd.set("videoThumbnailUrl", thumb.url);
    if (audio) fd.set("audioUrl", audio.url);
    for (const role of ["video", "thumb", "audio"]) collect(resultsFor(item, role));
  } else if (item.kind === "post") {
    const images = resultsFor(item, "image");
    if (images.length > 0 || urlImages.length > 0) fd.set("mediaUrls", JSON.stringify([...images.map((i) => i.url), ...urlImages]));
    const video = first("video");
    const thumb = first("thumb");
    if (video) fd.set("videoUrl", video.url);
    if (thumb) fd.set("videoThumbnailUrl", thumb.url);
    for (const role of ["image", "video", "thumb"]) collect(resultsFor(item, role));
  }
  fd.set("clientRequestId", item.clientRequestId);
  return { fd, keys };
}

function fromPosting(result: PostingResult): ExecuteResult {
  if (result.ok) return { type: "ok" };
  // createStory refuses a video with no frame with its own code; the Story wording calls it frameFailed.
  const code = result.code === "frame_required" ? "frameFailed" : result.code;
  return failure(code);
}

function fromAnswer(answer: CreateAnswer): ExecuteResult {
  if (answer.kind === "ok") return { type: "ok" };
  // A new device must confirm with a code in the composer; the outbox cannot ask, so the person is told.
  if (answer.kind === "device") return { type: "hard", code: "device_check" };
  return answer.retryable || isRetryableCode(answer.code) ? { type: "retry", code: answer.code } : { type: "hard", code: answer.code };
}

/** Uploads what is left and creates the post. Never throws. */
export async function executeOutboxItem(ctx: ExecuteContext, deps: ExecDeps = realExecDeps): Promise<ExecuteResult> {
  try {
    ctx.setPhase("uploading");
    const uploadFailure = await uploadPending(ctx, deps);
    if (uploadFailure) return uploadFailure;
    if (ctx.signal.aborted) return { type: "retry", code: "aborted" };

    ctx.setPhase("sending");
    const { fd, keys } = buildOutboxFormData(ctx.item);
    switch (ctx.item.kind) {
      case "story":
        return fromPosting(await deps.submitStory(fd, ctx.signal));
      case "muse":
        return fromPosting(await deps.submitMuse(fd, ctx.signal));
      case "collab":
        return fromPosting(await deps.submitCollab(fd, ctx.signal));
      case "post":
        return fromAnswer(await deps.submitPost(fd, ctx.signal, keys));
    }
  } catch {
    return { type: "retry", code: "server_error" };
  }
}
