// Builds what each composer hands to the posting outbox (post-outbox.ts) when Share is pressed offline, or when a try
// failed for a reason another try later can fix. Pure: the form entries and the files that still have to be uploaded,
// named the way post-outbox-exec.ts reads them. A file that already reached storage is passed as its `result` (the
// outbox never uploads it again and does not store its bytes).

import type { EnqueueInput, EnqueueUpload } from "@/lib/post-outbox";
import { OUTBOX_URL_IMAGES_FIELD } from "@/lib/post-outbox-exec";

export type StoryEnqueue = {
  file: File;
  mediaType: "IMAGE" | "VIDEO";
  /** Already uploaded (the composer's eager upload finished before the failure). */
  uploadedMediaUrl?: string;
  uploadedThumbUrl?: string;
  caption: string;
  durationSeconds?: number | null;
  clientRequestId: string;
};

export function storyEnqueueInput(s: StoryEnqueue): EnqueueInput {
  const fields: [string, string][] = [["mediaType", s.mediaType]];
  if (s.caption.trim()) fields.push(["caption", s.caption.trim()]);
  if (s.mediaType === "VIDEO" && s.durationSeconds && Number.isFinite(s.durationSeconds) && s.durationSeconds > 0) {
    fields.push(["videoDurationSeconds", String(Math.max(1, Math.round(s.durationSeconds)))]);
  }
  const media: EnqueueUpload = {
    id: "media",
    role: "media",
    uploadKind: s.mediaType === "VIDEO" ? "story-video" : "story-image",
    file: s.file,
    name: s.file.name,
    type: s.file.type,
    result: s.uploadedMediaUrl ? { url: s.uploadedMediaUrl } : undefined,
  };
  const uploads: EnqueueUpload[] = [media];
  if (s.mediaType === "VIDEO") {
    uploads.push({
      id: "thumb",
      role: "thumb",
      uploadKind: "video-thumb",
      deriveFrameOf: "media",
      name: "frame.jpg",
      type: "image/jpeg",
      result: s.uploadedThumbUrl ? { url: s.uploadedThumbUrl } : undefined,
    });
  }
  return { kind: "story", destination: "story", label: s.caption, fields, uploads, clientRequestId: s.clientRequestId };
}

export type MuseEnqueue = {
  video: File;
  audio?: File | null;
  caption: string;
  durationSeconds: number | null;
  clientRequestId: string;
};

export function museEnqueueInput(m: MuseEnqueue): EnqueueInput {
  const fields: [string, string][] = [["videoDurationSeconds", String(m.durationSeconds ?? 0)]];
  if (m.caption.trim()) fields.push(["caption", m.caption.trim()]);
  const uploads: EnqueueUpload[] = [
    { id: "video", role: "video", uploadKind: "muse-video", file: m.video, name: m.video.name, type: m.video.type },
    { id: "thumb", role: "thumb", uploadKind: "video-thumb", deriveFrameOf: "video", name: "frame.jpg", type: "image/jpeg" },
  ];
  if (m.audio) uploads.push({ id: "audio", role: "audio", uploadKind: "muse-audio", file: m.audio, name: m.audio.name, type: m.audio.type });
  return { kind: "muse", destination: "muse", label: m.caption, fields, uploads, clientRequestId: m.clientRequestId };
}

export function collabEnqueueInput(entries: Iterable<[string, FormDataEntryValue]>, label: string, clientRequestId: string): EnqueueInput {
  const fields: [string, string][] = [];
  for (const [name, value] of entries) {
    if (typeof value === "string" && name !== "clientRequestId") fields.push([name, value]);
  }
  return { kind: "collab", destination: "collab", label, fields, uploads: [], clientRequestId };
}

export type PostEnqueue = {
  /** Every string entry the composer already put in the FormData (content, visibility, circle, event, music ...). */
  entries: Iterable<[string, FormDataEntryValue]>;
  mediaType: "NONE" | "IMAGE" | "VIDEO" | "EMBED" | "LINK" | "GIF";
  images: File[];
  /** Image URLs that are already uploaded (pasted or from a link). */
  urlImages: string[];
  video: File | null;
  videoDurationSeconds: number | null;
  /** A video the native picker already uploaded. */
  nativeVideo: { videoUrl: string; videoThumbnailUrl?: string; videoDurationSeconds?: number } | null;
  gifUrl: string | null;
  embedUrl: string | null;
  /** What already reached storage before the failure (one URL per image, in order; the video and its frame). */
  uploaded?: { imageUrls?: string[]; videoUrl?: string; thumbUrl?: string };
  label: string;
  destination: "feed" | "circle";
  clientRequestId: string;
};

export function postEnqueueInput(p: PostEnqueue): EnqueueInput {
  const fields: [string, string][] = [];
  for (const [name, value] of p.entries) {
    if (typeof value !== "string") continue;
    // Set from the media below (or by the executor from the uploads).
    if (["clientRequestId", "mediaType", "mediaUrls", "videoUrl", "videoThumbnailUrl", "videoDurationSeconds", "embedUrl"].includes(name)) continue;
    fields.push([name, value]);
  }
  fields.push(["mediaType", p.mediaType]);
  const uploads: EnqueueUpload[] = [];

  if (p.mediaType === "GIF" && p.gifUrl) {
    fields.push(["mediaUrls", JSON.stringify([p.gifUrl])]);
  } else if (p.mediaType === "IMAGE") {
    p.images.forEach((file, i) => {
      const url = p.uploaded?.imageUrls?.[i];
      uploads.push({
        id: `image${i}`,
        role: "image",
        uploadKind: "post-image",
        file,
        name: file.name,
        type: file.type,
        result: url ? { url } : undefined,
      });
    });
    fields.push([OUTBOX_URL_IMAGES_FIELD, JSON.stringify(p.urlImages)]);
  } else if (p.mediaType === "VIDEO" && p.nativeVideo) {
    fields.push(["videoUrl", p.nativeVideo.videoUrl]);
    if (p.nativeVideo.videoThumbnailUrl) fields.push(["videoThumbnailUrl", p.nativeVideo.videoThumbnailUrl]);
    if (p.nativeVideo.videoDurationSeconds) fields.push(["videoDurationSeconds", String(p.nativeVideo.videoDurationSeconds)]);
    fields.push(["mediaUrls", "[]"]);
  } else if (p.mediaType === "VIDEO" && p.video) {
    uploads.push({
      id: "video",
      role: "video",
      uploadKind: "post-video",
      file: p.video,
      name: p.video.name,
      type: p.video.type,
      result: p.uploaded?.videoUrl ? { url: p.uploaded.videoUrl } : undefined,
    });
    uploads.push({
      id: "thumb",
      role: "thumb",
      uploadKind: "video-thumb",
      deriveFrameOf: "video",
      name: "frame.jpg",
      type: "image/jpeg",
      result: p.uploaded?.thumbUrl ? { url: p.uploaded.thumbUrl } : undefined,
    });
    if (p.videoDurationSeconds) fields.push(["videoDurationSeconds", String(p.videoDurationSeconds)]);
    fields.push(["mediaUrls", "[]"]);
  } else if ((p.mediaType === "EMBED" || p.mediaType === "LINK") && p.embedUrl) {
    fields.push(["embedUrl", p.embedUrl]);
    fields.push(["mediaUrls", "[]"]);
  } else {
    fields.push(["mediaUrls", "[]"]);
  }
  return {
    kind: "post",
    destination: p.destination,
    label: p.label,
    fields,
    uploads,
    clientRequestId: p.clientRequestId,
  };
}

/** The files an enqueue will keep, for sizing and tests. */
export function storedBytes(uploads: EnqueueUpload[] | undefined): number {
  const parents = new Set((uploads ?? []).filter((u) => u.deriveFrameOf && !u.result).map((u) => u.deriveFrameOf));
  return (uploads ?? []).reduce(
    (sum, u) => (u.file && !u.deriveFrameOf && (!u.result || parents.has(u.id)) ? sum + u.file.size : sum),
    0,
  );
}
