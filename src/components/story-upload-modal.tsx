"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Camera, Loader2, Plus, Upload, Video, X } from "lucide-react";
import { uploadFileDirect, captureVideoFrameDetailed, probeVideoDuration, resizeImageFile } from "@/lib/upload-client";
import { MediaPickerButton } from "@/components/media-picker-button";
import { pickImagesNative } from "@/lib/native-gallery-picker";
import {
  markNativePickerInactive,
  openFilePicker,
  canOpenPicker,
  shouldUseAndroidNativePicker,
} from "@/lib/native-picker-activity";
import { submitCreateStory, type PostingStatus } from "@/lib/posting-client";
import { newClientRequestId } from "@/lib/client-request-id";
import { requestKeyFor, type KeptRequestKey } from "@/lib/posting-request-key";
import { shouldStopBatch, summarizeBatch, type BatchItemOutcome } from "@/lib/posting-batch";
import { isQueueableCode } from "@/lib/post-outbox";
import { storyEnqueueInput } from "@/lib/post-outbox-enqueue";
import { isDeviceOffline, sendLater } from "@/lib/post-outbox-client";
import { refreshUnlessOffline } from "@/lib/offline-safe-router";
import { useNetworkQuality } from "@/lib/network-quality-client";
import { useReloadHold } from "@/lib/stale-build-client";
import {
  TEXT_STORY_MAX_CHARS,
  TEXT_STORY_MAX_SLIDES,
  addSlide,
  canAddSlide,
  isPostableSlide,
  nextBackgroundIndex,
  postableSlides,
  removeSlide,
  slidesAfterPosting,
  textStoryExcerpt,
  textStoryNeedsCaption,
  updateSlide,
  type TextStorySlide,
} from "@/lib/story-text";
import { cn } from "@/lib/utils";
import { Sheet } from "@/components/sheet";
import { useFeedText } from "@/components/feed-text";
import { format, plural, byCode } from "@/lib/i18n/locales";
import { normalizeVideoFile } from "@/lib/video-file";
import {
  STORY_DEVICE_ACCEPT,
  durationVerdict,
  isUploadableImageType,
  normalizeMediaType,
  safeUploadName,
} from "@/lib/media-file";
import { reportMediaUploadFailure } from "@/lib/media-upload-diagnostics";
import { useStoryUploadText } from "@/components/story-upload-text";
import { BackgroundSuggestionChip } from "@/components/background-suggestion-chip";
import { AUTO_APPLY_MAX_CHARS, STORY_PALETTE, draftLength, suggestStoryBackground } from "@/lib/suggest-post-background";
import { useSuggestBackgroundPref } from "@/lib/suggest-background-pref";
import { useSettledValue } from "@/lib/use-settled-value";

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
// Kept in sync with storage.ts's MAX_VIDEO_BYTES — duplicated locally rather
// than imported, since storage.ts pulls in the server-only @aws-sdk/client-s3
// SDK and can't be bundled into a "use client" component (same pattern
// chat-thread.tsx uses for its own MAX_*_BYTES constants).
const MAX_VIDEO_BYTES = 2048 * 1024 * 1024;
const MAX_VIDEO_SECONDS = 120;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime"];
/** Error codes worded by the storyUpload dictionary rather than feed.stories.upload.errors. */
const STORY_UPLOAD_CODES = ["frameFailed", "imageUnreadable", "unsupportedFile", "fileReadFailed"] as const;
type StoryUploadCode = (typeof STORY_UPLOAD_CODES)[number];
function isStoryUploadCode(code: string): code is StoryUploadCode {
  return (STORY_UPLOAD_CODES as readonly string[]).includes(code);
}
// createStory (POST /api/stories) has no batch endpoint — each item is its own upload + DB row, with its own
// clientRequestId, so an item can be retried (or the whole batch run again) without ever posting twice — and story
// creation itself has no rate limit (unlimited uploads over
// time). There's deliberately no cap on how many items one picker
// selection can queue up either; NATIVE_PICKER_LIMIT below only bounds the
// single call to Android's native picker (it needs *some* integer), not
// how many batches/selections you can add in a row.
const NATIVE_PICKER_LIMIT = 100;

type UploadState =
  | { status: "uploading" }
  | { status: "done"; mediaUrl: string; mediaThumbnailUrl?: string }
  /** `code` is the upload's failure code: a connection-class one (offline, network, timeout...) can still be shared, it goes to the outbox. */
  | { status: "error"; message: string; code?: string };

type StoryItem = {
  /** Local-only key for React/removal — never sent to the server. */
  id: string;
  file: File;
  mediaType: "IMAGE" | "VIDEO";
  previewUrl: string;
  upload: UploadState;
  /** The probed length (diagnostics only; Infinity/unknown is allowed through, the server doesn't need it). */
  durationSeconds: number | null;
  /** The Story's clientRequestId: made once with the item, the same for every try of posting it (never reused for another item). */
  requestId: string;
  /** Set when the last "Share" did not post this item: why, in words. Cleared at the next Share. */
  postFailure?: string;
};

/** A picked file that couldn't be added: the error code, and what a failure report may say about it. */
type ProcessError = { error: string; step: string; file: File; duration?: number | null };
type ProcessResult = { item: StoryItem } | ProcessError;


function makeId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
}

function makeEmptySlide(bgIndex = 0): TextStorySlide {
  return { id: makeId(), text: "", bgIndex };
}

// Background choices for a text-only story — deliberately a small fixed
// palette (not a free color picker) to keep this a quick, low-friction flow
// rather than a whole design tool. Each pairs a background with a readable
// foreground text color instead of computing contrast at render time.
// The palette lives in suggest-post-background.ts (STORY_PALETTE) so the color suggestion can only ever pick from it.
const TEXT_STORY_BACKGROUNDS: readonly { bg: string; fg: string }[] = STORY_PALETTE;
const TEXT_STORY_SIZE = { width: 1080, height: 1920 };

/**
 * Greedy word wrap for <canvas> text. A word wider than maxWidth on its own is
 * split by character so nothing is ever drawn past the canvas edges.
 */
function graphemes(word: string): string[] {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    return Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(word), (s) => s.segment);
  }
  return Array.from(word);
}

// A canvas only uses the fonts it is told about plus the browser's own last-resort fallback, which is not
// guaranteed for every script on every device. Name the system fonts that carry Devanagari (Hindi) and Arabic on
// Android, iOS/macOS and Windows after the Latin ones, so a text Story in any of the app's languages draws its letters.
const TEXT_STORY_FONT_FAMILY =
  'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans Devanagari", "Kohinoor Devanagari", "Devanagari Sangam MN", "Nirmala UI", "Mangal", "Noto Sans Arabic", "Geeza Pro", "Segoe UI Arabic", sans-serif';

function wrapCanvasText(ctx: CanvasRenderingContext2D, words: string[], maxWidth: number): string[] {
  const lines: string[] = [];
  let current = "";
  const pushWord = (word: string) => {
    const attempt = current ? `${current} ${word}` : word;
    if (ctx.measureText(attempt).width <= maxWidth) {
      current = attempt;
      return;
    }
    if (current) {
      lines.push(current);
      current = "";
    }
    if (ctx.measureText(word).width <= maxWidth) {
      current = word;
      return;
    }
    // Hard-break between user-perceived characters, so a Devanagari conjunct or vowel sign (and an emoji sequence)
    // is never split across lines; by code point where Intl.Segmenter isn't available.
    for (const ch of graphemes(word)) {
      if (current && ctx.measureText(current + ch).width > maxWidth) {
        lines.push(current);
        current = ch;
      } else {
        current += ch;
      }
    }
  };
  for (const word of words) pushWord(word);
  if (current) lines.push(current);
  return lines;
}

/**
 * Rasterizes a text-only story into an <canvas>-drawn image — reuses the
 * entire existing image story pipeline (upload, moderation, feed rendering)
 * with zero schema/backend changes, rather than adding a new StoryMediaType
 * TEXT variant that every story-reading surface would then need to learn
 * about. Word-wraps manually since <canvas> text has no built-in wrapping;
 * font size steps down for a longer post so it still fits the fixed canvas
 * instead of overflowing or getting clipped.
 */
async function renderTextStoryImage(
  text: string,
  colors: { bg: string; fg: string },
  topAlign = false,
): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = TEXT_STORY_SIZE.width;
  canvas.height = TEXT_STORY_SIZE.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");

  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const maxWidth = canvas.width * 0.84;
  let fontSize = text.length > 220 ? 56 : text.length > 100 ? 68 : 84;
  ctx.fillStyle = colors.fg;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // A single long unbroken string (a pasted URL) can't be word-wrapped, so it
  // used to draw as one line far wider than the canvas and get cut off on both
  // sides. Step the font down (to a readable floor) until the longest word
  // fits, then hard-break whatever still doesn't (see wrapCanvasText).
  const words = text.split(/\s+/).filter(Boolean);
  const setFont = (px: number) => {
    ctx.font = `700 ${px}px ${TEXT_STORY_FONT_FAMILY}`;
  };
  setFont(fontSize);
  while (fontSize > 44 && words.some((w) => ctx.measureText(w).width > maxWidth)) {
    fontSize -= 4;
    setFont(fontSize);
  }
  const lines = wrapCanvasText(ctx, words, maxWidth);
  // Very long text: keep the whole block inside the frame (with margin).
  // An excerpt of a long story is top-aligned (below the viewer's header/progress bars) and must stay out of the
  // bottom third, where the collapsed caption sits: top 13%, block at most 52% tall, so it ends by ~65%.
  const topAlignedY = canvas.height * 0.13;
  const maxBlockHeight = topAlign ? canvas.height * 0.52 : canvas.height * 0.86;
  while (fontSize > 28 && lines.length * fontSize * 1.3 > maxBlockHeight) {
    fontSize -= 4;
    setFont(fontSize);
    lines.splice(0, lines.length, ...wrapCanvasText(ctx, words, maxWidth));
  }

  const lineHeight = fontSize * 13 / 10;
  const startY = topAlign ? topAlignedY + lineHeight / 2 : canvas.height / 2 - ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((line, i) => ctx.fillText(line, canvas.width / 2, startY + i * lineHeight));

  const blob: Blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))), "image/png");
  });
  // Read into a plain ArrayBuffer-backed File rather than using the Blob
  // directly — same reasoning as resizeImageFile/captureVideoFrame in
  // upload-client.ts (a canvas.toBlob() Blob has been confirmed backed by
  // an already-invalid temp file on Android WebView).
  const buffer = await blob.arrayBuffer();
  return new File([buffer], "story-text.png", { type: "image/png" });
}

/**
 * A picked photo, made uploadable: its real type is worked out case-insensitively from the type or extension
 * (normalizeMediaType: an empty type, `.HEIC`, `image/jpg`), then it is decoded and re-encoded on a canvas
 * (resizeImageFile: long side <= 1920px, so iOS's canvas-area limit is never reached, and HEIC/HEIF become WebP, or
 * PNG on Safari, which can't encode WebP). Anything still not JPEG/PNG/WebP afterwards couldn't be decoded here.
 */
async function processImageFile(raw: File): Promise<ProcessResult> {
  const normalized = normalizeMediaType(raw.type, raw.name);
  if (!normalized || normalized.kind !== "image") return { error: "unsupportedFile", step: "image_type", file: raw };
  // GIFs aren't a Story image type, and drawing one would silently keep only its first frame.
  if (normalized.type === "image/gif") return { error: "imageType", step: "image_type", file: raw };
  const typed =
    raw.type === normalized.type ? raw : new File([raw], safeUploadName("image", normalized.type), { type: normalized.type });
  const resized = await resizeImageFile(typed);
  if (!isUploadableImageType(resized.type)) return { error: "imageUnreadable", step: "image_decode", file: raw };
  if (resized.size > MAX_IMAGE_BYTES) return { error: "imageTooLarge", step: "image_size", file: raw };
  return {
    item: {
      id: makeId(),
      file: resized,
      mediaType: "IMAGE",
      previewUrl: URL.createObjectURL(resized),
      upload: { status: "uploading" },
      durationSeconds: null,
      requestId: newClientRequestId(),
    },
  };
}

/**
 * A picked video, made uploadable: type normalized (`.MP4`/`.MOV` in any case, an empty type, `video/x-m4v`), size
 * checked, and its length read with probeVideoDuration, which also handles the Infinity an iPhone screen recording
 * reports until scanned. A length that can't be read on this device lets the video through (createStory doesn't
 * need it); only a known length over the cap refuses it.
 */
async function processVideoFile(raw: File): Promise<ProcessResult> {
  const f = normalizeVideoFile(raw);
  if (!f) return { error: "videoType", step: "video_type", file: raw };
  if (f.size > MAX_VIDEO_BYTES) return { error: "videoTooLarge", step: "video_size", file: raw };
  const duration = await probeVideoDuration(f);
  if (durationVerdict(duration, MAX_VIDEO_SECONDS) === "too_long") {
    return { error: "videoTooLong", step: "video_duration", file: raw, duration };
  }
  return {
    item: {
      id: makeId(),
      file: f,
      mediaType: "VIDEO",
      previewUrl: URL.createObjectURL(f),
      upload: { status: "uploading" },
      durationSeconds: duration,
      requestId: newClientRequestId(),
    },
  };
}

/** Routes one picked file (from any of the inputs) to the photo or video path; never rejects. */
async function processPickedFile(raw: File): Promise<ProcessResult> {
  try {
    const normalized = normalizeMediaType(raw.type, raw.name);
    if (normalized?.kind === "video") return await processVideoFile(raw);
    if (normalized?.kind === "image") return await processImageFile(raw);
    return { error: "unsupportedFile", step: "pick_type", file: raw };
  } catch {
    // A file the picker already invalidated (ERR_UPLOAD_FILE_CHANGED-style) or any other read failure.
    return { error: "fileReadFailed", step: "pick_read", file: raw };
  }
}

/**
 * Migrated onto the shared Sheet component (see that file) — the caller
 * now renders this unconditionally once `open` has ever been true (Sheet's
 * AnimatePresence needs it mounted through its own exit animation), so the
 * reset-on-close block below is what gives a reopened composer its fresh-
 * form behavior back (previously automatic, since each open used to be a
 * brand new mount) — including revoking every outstanding item's object
 * URL, which the existing unmount-only cleanup effect further down no
 * longer reaches on a mere close (the component doesn't actually unmount
 * anymore).
 */
export function StoryUploadModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, locale } = useFeedText();
  const { t: storyText } = useStoryUploadText();
  // Per item: whatever part of a video Story already reached storage, so a retry only redoes what failed.
  const uploadedPartsRef = useRef(new Map<string, { videoUrl?: string; thumbUrl?: string }>());
  const [items, setItems] = useState<StoryItem[]>([]);
  const [caption, setCaption] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();
  // "text": a typed/pasted-text story, rasterized to an image at post time
  // (see renderTextStoryImage) instead of picking a photo/video — mutually
  // exclusive with the media grid below rather than combinable in one
  // batch, matching how a text-story tab works elsewhere (Instagram, etc.).
  const [mode, setMode] = useState<"media" | "text">("media");
  // Text mode holds a list of text stories ("slides"), each posted as its own Story in list order. The editor shows
  // the active one; a single slide is the original one-text-story flow. Pure list rules: src/lib/story-text.ts.
  const [slides, setSlides] = useState<TextStorySlide[]>(() => [makeEmptySlide(0)]);
  const [activeSlideId, setActiveSlideId] = useState(() => slides[0].id);
  const [textPosting, setTextPosting] = useState(false);
  // A quiet line while a post is being retried by itself ("trying again...", "waiting a moment..."): not an error.
  const [postingNote, setPostingNote] = useState<string | null>(null);
  const onPostingStatus = (status: PostingStatus | null) =>
    setPostingNote(status === "retrying" ? storyText.retrying : status === "waiting" ? storyText.waiting : null);
  // A text slide's upload and key, kept per slide while its text and color are unchanged: a retry of the same slide
  // sends the same clientRequestId (never a second Story) and does not upload the picture again.
  // A picture item's key and the caption it was sent with: editing the caption after a failed attempt is new content, so
  // it gets a new key (an unedited retry keeps its key; the item's first key is the one made when it was picked).
  const itemKeyRef = useRef(new Map<string, KeptRequestKey>());
  const textPostRef = useRef(new Map<string, { fingerprint: string; requestId: string; mediaUrl?: string; file?: File }>());
  const [textProgress, setTextProgress] = useState<{ current: number; total: number } | null>(null);
  // Stale-build reloads wait while a Story is being posted (work) and while picked or typed Stories aren't sent (media).
  useReloadHold("work", isPending || textPosting);
  useReloadHold("media", items.length > 0 || slides.some((sl) => sl.text.trim().length > 0));
  const textAreaRef = useRef<HTMLTextAreaElement>(null);
  const slideStripRef = useRef<HTMLUListElement>(null);
  const activeSlide = slides.find((s) => s.id === activeSlideId) ?? slides[0];
  const textValue = activeSlide.text;
  const textBgIndex = activeSlide.bgIndex;
  // Suggested / automatic color for the text being written (src/lib/suggest-post-background.ts). Per slide: `touched`
  // once the person picked a color, undid or declined (never suggested again for that slide); `auto` the color that was
  // there before this composer changed it by itself (what Undo goes back to). Only the color index ever changes.
  const suggestOn = useSuggestBackgroundPref();
  const [slideColorState, setSlideColorState] = useState<Record<string, { touched: boolean; auto?: { prev: number } }>>({});
  const settledText = useSettledValue(textValue, 800);
  const colorState = slideColorState[activeSlide.id];
  const storySuggestion =
    mode === "text" && suggestOn && !colorState?.touched && !colorState?.auto && textValue === settledText
      ? suggestStoryBackground(settledText)
      : null;
  const suggestedIndex = storySuggestion && storySuggestion.index !== textBgIndex ? storySuggestion.index : null;
  // Only a high-confidence happy mood in short text changes the color by itself (no layout is involved here, only a
  // color); everything else is the chip.
  const autoApplyIndex =
    suggestedIndex !== null && storySuggestion?.autoEligible && draftLength(settledText) <= AUTO_APPLY_MAX_CHARS
      ? suggestedIndex
      : null;
  const chipIndex = suggestedIndex !== null && autoApplyIndex === null ? suggestedIndex : null;
  useEffect(() => {
    if (autoApplyIndex === null) return;
    const id = activeSlide.id;
    const prev = textBgIndex;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- applies the suggestion once the typed text has settled; guarded so it cannot repeat (auto is then set)
    setSlides((all) => updateSlide(all, id, { bgIndex: autoApplyIndex }));
    setSlideColorState((all) => ({ ...all, [id]: { touched: false, auto: { prev } } }));
  }, [autoApplyIndex, activeSlide.id, textBgIndex]);
  // An automatic color follows the settled text of its slide: replaced text with another happy mood switches to that
  // color, and text that is no longer a clear happy one (another mood, grief, negation, too long) puts the previous
  // color back, without counting as the person's own choice. A color they picked is never touched (touched is set).
  const autoPrev = colorState?.auto && !colorState.touched ? colorState.auto.prev : null;
  const autoFollow =
    mode === "text" && autoPrev !== null && textValue === settledText
      ? (() => {
          const next = suggestOn ? suggestStoryBackground(settledText) : null;
          return next?.autoEligible && draftLength(settledText) <= AUTO_APPLY_MAX_CHARS ? next.index : -1;
        })()
      : null;
  useEffect(() => {
    if (autoFollow === null || autoPrev === null || autoFollow === textBgIndex) return;
    const id = activeSlide.id;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the settled text changed: the automatic color follows it (or goes back)
    setSlides((all) => updateSlide(all, id, { bgIndex: autoFollow === -1 ? autoPrev : autoFollow }));
    if (autoFollow === -1) {
      setSlideColorState((all) => ({ ...all, [id]: { touched: false } }));
    }
  }, [autoFollow, autoPrev, textBgIndex, activeSlide.id]);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);

  // Revoking each item's object URL only on unmount (not on every items
  // change) needs the latest array available without retriggering the
  // cleanup effect — a ref mirror, kept current via its own effect (never
  // written during render), is the standard way to do that.
  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  // Reset happens at the start of the NEXT open, not at close — revoking
  // still-displayed items' object URLs (or just blanking the form) the
  // moment it closes would visibly break their thumbnails/reset the form
  // while Sheet's exit animation is still fading the whole panel out. A
  // final safety net for "closed and never reopened" still exists below
  // (the real unmount-only cleanup effect).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      // The plain `items` state (not itemsRef) — safe to read during
      // render, unlike a ref; itemsRef only exists for the unmount-only
      // cleanup effect below, which needs the latest array without
      // re-running itself on every items change.
      for (const item of items) URL.revokeObjectURL(item.previewUrl);
      setItems([]);
      setCaption("");
      setError(null);
      setProgress(null);
      setMode("media");
      const fresh = makeEmptySlide(0);
      setSlides([fresh]);
      setActiveSlideId(fresh.id);
      setTextProgress(null);
    }
  }

  useEffect(() => {
    return () => {
      for (const item of itemsRef.current) URL.revokeObjectURL(item.previewUrl);
    };
  }, []);

  function setItemUpload(id: string, upload: UploadState) {
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, upload } : i)));
  }

  /** The words for an error code from either dictionary (story-specific photo/video problems, or the shared ones). */
  function errorMessage(code: string): string {
    if (isStoryUploadCode(code)) return storyText[code];
    if (code === "videoTooLong") return plural(locale, t.stories.upload.errors.videoTooLong, MAX_VIDEO_SECONDS);
    return byCode(t.stories.upload.errors, code);
  }

  /** Marks one tile failed, says why under the grid (a tile's own title isn't visible on a phone) and reports it. */
  function failItem(item: StoryItem, step: string, code: string) {
    const message = errorMessage(code);
    setItemUpload(item.id, { status: "error", message, code });
    // A connection problem is not an error the person has to deal with: the item can still be shared, and it waits in the
    // outbox for the network (the tile keeps its retry control).
    if (!isQueueableCode(code)) setError(format(storyText.failedItem, { message }));
    reportMediaUploadFailure({ surface: "story", step, code, file: item.file, duration: item.durationSeconds });
  }

  /**
   * Uploads a single item's media to R2 the moment it's added, rather than
   * waiting for "Share" — the longer a picked video sits before it's
   * actually read for upload, the more likely Android's content:// picker
   * (Google Photos, a cloud-backed gallery, etc.) has already invalidated
   * the underlying temp file out from under it, which surfaces as a plain
   * "couldn't reach the server" failure with nothing actually wrong
   * network-wise. A multi-item batch (pick more, write a caption, review
   * the grid) makes that dwell time much longer than the old single-file
   * flow's pick-then-immediately-tap-Share, so starting each upload
   * immediately keeps that gap as small as it was before. Retried by
   * tapping the failed item's own retry control, not by re-picking it.
   *
   * A video Story needs its still frame (createStory refuses one without:
   * `frame_required`), so a video whose frame couldn't be made is a failed
   * tile right here, with its own message, instead of a tile that looked
   * ready and only failed after "Share". Whatever already went up (the video,
   * or the frame) is kept for the retry, which only redoes the missing part.
   */
  async function startUpload(item: StoryItem) {
    // Also covers the retry path (the failed tile's own onClick, below):
    // without this, tapping "Tap to retry" left the item's status stuck at
    // "error" for the whole re-upload — no spinner feedback that the tap
    // did anything, and nothing stopped a second tap mid-retry from firing
    // a duplicate concurrent upload of the same file.
    setItemUpload(item.id, { status: "uploading" });
    if (item.mediaType === "IMAGE") {
      const result = await uploadFileDirect(item.file, "story-image");
      if (!result.ok) {
        failItem(item, "image_upload", result.error);
        return;
      }
      setItemUpload(item.id, { status: "done", mediaUrl: result.publicUrl });
      return;
    }

    type Part = { ok: true; url: string } | { ok: false; error: string; step: string };
    const kept = uploadedPartsRef.current.get(item.id) ?? {};
    const videoPart: Promise<Part> = kept.videoUrl
      ? Promise.resolve({ ok: true, url: kept.videoUrl })
      : uploadFileDirect(item.file, "story-video").then((r) =>
          r.ok ? { ok: true, url: r.publicUrl } : { ok: false, error: r.error, step: "video_upload" },
        );
    const framePart: Promise<Part> = kept.thumbUrl
      ? Promise.resolve({ ok: true, url: kept.thumbUrl })
      : captureVideoFrameDetailed(item.file).then(async (captured): Promise<Part> => {
          if (!captured.frame) {
            return { ok: false, error: "frameFailed", step: `frame_capture_${captured.reason ?? "unknown"}` };
          }
          const up = await uploadFileDirect(captured.frame, "video-thumb");
          return up.ok ? { ok: true, url: up.publicUrl } : { ok: false, error: up.error, step: "thumb_upload" };
        });
    const [video, frame] = await Promise.all([videoPart, framePart]);
    uploadedPartsRef.current.set(item.id, {
      videoUrl: video.ok ? video.url : undefined,
      thumbUrl: frame.ok ? frame.url : undefined,
    });
    if (!video.ok) {
      failItem(item, video.step, video.error);
      return;
    }
    if (!frame.ok) {
      failItem(item, frame.step, frame.error);
      return;
    }
    setItemUpload(item.id, { status: "done", mediaUrl: video.url, mediaThumbnailUrl: frame.url });
  }

  function addResults(results: ProcessResult[]) {
    const newItems = results.filter((r): r is { item: StoryItem } => "item" in r).map((r) => r.item);
    const failures = results.filter((r): r is ProcessError => "error" in r);
    for (const failure of failures) {
      reportMediaUploadFailure({
        surface: "story",
        step: failure.step,
        code: failure.error,
        file: failure.file,
        duration: failure.duration,
      });
    }
    const messages = [...new Set(failures.map((r) => errorMessage(r.error)))];
    if (newItems.length) {
      setItems((prev) => [...prev, ...newItems]);
      for (const item of newItems) void startUpload(item);
    }
    setError(messages.length ? messages.join(" ") : null);
  }

  /** Every input (photos+videos, videos, camera) and the Android native photo picker land here. */
  async function addFiles(fileList: FileList | File[] | null) {
    if (!fileList || fileList.length === 0) return;
    // Copied out before the input is cleared (the FileList is live).
    const incoming = Array.from(fileList);
    const results = await Promise.all(incoming.map(processPickedFile));
    addResults(results);
  }

  /**
   * Nicer native multi-select on Android (see native-gallery-picker.ts);
   * null means it didn't run (iOS, web, or an older installed build), so
   * the caller falls back to the plain <input type="file" multiple>, which
   * takes photos AND videos (STORY_DEVICE_ACCEPT): on iPhone this is the
   * only picker, and a photos-only accept list hid every video, screen
   * recordings included. An empty (non-null) array means the user opened
   * the native picker and backed out with nothing selected — a no-op, same
   * as cancelling the file dialog.
   */
  function pickImagesOrFallback() {
    // Decided synchronously: anything but Capacitor Android with the
    // GalleryPicker plugin (iOS above all) opens the <input> in this same
    // tick — an `await` before `.click()` loses the user activation and
    // WebKit silently drops the click.
    if (!shouldUseAndroidNativePicker()) {
      openFilePicker(imageInputRef.current);
      return;
    }
    if (!canOpenPicker()) return;
    void (async () => {
      const native = await pickImagesNative(NATIVE_PICKER_LIMIT);
      if (native) {
        if (native.length > 0) void addFiles(native);
        return;
      }
      openFilePicker(imageInputRef.current);
    })();
  }

  function removeItem(id: string) {
    setItems((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((i) => i.id !== id);
    });
  }

  /** The item's clientRequestId: the one made when it was picked, replaced only when the caption (its content) changed. */
  function keyForItem(item: StoryItem): KeptRequestKey {
    const cleanCaption = caption.trim();
    const kept = itemKeyRef.current.get(item.id);
    const key = kept ? requestKeyFor(kept, cleanCaption, newClientRequestId) : { fingerprint: cleanCaption, id: item.requestId };
    itemKeyRef.current.set(item.id, key);
    return key;
  }

  /** The words for a refused enqueue (the outbox is full, signed out, the file is gone). */
  function enqueueFailureMessage(code: "signed_out" | "limit" | "file_unreadable"): string {
    return code === "limit" ? storyText.outbox.limit : code === "signed_out" ? storyText.outbox.signedOut : errorMessage("file_unreadable");
  }

  /**
   * Saves one item to the device's outbox (src/lib/post-outbox.ts) instead of sending it now: offline, or after a try
   * that failed for the connection. It keeps its clientRequestId and whatever already reached storage, and is sent by
   * itself when the network is back, on app resume and after a restart; a lost answer can never post it twice.
   */
  async function queueItem(item: StoryItem): Promise<{ ok: true } | { ok: false; message: string }> {
    const key = keyForItem(item);
    const parts = uploadedPartsRef.current.get(item.id);
    const done = item.upload.status === "done" ? item.upload : null;
    const saved = await sendLater(
      storyEnqueueInput({
        file: item.file,
        mediaType: item.mediaType,
        uploadedMediaUrl: done?.mediaUrl ?? parts?.videoUrl,
        uploadedThumbUrl: done?.mediaThumbnailUrl ?? parts?.thumbUrl,
        caption,
        durationSeconds: item.durationSeconds,
        clientRequestId: key.id,
      }),
    );
    if (!saved.ok) return { ok: false, message: enqueueFailureMessage(saved.code) };
    itemKeyRef.current.delete(item.id);
    return { ok: true };
  }

  /**
   * Posts one already-uploaded item's story row, through POST /api/stories with the item's own clientRequestId: network
   * trouble, timeouts and 5xx are retried by themselves (quietly), a limiter's "not yet" is waited out, and a repeat of
   * an item that already went through answers success without a second Story. Isolated, so one failure never blocks the
   * rest of the batch (see submit()). A failure carries its real cause, never "couldn't reach the server" unless the
   * request itself could not reach it.
   */
  async function postOneStory(
    item: StoryItem & { upload: { status: "done"; mediaUrl: string; mediaThumbnailUrl?: string } },
  ): Promise<{ ok: true } | { ok: false; code: string; message: string }> {
    const fd = new FormData();
    const key = keyForItem(item);
    fd.set("clientRequestId", key.id);
    fd.set("mediaType", item.mediaType);
    fd.set("mediaUrl", item.upload.mediaUrl);
    if (item.upload.mediaThumbnailUrl) fd.set("mediaThumbnailUrl", item.upload.mediaThumbnailUrl);
    // The video's length when this device could read it: what a later repost of the Story to Feed or Muse routes its
    // video check on (a video Story without it can't be reposted there).
    if (item.mediaType === "VIDEO" && item.durationSeconds && Number.isFinite(item.durationSeconds) && item.durationSeconds > 0) {
      fd.set("videoDurationSeconds", String(Math.max(1, Math.round(item.durationSeconds))));
    }
    if (caption.trim()) fd.set("caption", caption.trim());

    const result = await submitCreateStory(fd, { onStatus: onPostingStatus });
    if (result.ok) {
      itemKeyRef.current.delete(item.id);
      return { ok: true };
    }
    const code = result.code === "frame_required" ? "frameFailed" : result.code;
    reportMediaUploadFailure({ surface: "story", step: "create_story", code, file: item.file, duration: item.durationSeconds });
    return { ok: false, code, message: errorMessage(code) };
  }

  /** Saves one rendered text slide to the outbox (see queueItem). */
  async function queueTextSlide(
    slide: TextStorySlide,
    kept: { requestId: string; mediaUrl?: string; file?: File },
    needsCaption: boolean,
  ): Promise<{ ok: true } | { ok: false; code: string; message: string }> {
    if (!kept.file) return { ok: false, code: "other", message: errorMessage("other") };
    const saved = await sendLater(
      storyEnqueueInput({
        file: kept.file,
        mediaType: "IMAGE",
        uploadedMediaUrl: kept.mediaUrl,
        caption: needsCaption ? slide.text.trim() : "",
        clientRequestId: kept.requestId,
      }),
    );
    if (!saved.ok) return { ok: false, code: saved.code, message: enqueueFailureMessage(saved.code) };
    return { ok: true };
  }

  /**
   * Rasterizes one text slide into an image, then posts it through the exact same upload + POST /api/stories path as any
   * picked photo. Offline (or after a connection-class failure) the rendered picture goes to the outbox instead.
   */
  async function postTextSlide(slide: TextStorySlide): Promise<{ ok: true } | { ok: false; code: string; message: string }> {
    const trimmed = slide.text.trim();
    const fingerprint = `${slide.bgIndex}|${trimmed}`;
    let kept = textPostRef.current.get(slide.id);
    if (!kept || kept.fingerprint !== fingerprint) {
      kept = { fingerprint, requestId: newClientRequestId() };
      textPostRef.current.set(slide.id, kept);
    }
    try {
      // Long text: the image shows an excerpt (large, readable font) and the full text rides along as the caption,
      // which the viewer collapses behind "Show more".
      const needsCaption = textStoryNeedsCaption(trimmed);
      if (!kept.file) {
        kept.file = await renderTextStoryImage(
          needsCaption ? textStoryExcerpt(trimmed) : trimmed,
          TEXT_STORY_BACKGROUNDS[slide.bgIndex] ?? TEXT_STORY_BACKGROUNDS[0],
          needsCaption,
        );
      }
      if (isDeviceOffline()) return await queueTextSlide(slide, kept, needsCaption);
      if (!kept.mediaUrl) {
        const result = await uploadFileDirect(kept.file, "story-image");
        if (!result.ok) {
          if (isQueueableCode(result.error)) return await queueTextSlide(slide, kept, needsCaption);
          return { ok: false, code: result.error, message: errorMessage(result.error) };
        }
        kept.mediaUrl = result.publicUrl;
      }
      const fd = new FormData();
      fd.set("clientRequestId", kept.requestId);
      fd.set("mediaType", "IMAGE");
      fd.set("mediaUrl", kept.mediaUrl);
      if (needsCaption) fd.set("caption", trimmed);
      const created = await submitCreateStory(fd, { onStatus: onPostingStatus });
      if (!created.ok) {
        if (isQueueableCode(created.code)) return await queueTextSlide(slide, kept, needsCaption);
        return { ok: false, code: created.code, message: errorMessage(created.code) };
      }
      return { ok: true };
    } catch {
      // Drawing the picture itself failed (canvas): nothing to do with the connection.
      return { ok: false, code: "other", message: errorMessage("other") };
    }
  }

  /**
   * Posts every text slide that has text, one at a time in list order (so the Stories keep that order). Each slide is
   * retried on its own (own clientRequestId) and one that cannot be posted does not stop the rest, unless the failure
   * would hit them all (offline, signed out, stale build: shouldStopBatch). Slides already posted leave the list, so a
   * run again can't post them twice; the ones that failed or were never tried stay, with the reason shown.
   */
  async function submitText() {
    const toPost = postableSlides(slides);
    if (toPost.length === 0 || textPosting) return;
    setTextPosting(true);
    setError(null);
    const total = toPost.length;
    const outcomes: BatchItemOutcome[] = [];
    const messages = new Map<string, string>();
    try {
      for (let i = 0; i < toPost.length; i++) {
        if (total > 1) setTextProgress({ current: i + 1, total });
        const outcome = await postTextSlide(toPost[i]);
        if (outcome.ok) {
          outcomes.push({ id: toPost[i].id, ok: true });
          textPostRef.current.delete(toPost[i].id);
        } else {
          outcomes.push({ id: toPost[i].id, ok: false, code: outcome.code });
          messages.set(toPost[i].id, outcome.message);
          if (shouldStopBatch(outcome.code)) break;
        }
      }
    } finally {
      setTextPosting(false);
      setTextProgress(null);
      setPostingNote(null);
    }
    const summary = summarizeBatch(
      toPost.map((sl) => sl.id),
      outcomes,
    );
    if (summary.failed.length === 0) {
      refreshUnlessOffline(router);
      onClose();
      return;
    }
    // The editor is read-only while posting, so `slides` is still the list this run started from.
    const firstFailed = summary.failed[0];
    const next = slidesAfterPosting(slides, new Set(summary.posted), firstFailed.id, () => makeEmptySlide(0));
    setSlides(next.slides);
    setActiveSlideId(next.activeId);
    const reason = messages.get(firstFailed.id) ?? errorMessage("other");
    if (summary.posted.length > 0) {
      setError(format(storyText.textPartial, { posted: summary.posted.length, total, reason }));
      refreshUnlessOffline(router);
    } else {
      setError(reason);
    }
  }

  function setActiveText(text: string) {
    setSlides((prev) => updateSlide(prev, activeSlide.id, { text }));
  }

  function setActiveBackground(bgIndex: number) {
    setSlides((prev) => updateSlide(prev, activeSlide.id, { bgIndex }));
    // Their own pick ends any suggestion for this slide.
    const id = activeSlide.id;
    setSlideColorState((all) => ({ ...all, [id]: { touched: true } }));
  }

  function scrollSlideIntoView(id: string) {
    requestAnimationFrame(() => {
      slideStripRef.current
        ?.querySelector<HTMLElement>(`[data-slide-id="${CSS.escape(id)}"]`)
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }

  function addAnotherSlide() {
    if (textPosting || canAddSlide(slides, activeSlide.id) !== "ok") return;
    const fresh = makeEmptySlide(nextBackgroundIndex(slides, TEXT_STORY_BACKGROUNDS.length));
    setSlides(addSlide(slides, fresh));
    setActiveSlideId(fresh.id);
    setError(null);
    textAreaRef.current?.focus();
    scrollSlideIntoView(fresh.id);
  }

  function removeTextSlide(id: string) {
    if (textPosting) return;
    const next = removeSlide(slides, id, activeSlide.id, () => makeEmptySlide(0));
    setSlides(next.slides);
    setActiveSlideId(next.activeId);
  }

  /** A tile that Share can take: uploaded, or not uploaded only because of the connection (it goes to the outbox). */
  function isShareable(item: StoryItem): boolean {
    if (item.upload.status === "done") return true;
    if (item.upload.status === "error") return item.upload.code !== undefined && isQueueableCode(item.upload.code);
    // Still uploading while the device is offline: that upload cannot finish, so the file itself is saved for later.
    return isDeviceOffline();
  }

  function submit() {
    const ready = items.filter(isShareable);
    if (ready.length === 0 || isPending) return;
    setError(null);
    startTransition(async () => {
      const total = ready.length;
      setProgress({ done: 0, total });
      const outcomes: BatchItemOutcome[] = [];
      const failures = new Map<string, string>();
      // Once a try failed for the connection, the rest would meet the same wall: they all go to the outbox instead.
      let wall = false;

      // One at a time, in the order shown, so the Stories keep that order. Each item has its own clientRequestId and is
      // retried by itself, so a failure partway through leaves the earlier successes in place and never blocks the rest.
      // Offline, an item that is not uploaded yet, or one whose try failed for the connection, is saved to the outbox
      // (sent by itself when the network is back); a refusal or a signed-out session still stops the batch. Items already
      // posted or saved leave the grid, so Share again only handles what is left, and the keys make a repeat harmless.
      for (const item of ready) {
        let outcome: { ok: true } | { ok: false; code: string; message: string };
        if (wall || isDeviceOffline() || item.upload.status !== "done") {
          const queued = await queueItem(item);
          outcome = queued.ok ? { ok: true } : { ok: false, code: "outbox", message: queued.message };
        } else {
          outcome = await postOneStory(item as StoryItem & { upload: Extract<UploadState, { status: "done" }> });
          if (!outcome.ok && isQueueableCode(outcome.code)) {
            wall = true;
            const queued = await queueItem(item);
            outcome = queued.ok ? { ok: true } : { ok: false, code: "outbox", message: queued.message };
          }
        }
        if (outcome.ok) {
          outcomes.push({ id: item.id, ok: true });
          URL.revokeObjectURL(item.previewUrl);
        } else {
          outcomes.push({ id: item.id, ok: false, code: outcome.code });
          failures.set(item.id, outcome.message);
        }
        setProgress((p) => (p ? { done: p.done + 1, total: p.total } : p));
        if (!outcome.ok && shouldStopBatch(outcome.code)) break;
      }

      setProgress(null);
      setPostingNote(null);
      const summary = summarizeBatch(
        ready.map((i) => i.id),
        outcomes,
      );
      const postedIds = new Set(summary.posted);
      // Failed items stay, marked with why; items never tried stay as they were.
      setItems((prev) => prev.filter((i) => !postedIds.has(i.id)).map((i) => ({ ...i, postFailure: failures.get(i.id) })));

      if (summary.failed.length > 0 || summary.notTried.length > 0) {
        setError(
          format(t.stories.upload.partial, {
            posted: summary.posted.length,
            total,
            failed: total - summary.posted.length,
            reason: failures.get(summary.failed[0]?.id ?? "") ?? t.stories.upload.partialReason,
          }),
        );
        if (summary.posted.length > 0) refreshUnlessOffline(router);
        return;
      }

      // Never a refresh offline: its RSC fetch would fail and Next would fall back to a hard navigation, replacing the
      // app with the offline page while the outbox is still handing the saved Story to the native uploader.
      refreshUnlessOffline(router);
      onClose();
    });
  }

  const textPostableCount = postableSlides(slides).length;
  const addSlideCheck = canAddSlide(slides, activeSlide.id);
  const activeSlideNumber = slides.findIndex((s) => s.id === activeSlide.id) + 1;
  const offline = useNetworkQuality() === "offline";
  const readyCount = items.filter(isShareable).length;
  // Offline an upload cannot finish, so waiting for it would block Share for good: it saves the files for later instead.
  const anyUploading = !offline && items.some((i) => i.upload.status === "uploading");

  return (
    // Portaled by Sheet into the root overlay host (src/components/overlay-root.tsx) on the sheet layer: never inside
    // the Home story tray's horizontal scroller or the avatar that opened it. It used to sit in a `relative z-[70]`
    // wrapper there, a stacking context inside that scroller, which is where it came up invisible on iPhone
    // (2026-11-14). The panel is bounded to the space between the safe areas and scrolls by itself, so Share is
    // always reachable (.overlay-panel-bounded, globals.css).
    <Sheet open={open} onClose={onClose} title={t.stories.addToStory} panelClassName="overlay-panel-bounded">
        {/* Switching modes mid-batch would mean juggling two unrelated
            in-progress flows (uploaded media items vs. a typed draft) at
            once, so the toggle itself only shows before either has
            started — once a photo/video is added, this is committed to
            "media" for this open of the modal. */}
        {items.length === 0 && (
          <div className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-background p-1">
            <button
              type="button"
              onClick={() => setMode("media")}
              aria-pressed={mode === "media"}
              className={cn(
                "rounded-md py-1.5 text-xs font-medium",
                mode === "media" ? "bg-surface shadow-[var(--shadow-sm)]" : "text-foreground-soft",
              )}
            >
              {t.stories.upload.photoVideo}
            </button>
            <button
              type="button"
              onClick={() => setMode("text")}
              aria-pressed={mode === "text"}
              className={cn(
                "rounded-md py-1.5 text-xs font-medium",
                mode === "text" ? "bg-surface shadow-[var(--shadow-sm)]" : "text-foreground-soft",
              )}
            >
              {t.stories.upload.text}
            </button>
          </div>
        )}

        {mode === "text" ? (
          <div className="mt-3">
            <div
              // Story-shaped (9:16) but never taller than about half the visible screen, so the colours and Share
              // stay on screen with the keyboard up; the posted image is drawn at its own fixed size regardless.
              className="relative mx-auto flex aspect-[9/16] h-[min(55dvh,36rem)] max-w-full items-center justify-center overflow-hidden rounded-lg p-6"
              style={{ backgroundColor: TEXT_STORY_BACKGROUNDS[textBgIndex].bg }}
            >
              <textarea dir="auto"
                ref={textAreaRef}
                aria-label={
                  slides.length > 1
                    ? `${t.stories.upload.textLabel} (${format(storyText.editSlide, { index: activeSlideNumber })})`
                    : t.stories.upload.textLabel
                }
                value={textValue}
                onChange={(e) => setActiveText(e.target.value.slice(0, TEXT_STORY_MAX_CHARS))}
                placeholder={t.stories.upload.textPlaceholder}
                maxLength={TEXT_STORY_MAX_CHARS}
                readOnly={textPosting}
                autoFocus
                className="h-full w-full min-w-0 max-w-full resize-none break-words bg-transparent text-center text-lg font-semibold outline-none [overflow-wrap:anywhere] placeholder:opacity-60"
                style={{ color: TEXT_STORY_BACKGROUNDS[textBgIndex].fg }}
              />
              {slides.length > 1 && (
                <button
                  type="button"
                  onClick={() => removeTextSlide(activeSlide.id)}
                  disabled={textPosting}
                  aria-label={format(storyText.removeSlide, { index: activeSlideNumber })}
                  className="absolute end-1 top-1 flex h-11 w-11 items-center justify-center disabled:opacity-50"
                >
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white">
                    <X size={14} />
                  </span>
                </button>
              )}
            </div>

            {slides.length > 1 && (
              <>
                <ul
                  ref={slideStripRef}
                  aria-label={storyText.slidesLabel}
                  className="mt-3 flex gap-2 overflow-x-auto overscroll-x-contain pb-1"
                >
                  {slides.map((slide, i) => {
                    const colors = TEXT_STORY_BACKGROUNDS[slide.bgIndex] ?? TEXT_STORY_BACKGROUNDS[0];
                    const active = slide.id === activeSlide.id;
                    return (
                      <li key={slide.id} data-slide-id={slide.id} className="shrink-0">
                        <button
                          type="button"
                          onClick={() => setActiveSlideId(slide.id)}
                          disabled={textPosting}
                          aria-label={format(storyText.editSlide, { index: i + 1 })}
                          aria-current={active ? "true" : undefined}
                          className={cn(
                            "flex h-14 w-11 items-center justify-center rounded-lg border-2 text-sm font-semibold disabled:opacity-60",
                            active ? "border-accent" : "border-line",
                            !isPostableSlide(slide) && "border-dashed",
                          )}
                          style={{ backgroundColor: colors.bg, color: colors.fg }}
                        >
                          {i + 1}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-1 text-center text-[0.6875rem] text-foreground-soft">{storyText.slidesHint}</p>
              </>
            )}

            <div className="mt-3 flex items-center justify-center gap-2">
              {TEXT_STORY_BACKGROUNDS.map((c, i) => (
                <button
                  key={c.bg}
                  type="button"
                  onClick={() => setActiveBackground(i)}
                  aria-label={format(t.stories.upload.background, { index: i + 1 })}
                  aria-pressed={i === textBgIndex}
                  className={cn(
                    "h-7 w-7 rounded-full border-2",
                    i === textBgIndex ? "border-accent" : "border-line",
                  )}
                  style={{ backgroundColor: c.bg }}
                />
              ))}
            </div>

            {colorState?.auto && !colorState.touched && (
              <BackgroundSuggestionChip
                mode="applied"
                className="justify-center"
                swatch={{ backgroundColor: TEXT_STORY_BACKGROUNDS[textBgIndex]?.bg }}
                label={t.stories.upload.suggest.autoApplied}
                primaryText={t.stories.upload.suggest.undo}
                primaryLabel={t.stories.upload.suggest.undoLabel}
                onPrimary={() => {
                  const id = activeSlide.id;
                  const back = colorState.auto?.prev ?? 0;
                  setSlides((all) => updateSlide(all, id, { bgIndex: back }));
                  setSlideColorState((all) => ({ ...all, [id]: { touched: true } }));
                }}
              />
            )}
            {chipIndex !== null && (
              <BackgroundSuggestionChip
                mode="suggest"
                className="justify-center"
                swatch={{ backgroundColor: TEXT_STORY_BACKGROUNDS[chipIndex]?.bg }}
                label={t.stories.upload.suggest.suggested}
                primaryText={t.stories.upload.suggest.apply}
                primaryLabel={t.stories.upload.suggest.applyLabel}
                onPrimary={() => setActiveBackground(chipIndex)}
                dismissLabel={t.stories.upload.suggest.dismissLabel}
                onDismiss={() => {
                  const id = activeSlide.id;
                  setSlideColorState((all) => ({ ...all, [id]: { touched: true } }));
                }}
              />
            )}

            <button
              type="button"
              onClick={addAnotherSlide}
              disabled={addSlideCheck !== "ok" || textPosting}
              className="mt-3 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg border border-line px-4 py-2 text-sm font-medium disabled:opacity-50"
            >
              <Plus size={16} />
              {storyText.addAnother}
            </button>
            {slides.length >= TEXT_STORY_MAX_SLIDES && (
              <p className="mt-1 text-center text-[0.6875rem] text-foreground-soft">
                {format(storyText.slidesFull, { max: TEXT_STORY_MAX_SLIDES })}
              </p>
            )}

            {error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}
            {postingNote && <p role="status" className="mt-2 text-xs text-foreground-soft">{postingNote}</p>}
            {offline && <p role="status" className="mt-2 text-xs text-foreground-soft">{storyText.outbox.offlineHint}</p>}

            <button
              type="button"
              disabled={textPostableCount === 0 || textPosting}
              onClick={submitText}
              className="mt-3 w-full rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-ink disabled:opacity-50"
            >
              {textPosting
                ? textProgress
                  ? format(storyText.postingOf, { current: textProgress.current, total: textProgress.total })
                  : t.stories.upload.posting
                : textPostableCount > 1
                  ? plural(locale, storyText.shareTexts, textPostableCount)
                  : t.stories.upload.share}
            </button>
            <p className="mt-2 text-center text-[0.6875rem] text-foreground-soft">{t.stories.upload.disappears}</p>
          </div>
        ) : (
          <>
        {/* "Upload from device" when Android's native photo picker isn't
            there (always on iPhone): photos AND videos. It used to list the
            three exact image types, which made iOS hide every video (screen
            recordings included) from this picker. `image/*` also keeps iOS
            converting HEIC photos to JPEG on the way in. */}
        <input
          ref={imageInputRef}
          type="file"
          accept={STORY_DEVICE_ACCEPT}
          multiple
          className="hidden"
          onChange={(e) => {
            markNativePickerInactive();
            void addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        {/* accept must include the literal "image/*" — Capacitor's own
            WebView file-chooser handler only routes a capture-enabled
            input to the native camera intent when
            acceptTypes.contains("image/*") is true; see avatar-upload.tsx's
            camera input for the full explanation. */}
        <input
          ref={cameraInputRef}
          type="file"
          accept={`${IMAGE_TYPES.join(",")},image/*`}
          capture="environment"
          className="hidden"
          onChange={(e) => {
            markNativePickerInactive();
            void addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        {/* accept must include the literal "video/*" — confirmed live via
            adb logcat on a real Samsung device: the WebView's file-chooser
            collapses this multi-type accept list to a single MIME type on
            the GET_CONTENT intent (typ=video/mp4 only, video/webm silently
            dropped), so a video whose reported type doesn't match that one
            exact string never shows as pickable. See post-composer.tsx's
            equivalent input for the full writeup. */}
        <input
          ref={videoInputRef}
          type="file"
          accept={`${VIDEO_TYPES.join(",")},video/*`}
          multiple
          className="hidden"
          onChange={(e) => {
            markNativePickerInactive();
            void addFiles(e.target.files);
            e.target.value = "";
          }}
        />

        {items.length > 0 ? (
          <div className="mt-3 grid grid-cols-3 gap-2">
            {items.map((item) => (
              <div key={item.id} className="relative aspect-square overflow-hidden rounded-lg bg-black">
                {item.mediaType === "IMAGE" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.previewUrl} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
                ) : (
                  <>
                    {/* #t=0.1 + preload: iOS otherwise paints nothing for a paused, never-played <video> (a black tile). */}
                    <video src={`${item.previewUrl}#t=0.1`} muted playsInline preload="metadata" className="h-full w-full object-cover" />
                    <Video size={14} className="absolute bottom-1 start-1 text-white drop-shadow" />
                  </>
                )}

                {item.upload.status === "uploading" && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/50">
                    <Loader2 size={20} className="animate-spin text-white" />
                  </div>
                )}
                {item.upload.status === "error" && (
                  <button
                    type="button"
                    onClick={() => startUpload(item)}
                    title={format(t.stories.upload.retryTitle, { message: item.upload.status === "error" ? item.upload.message : "" })}
                    className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/70 text-white"
                  >
                    <AlertCircle size={18} />
                    <span className="text-[0.625rem] font-medium">{t.stories.upload.tapToRetry}</span>
                  </button>
                )}

                {item.postFailure && item.upload.status === "done" && (
                  <span
                    role="img"
                    aria-label={item.postFailure}
                    title={item.postFailure}
                    className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-danger/90 py-0.5 text-white"
                  >
                    <AlertCircle size={12} />
                  </span>
                )}

                <button
                  type="button"
                  onClick={() => removeItem(item.id)}
                  disabled={isPending}
                  aria-label={t.stories.upload.remove}
                  className="absolute end-1 top-1 rounded-full bg-black/60 p-1 text-white disabled:opacity-50"
                >
                  <X size={12} />
                </button>
              </div>
            ))}

            {!isPending && (
              <div className="flex aspect-square items-center justify-center rounded-lg border border-dashed border-line">
                <MediaPickerButton
                  // Opens downward: the panel scrolls (overlay-panel-bounded), and a menu opening upward from near its top
                  // would be cut off by it; downward it just extends the scroll.
                  menuPlacement="bottom"
                  icon={<Upload size={16} />}
                  title={t.stories.upload.addMore}
                  options={[
                    { label: t.stories.upload.addPhotos, icon: <Upload size={14} />, onSelect: pickImagesOrFallback },
                    {
                      label: t.stories.upload.takePhoto,
                      icon: <Camera size={14} />,
                      onSelect: () => {
                        openFilePicker(cameraInputRef.current);
                      },
                    },
                    {
                      label: t.stories.upload.addVideos,
                      icon: <Video size={14} />,
                      onSelect: () => {
                        openFilePicker(videoInputRef.current);
                      },
                    },
                  ]}
                />
              </div>
            )}
          </div>
        ) : (
          <div className="mt-3 flex items-center justify-center gap-4 rounded-lg border border-dashed border-line py-10">
            <MediaPickerButton
                  // Opens downward: the panel scrolls (overlay-panel-bounded), and a menu opening upward from near its top
                  // would be cut off by it; downward it just extends the scroll.
                  menuPlacement="bottom"
              icon={<Upload size={18} />}
              title={t.stories.upload.addPhotos}
              options={[
                {
                  label: t.stories.upload.uploadFromDevice,
                  icon: <Upload size={14} />,
                  onSelect: pickImagesOrFallback,
                },
                {
                  label: t.stories.upload.takePhoto,
                  icon: <Camera size={14} />,
                  onSelect: () => {
                    openFilePicker(cameraInputRef.current);
                  },
                },
              ]}
            />
            <MediaPickerButton
                  // Opens downward: the panel scrolls (overlay-panel-bounded), and a menu opening upward from near its top
                  // would be cut off by it; downward it just extends the scroll.
                  menuPlacement="bottom"
              icon={<Video size={18} />}
              title={t.stories.upload.addVideos}
              options={[
                {
                  label: t.stories.upload.uploadFromDevice,
                  icon: <Upload size={14} />,
                  onSelect: () => {
                    openFilePicker(videoInputRef.current);
                  },
                },
              ]}
            />
          </div>
        )}

        {items.length > 0 && (
          <>
            <p className="mt-2 text-center text-[0.6875rem] text-foreground-soft">
              {plural(locale, t.stories.upload.added, items.length)}
            </p>
            <input dir="auto"
              type="text"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              maxLength={200}
              placeholder={items.length > 1 ? t.stories.upload.captionAll : t.stories.upload.caption}
              aria-label={items.length > 1 ? t.stories.upload.captionAll : t.stories.upload.caption}
              className="mt-2 w-full rounded-lg border border-line bg-background px-3 py-2 text-sm outline-none focus:border-accent"
            />
          </>
        )}

        {error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}
        {postingNote && <p role="status" className="mt-2 text-xs text-foreground-soft">{postingNote}</p>}
        {offline && <p role="status" className="mt-2 text-xs text-foreground-soft">{storyText.outbox.offlineHint}</p>}

        <button
          type="button"
          disabled={readyCount === 0 || anyUploading || isPending}
          onClick={submit}
          className="mt-3 w-full rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-ink disabled:opacity-50"
        >
          {isPending
            ? progress
              ? format(t.stories.upload.postingProgress, { done: progress.done, total: progress.total })
              : t.stories.upload.posting
            : anyUploading
              ? t.stories.upload.uploading
              : readyCount > 1
                ? format(t.stories.upload.shareCount, { count: readyCount })
                : t.stories.upload.share}
        </button>
        <p className="mt-2 text-center text-[0.6875rem] text-foreground-soft">{t.stories.upload.disappears}</p>
          </>
        )}
    </Sheet>
  );
}
