"use client";

import { useEffect, useId, useMemo, useRef, useState, useTransition, type ClipboardEvent, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Calendar, Camera, Circle, ImageDown, ImagePlus, Link as LinkIcon, Mic, Music2, Palette, Upload, Video, X } from "lucide-react";
import { confirmPostDeviceChallenge } from "@/app/actions/circles";
import { addImageFromUrl } from "@/app/actions/media";
import { abortMultipartViaRoute, completeMultipartViaRoute, startNativeVideoViaRoute } from "@/lib/upload-routes-client";
import { presignFailureCode } from "@/lib/upload-errors";
import { resolveSharedVideoLink } from "@/app/actions/embeds";
import {
  uploadFileDirect,
  uploadVideoWithThumb,
  resizeImageFile,
  withRetry,
  probeVideoDuration,
  releaseUploads,
  pendingUploadPhase,
  type ClientUploadResult,
} from "@/lib/upload-client";
import { useEagerUploads } from "@/lib/use-eager-uploads";
import {
  attemptLeaseMs,
  createAttemptController,
  draftFingerprint,
  newRequestKey,
  retryAdvice,
  type AttemptBodyResult,
  type AttemptController,
  type AttemptFailure,
  type AttemptStep,
  type CreateAnswer,
  type LeaseTimeoutDiagnostics,
  type RetryAdvice,
} from "@/lib/post-submit-attempt";
import { submitCreatePost } from "@/lib/post-create-client";
import { isQueueableCode } from "@/lib/post-outbox";
import { postEnqueueInput } from "@/lib/post-outbox-enqueue";
import { isDeviceOffline, sendLater } from "@/lib/post-outbox-client";
import { refreshUnlessOffline } from "@/lib/offline-safe-router";
import { useStoryUploadText } from "@/components/story-upload-text";
import {
  stashFailedPostDraft,
  subscribeFailedPostDraft,
  takeFailedPostDraft,
  type FailedPostDraft,
} from "@/lib/failed-post-draft";
import { reportMediaUploadFailure } from "@/lib/media-upload-diagnostics";
import { usePostUploadText } from "@/components/post-upload-text";
import { parseVideoEmbedUrl, type EmbedProvider } from "@/lib/video-embed";
import { normalizeLinkUrl } from "@/lib/link-url";
import { EmojiPickerButton } from "@/components/emoji-picker-button";
import { consumePendingShareMedia, subscribePendingShareMedia } from "@/lib/share-target-store";
import {
  addOptimisticPost,
  removeOptimisticPost,
  markOptimisticPostError,
} from "@/lib/optimistic-posts-store";
import { GifPickerButton } from "@/components/gif-picker-button";
import { EmojiTypeSuggestions } from "@/components/emoji-type-suggestions";
import { VideoRecorderModal } from "@/components/video-recorder-modal";
import { MediaPickerButton } from "@/components/media-picker-button";
import { pickImagesNative } from "@/lib/native-gallery-picker";
import { pickVideoNative, uploadVideoNative } from "@/lib/native-video-picker";
import {
  markNativePickerInactive,
  openFilePicker,
  canOpenPicker,
  shouldUseAndroidNativePicker,
} from "@/lib/native-picker-activity";
import { useReloadHold } from "@/lib/stale-build-client";
import { useReloadDraftRestore } from "@/lib/use-reload-draft";
import { DictationRecorder, dictationErrorMessage } from "@/components/dictation-recorder";
import { useUiText, useShellText } from "@/components/ui-text";
import { cn } from "@/lib/utils";
import { announce } from "@/lib/announce";
import { useFeedText } from "@/components/feed-text";
import { format, plural, byCode } from "@/lib/i18n/locales";
import { EVENT_SERIES_MAX_OCCURRENCES, EVENT_SERIES_MIN_OCCURRENCES, type EventRepeatFrequency } from "@/lib/event-recurrence";
import { normalizeVideoFile } from "@/lib/video-file";
import {
  STYLED_POST_MAX_CHARS,
  postBackgroundStyle,
  styledPostTextSize,
  type PostBackgroundKey,
} from "@/lib/post-backgrounds";
import { PostBackgroundPicker } from "@/components/post-background-picker";
import { BackgroundSuggestionChip } from "@/components/background-suggestion-chip";
import {
  decideBackgroundSuggestion,
  draftEligible,
  draftLength,
  shouldReevaluate,
  type SuggestClock,
} from "@/lib/suggest-post-background";
import { useSuggestBackgroundPref } from "@/lib/suggest-background-pref";
import { useSettledValue } from "@/lib/use-settled-value";
import { STYLED_POST_BOX } from "@/components/styled-post-text";
import { PostMusicPicker } from "@/components/post-music-picker";
import { ComposerVideoPreview } from "@/components/composer-video-preview";
import type { PostMusicKey } from "@/lib/post-music";
import { stopPostMusic } from "@/lib/post-music-player";

const MAX_IMAGES = 10;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
// Kept in sync with storage.ts's MAX_VIDEO_BYTES — duplicated locally rather
// than imported, since storage.ts pulls in the server-only @aws-sdk/client-s3
// SDK and can't be bundled into a "use client" component.
const MAX_VIDEO_BYTES = 2048 * 1024 * 1024;
// In-browser recording stays short — bounded by MediaRecorder holding the
// whole clip in memory on the recording device, not by moderation coverage.
const MAX_RECORD_VIDEO_SECONDS = 60;
// Picking an existing file can go up to an hour. Kept in sync with
// storage.ts's MAX_VIDEO_DURATION_SECONDS (duplicated locally rather than
// imported — storage.ts pulls in the server-only @aws-sdk/client-s3 SDK and
// can't be bundled into a "use client" component).
const MAX_UPLOAD_VIDEO_SECONDS = 3600;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime"];

const EMBED_PROVIDER_LABELS: Record<EmbedProvider, string> = {
  YOUTUBE: "YouTube",
  VIMEO: "Vimeo",
  TIKTOK: "TikTok",
  DAILYMOTION: "Dailymotion",
  INSTAGRAM: "Instagram",
  FACEBOOK: "Facebook",
};


/** The attempt step a failed upload maps to (upload-client.ts's ClientUploadResult step). */
function uploadFailureStep(result: ClientUploadResult): AttemptStep {
  if (result.ok) return "upload";
  switch (result.step) {
    case "read":
      return "read";
    case "presign":
      return "presign";
    case "put":
    case "multipart":
      return "put";
    case "exception":
      return "exception";
    default:
      return "upload";
  }
}

// datetime-local inputs want "YYYY-MM-DDTHH:mm" in the viewer's own local
// time — Date#toISOString() is UTC, so the offset has to be subtracted out
// by hand rather than just slicing the ISO string.
function nowForDateTimeLocal() {
  const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 16);
}

export function PostComposer({
  circleId,
  channelId,
  placeholder: placeholderProp,
  // Prefilled from the viewer's account-wide default (Settings) — purely a
  // starting point for the per-post picker below, not itself enforced.
  // Meaningless (and hidden) for a Circle post: circleId is always stored
  // PUBLIC server-side since Circle membership is already that post's real
  // access boundary (see createPost/getVisiblePostsWhere).
  defaultVisibility = "PUBLIC",
  // Only used to render the optimistic "Posting…" placeholder (see
  // optimistic-posts-store.ts) — that placeholder shows the real author
  // name/avatar since it appears in a real feed alongside real PostCards.
  // Unused (and fine to leave unset) for a Circle post — see the optimistic
  // dispatch below for why that path doesn't build one at all yet.
  authorName,
  authorAvatarUrl,
}: {
  circleId?: string;
  channelId?: string;
  placeholder?: string;
  defaultVisibility?: "PUBLIC" | "CONNECTIONS_ONLY";
  authorName?: string | null;
  authorAvatarUrl?: string | null;
}) {
  const { t, locale } = useFeedText();
  const { t: shell } = useShellText();
  const { t: postUpload } = usePostUploadText();
  const { t: outboxText } = useStoryUploadText();
  const placeholder = placeholderProp ?? (circleId ? t.composer.circlePlaceholder : t.composer.placeholder);
  // A whole number of minutes is said in minutes, anything else in seconds.
  const inMinutesOrSeconds = (seconds: number, minuteForms: string, secondForms: string) =>
    seconds % 60 === 0 && seconds >= 60 ? plural(locale, minuteForms, seconds / 60) : plural(locale, secondForms, seconds);
  const videoTooLong = inMinutesOrSeconds(
    MAX_UPLOAD_VIDEO_SECONDS,
    t.composer.errors.videoTooLongMinutes,
    t.composer.errors.videoTooLongSeconds,
  );
  const [images, setImages] = useState<File[]>([]);
  const [urlImages, setUrlImages] = useState<string[]>([]);
  const [video, setVideo] = useState<File | null>(null);
  // Attachments start uploading the moment they're picked (while the person writes their caption) instead of when they
  // tap Post; a removed or replaced one has its upload deleted again.
  const eagerItems = useMemo(
    () => [
      ...images.map((file) => ({ file, kind: "post-image" as const })),
      ...(video ? [{ file: video, kind: "post-video" as const, withThumb: true }] : []),
    ],
    [images, video],
  );
  useEagerUploads(eagerItems);
  const [videoDurationSeconds, setVideoDurationSeconds] = useState<number | null>(null);
  // Set when a video was picked via Android's native picker (see
  // pickVideoNative) instead of the plain <input type="file"> — that path
  // uploads the video from native code the moment it's picked rather than
  // waiting for Post (native code never hands the raw bytes to JS at all,
  // so there's no File here to defer uploading the usual way), so this
  // holds the already-uploaded result rather than a File.
  const [nativeVideoUpload, setNativeVideoUpload] = useState<{
    videoUrl: string;
    videoThumbnailUrl?: string;
    videoDurationSeconds?: number;
    name: string;
  } | null>(null);
  const [nativeVideoUploading, setNativeVideoUploading] = useState(false);
  const [embedUrl, setEmbedUrl] = useState<string | null>(null);
  // A picked Giphy GIF URL — never uploaded, so it bypasses uploadAll's
  // File-handling branches entirely.
  const [pendingGif, setPendingGif] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "error" | "uploading">("idle");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [showRecorder, setShowRecorder] = useState(false);
  const [isEvent, setIsEvent] = useState(false);
  const [eventAt, setEventAt] = useState("");
  const [eventLocation, setEventLocation] = useState("");
  // Repeat, for a Circle event only (lib/event-recurrence.ts; createPost re-checks everything).
  const [eventRepeat, setEventRepeat] = useState<"NONE" | EventRepeatFrequency>("NONE");
  const [repeatEnds, setRepeatEnds] = useState<"count" | "until">("count");
  const [repeatCount, setRepeatCount] = useState("4");
  const [repeatUntil, setRepeatUntil] = useState("");
  const repeatFieldId = useId();
  const [showImageUrlInput, setShowImageUrlInput] = useState(false);
  const [imageUrlValue, setImageUrlValue] = useState("");
  const [imageUrlPending, setImageUrlPending] = useState(false);
  const [imageUrlError, setImageUrlError] = useState<string | null>(null);
  const [showEmbedInput, setShowEmbedInput] = useState(false);
  const [embedUrlValue, setEmbedUrlValue] = useState("");
  const [embedError, setEmbedError] = useState<string | null>(null);
  const [showDictation, setShowDictation] = useState(false);
  // Dictation is the one part of this composer in the reader's language (see ui-text.tsx); the rest is English.
  const dictation = useUiText().t.dictation;
  // Set when createPost pauses on an unrecognized device — holds the exact
  // FormData that attempt built (media already uploaded) so, once the
  // emailed code is confirmed, the same post can be resubmitted without
  // re-uploading anything or losing the draft.
  const [deviceChallenge, setDeviceChallenge] = useState<{ id: string; fd: FormData } | null>(null);
  const [deviceCode, setDeviceCode] = useState("");
  const [deviceChallengeError, setDeviceChallengeError] = useState<string | null>(null);
  const [deviceChallengePending, setDeviceChallengePending] = useState(false);
  // Mirrors the (otherwise uncontrolled — see the textarea below)
  // content field's live value, just for driving the emoji suggestion
  // strip — doesn't control the textarea itself, so it stays in sync via
  // the textarea's own onChange plus the two spots below that mutate
  // contentRef.current directly (insertEmoji, appendDictatedText).
  const [suggestionText, setSuggestionText] = useState("");
  // A colored background for a text-only post (src/lib/post-backgrounds.ts), and whether its picker row is open (closing
  // the row keeps the background; "No background" in it takes it off).
  const [background, setBackground] = useState<PostBackgroundKey | null>(null);
  const [showBackgrounds, setShowBackgrounds] = useState(false);
  // Suggested / automatic background (src/lib/suggest-post-background.ts), per draft: `bgDismissed` once the person
  // removed, declined or picked a background themselves (never suggested again for this draft); `autoKey` the preset
  // this composer added on its own (shown with a Remove button); `autoUsed` so it adds at most one per draft.
  const suggestOn = useSuggestBackgroundPref();
  const [bgDismissed, setBgDismissed] = useState(false);
  const [autoKey, setAutoKey] = useState<PostBackgroundKey | null>(null);
  const [autoUsed, setAutoUsed] = useState(false);
  // Whether the text box has focus, and whether it has been left for a while (900 ms): an automatic background is only
  // ever added while the box is NOT focused and has been left, never while typing (on any platform), because the
  // styled box is taller and would move the Post button.
  const [focused, setFocused] = useState(false);
  const [blurSettled, setBlurSettled] = useState(false);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // When a pointer last went down on ANY button of the form (Post, attach, emoji, ...): no automatic background within
  // ~1.2 s of it, so a button can never move between pointerdown and click.
  const lastButtonPointerRef = useRef(0);
  // True once the person tried to type or paste past the styled limit (not merely reached it exactly).
  const [limitHit, setLimitHit] = useState(false);
  const [evaluated, setEvaluated] = useState<{ text: string; clock: SuggestClock }>({ text: "", clock: {} });
  // Optional built-in music (src/lib/post-music.ts) and whether its picker is open (closing it keeps the choice).
  const [music, setMusic] = useState<PostMusicKey | null>(null);
  // The audience picker is an uncontrolled <select>: whether the user moved it off the default (a stale-build reload
  // would quietly put it back, so the draft then isn't "just text").
  const [audienceChanged, setAudienceChanged] = useState(false);
  const [showMusic, setShowMusic] = useState(false);
  const counterId = useId();
  const [isPending, startTransition] = useTransition();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  // The submit lock and idempotency key (post-submit-attempt.ts): begin() is synchronous, so a second tap that lands
  // before React has re-rendered the disabled Post button is dropped instead of creating the post twice; every attempt
  // is settled in a finally (and by its lease if it hangs), so a failure never leaves the composer locked.
  const attemptRef = useRef<AttemptController | null>(null);
  function attempts(): AttemptController {
    attemptRef.current ??= createAttemptController();
    return attemptRef.current;
  }
  // What the person can do about the last failure (shows Retry for "retry"/"wait"); null when there is none.
  const [failureAdvice, setFailureAdvice] = useState<RetryAdvice | null>(null);
  // Whether the composer holds nothing right now (read by the failed-draft restore below, outside render).
  const composerEmptyRef = useRef(true);
  const contentRef = useRef<HTMLTextAreaElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);

  const imageCount = images.length + urlImages.length;
  const hasOtherMedia =
    Boolean(video) || Boolean(nativeVideoUpload) || nativeVideoUploading || Boolean(embedUrl) || Boolean(pendingGif);
  const parsedEmbed = useMemo(() => (embedUrl ? parseVideoEmbedUrl(embedUrl) : null), [embedUrl]);
  // A styled post is text only: any attachment or event details hide the background (and its picker) again, and the
  // post goes out without it; removing the attachment brings the chosen background back.
  // The same presets frame the author's own uploaded video (the whole video, uncropped; the file isn't changed).
  const hasVideo = Boolean(video) || Boolean(nativeVideoUpload);
  const textOnly = imageCount === 0 && !hasOtherMedia && !isEvent;
  const canFrame = hasVideo && !isEvent;
  const canStyle = textOnly || canFrame;
  // A background the composer added by itself (autoKey) is only ever for a text-only post within the styled maximum:
  // once the draft has an attachment / event, or its text is past STYLED_POST_MAX_CHARS, it is dropped (and never sent).
  // A background the person picked themselves keeps its existing rules (it frames an uploaded video).
  const autoBackgroundActive = autoKey !== null && background === autoKey;
  const autoOverMax = autoBackgroundActive && draftLength(suggestionText) > STYLED_POST_MAX_CHARS;
  const autoDropped = autoBackgroundActive && (!textOnly || autoOverMax);
  const activeBackground = canStyle && !autoDropped ? background : null;
  // The styled text box (and its STYLED_POST_MAX_CHARS cap) is for a text-only post only; a video's caption stays ordinary.
  const textBackground = textOnly && !autoOverMax ? background : null;
  const activeBackgroundStyle = postBackgroundStyle(textBackground);
  // Music goes on the author's own video, photo(s) or text post: never a link, linked video, GIF or event.
  const canMusic = !isEvent && !embedUrl && !pendingGif;
  const activeMusic = canMusic ? music : null;
  const styledSize = styledPostTextSize(suggestionText);
  const styledLength = suggestionText.trim().length;
  // Attached media lives only in this component's state — a stale-build
  // reload (lib/stale-build-client.ts) would silently empty the composer.
  // Sending (or a native video upload running) is never reloaded over; media
  // that is only attached waits too, and the "New version available" banner
  // reloads over it only once the user confirmed losing it.
  useReloadHold("work", isPending || status === "uploading" || nativeVideoUploading);
  useReloadHold("media", imageCount > 0 || hasOtherMedia);
  // The text itself survives that reload (reload-draft-stash.ts): it is put back here, once, if the field is empty.
  // Only while the text is everything the user chose: a background, music, an event, a changed audience, a device
  // check or any attachment would not come back, so then the field carries no draft key and counts as unpreserved
  // (automatic reloads wait, and the banner asks first). This composer is always on its page (own profile, a Circle
  // channel the user is a member of), so a kept draft is visibly back after the reload.
  const reloadDraftKey = `post:${circleId ?? ""}:${channelId ?? ""}`;
  const draftKeptOnReload =
    background === null &&
    music === null &&
    !isEvent &&
    !audienceChanged &&
    !deviceChallenge &&
    imageCount === 0 &&
    !hasOtherMedia;
  useReloadDraftRestore(reloadDraftKey, (text) => {
    const el = contentRef.current;
    if (!el || el.value !== "") return;
    el.value = text;
    setSuggestionText(text);
  });

  // The styled preview centres the text vertically, so the textarea is as tall as its text (the box scrolls past
  // that); back to its own rows when the background is taken off.
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    el.style.height = "";
    if (textBackground) el.style.height = `${el.scrollHeight}px`;
  }, [textBackground, suggestionText]);

  // Suggested background: worked out only after a typing pause (no work per keystroke), and re-worked only when the
  // draft changed meaningfully (shouldReevaluate), so the suggestion does not flicker while typing.
  const settledText = useSettledValue(suggestionText, 800);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- follows the debounced text; a functional update that returns the same object when nothing meaningful changed
    setEvaluated((prev) => {
      if (settledText.trim() === "") return prev.text === "" ? prev : { text: "", clock: {} };
      if (prev.text !== "" && !shouldReevaluate(prev.text, settledText, prev.clock)) return prev;
      const now = new Date();
      return { text: settledText, clock: { hour: now.getHours(), month: now.getMonth() + 1, day: now.getDate() } };
    });
  }, [settledText]);
  // An emptied box is a new draft: forget a dismissal, and take back a background this composer added by itself.
  useEffect(() => {
    if (settledText.trim() !== "") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- an emptied (debounced) box is a new draft: reset the per-draft suggestion state
    setBgDismissed(false);
    setAutoUsed(false);
    if (autoKey !== null) {
      setBackground((current) => (current === autoKey ? null : current));
      setAutoKey(null);
    }
  }, [settledText, autoKey]);
  // An automatic background does not outlive the draft being text only (a video, photo, GIF, embed or event was added)
  // or fitting the styled maximum; removing the attachment again does not bring it back (it counts as dismissed).
  useEffect(() => {
    if (!autoDropped) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reacts to the draft stopping being eligible; drops the automatic background for good
    setBackground(null);
    setAutoKey(null);
    setBgDismissed(true);
  }, [autoDropped]);
  const suggestEligible =
    textOnly && !isPending && status !== "uploading" && draftEligible({
      hasMedia: imageCount > 0 || hasVideo,
      hasEmbed: Boolean(embedUrl),
      hasPoll: false,
      isEvent,
    });
  const bgDecision = useMemo(
    () =>
      decideBackgroundSuggestion({
        text: evaluated.text,
        eligible: suggestEligible,
        hasBackground: background !== null,
        dismissed: bgDismissed,
        autoApplied: autoUsed,
        preferenceOn: suggestOn,
        clock: evaluated.clock,
      }),
    [evaluated, suggestEligible, background, bgDismissed, autoUsed, suggestOn],
  );
  // An automatic background follows the settled text: when the text is replaced and the fresh decision is a different
  // automatic background the new one takes over, and when it is no longer an automatic one (another mood, a grief or
  // negated text, too long) it is taken off again without counting as dismissed. A background the person picked
  // is never touched (autoKey is null for it), and nothing runs mid-send or before the text settles.
  const autoWanted = useMemo(
    () =>
      autoBackgroundActive && !isPending
        ? decideBackgroundSuggestion({
            text: evaluated.text,
            eligible: textOnly,
            hasBackground: false,
            dismissed: false,
            autoApplied: false,
            preferenceOn: suggestOn,
            clock: evaluated.clock,
          })
        : null,
    [autoBackgroundActive, isPending, evaluated, textOnly, suggestOn],
  );
  useEffect(() => {
    if (autoWanted === null || autoKey === null) return;
    if (autoWanted.action === "auto-apply") {
      if (autoWanted.key === autoKey) return;
      const next = autoWanted.key;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the settled text changed mood: the automatic background follows it
      setBackground(next);
      setAutoKey(next);
      return;
    }
    setBackground(null);
    setAutoKey(null);
    setAutoUsed(false);
  }, [autoWanted, autoKey]);
  // Adds the background by itself only when the text box has been left for a moment (never while it has focus, on any
  // platform), the picker is closed, no submit is in flight and no pointer went down on Post in the last ~1.2 s. While
  // it waits the same decision shows as a pill (never while the box has focus). Re-checked every 400 ms until it may run, and
  // cleared as soon as anything it depends on changes.
  useEffect(() => {
    if (bgDecision.action !== "auto-apply" || focused || !blurSettled || showBackgrounds) return;
    const key = bgDecision.key;
    let timer: ReturnType<typeof setTimeout>;
    const attempt = () => {
      const active = document.activeElement;
      const onButton = active instanceof HTMLButtonElement;
      if (
        Date.now() - lastButtonPointerRef.current < 1200 ||
        attempts().isLocked() ||
        active === contentRef.current ||
        onButton
      ) {
        timer = setTimeout(attempt, 400);
        return;
      }
      setBackground(key);
      setAutoKey(key);
      setAutoUsed(true);
    };
    timer = setTimeout(attempt, 300);
    return () => clearTimeout(timer);
  }, [bgDecision, focused, blurSettled, showBackgrounds]);
  useEffect(() => () => {
    if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
  }, []);
  // The styled box stops at STYLED_POST_MAX_CHARS: only a keystroke or paste that would go PAST it counts as hitting the limit.
  function handleBeforeInput(e: FormEvent<HTMLTextAreaElement>) {
    if (!textBackground || autoBackgroundActive) return;
    const el = e.currentTarget;
    const ev = e.nativeEvent as InputEvent;
    if (!ev.inputType?.startsWith("insert")) return;
    const incoming = (ev.data ?? ev.dataTransfer?.getData("text/plain") ?? "").length;
    const kept = el.value.length - (el.selectionEnd - el.selectionStart);
    if (incoming > 0 && kept + incoming > STYLED_POST_MAX_CHARS) setLimitHit(true);
  }
  function handleContentFocus() {
    if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
    setFocused(true);
    setBlurSettled(false);
  }
  function handleContentBlur() {
    setFocused(false);
    if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
    blurTimerRef.current = setTimeout(() => setBlurSettled(true), 900);
  }
  // Per-draft suggestion state, cleared at once when the composer clears after Post (not after the typing debounce).
  function resetSuggestionState() {
    if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
    setBgDismissed(false);
    setAutoUsed(false);
    setAutoKey(null);
    setLimitHit(false);
    setEvaluated({ text: "", clock: {} });
  }
  const suggestedKey = bgDecision.action === "none" || showBackgrounds ? null : bgDecision.key;

  useEffect(() => {
    composerEmptyRef.current =
      imageCount === 0 && !hasOtherMedia && !isEvent && !deviceChallenge && !contentRef.current?.value.trim();
  });

  // A Home/profile post that couldn't be sent comes back here (failed-post-draft.ts): right away when this composer
  // is on screen and empty, or when it next mounts (the failed card's Retry opens it). Never into a Circle composer.
  useEffect(() => {
    if (circleId) return;
    function restoreFailedDraft() {
      Promise.resolve().then(() => {
        // Not while another post from here is on its way, nor over something the person has started writing.
        if (!composerEmptyRef.current || attempts().isLocked()) return;
        const draft = takeFailedPostDraft();
        if (draft) applyFailedDraft(draft);
      });
    }
    restoreFailedDraft();
    return subscribeFailedPostDraft(restoreFailedDraft);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount/subscribe-only; applyFailedDraft only calls setters
  }, [circleId]);

  function applyFailedDraft(draft: FailedPostDraft) {
    if (contentRef.current) contentRef.current.value = draft.content;
    setSuggestionText(draft.content);
    const visibility = formRef.current?.elements.namedItem("visibility");
    if (draft.visibility && visibility instanceof HTMLSelectElement) {
      visibility.value = draft.visibility;
      setAudienceChanged(draft.visibility !== defaultVisibility);
    }
    setImages(draft.images);
    setUrlImages(draft.urlImages);
    setVideo(draft.video);
    setVideoDurationSeconds(draft.videoDurationSeconds);
    setNativeVideoUpload(draft.nativeVideoUpload);
    setEmbedUrl(draft.embedUrl);
    setPendingGif(draft.pendingGif);
    setBackground(draft.backgroundStyle);
    setShowBackgrounds(draft.backgroundStyle !== null);
    // A draft that failed to send keeps what the person had: no automatic background is added to it.
    setBgDismissed(true);
    setAutoKey(null);
    setMusic(draft.musicTrack ?? null);
    setShowMusic(false);
    setStatus("error");
    setErrorText(draft.message);
    setFailureAdvice(draft.advice);
    removeOptimisticPost(draft.localId);
    announce(postUpload.restored);
  }

  /** The one sentence for a failure: specific where we know what happened, the composer's existing wording otherwise. */
  function failureMessage(failure: AttemptFailure, attempt: number): string {
    switch (failure.code) {
      case "file_unreadable":
        return postUpload.repick;
      case "timeout":
        return postUpload.timeout;
      case "network":
        return postUpload.network;
      case "upload_failed":
        return failure.step === "exception" ? postUpload.somethingWrong : postUpload.uploadFailed;
      case "server_error":
        return postUpload.serverError;
      case "exception":
        return postUpload.somethingWrong;
      case "unauthorized":
        return postUpload.unauthorized;
      case "outbox_limit":
        return outboxText.outbox.limit;
      case "outbox_signed_out":
        return outboxText.outbox.signedOut;
      // Each upload cause has its own sentence (upload-errors.ts): offline, a stalled upload, storage down or refusing
      // the file, an upload address that could not be made.
      case "forbidden":
      case "offline":
      case "upload_timeout":
      case "storage_unavailable":
      case "storage_rejected":
      case "presign_failed":
        return postUpload.errors[failure.code];
      case "rate_limited":
        return attempt >= 2 ? postUpload.rateLimitedRetry : t.composer.errors.rate_limited;
      case "background_too_long":
        return format(t.composer.errors.background_too_long, { max: STYLED_POST_MAX_CHARS });
      default:
        return byCode(t.composer.errors, failure.code);
    }
  }

  function insertEmoji(emoji: string) {
    const el = contentRef.current;
    if (!el) return;
    el.setRangeText(emoji, el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length, "end");
    el.focus();
    setSuggestionText(el.value);
  }

  function appendDictatedText(text: string) {
    const el = contentRef.current;
    const trimmed = text.trim();
    if (!el || !trimmed) return;
    el.value = el.value ? `${el.value} ${trimmed}` : trimmed;
    el.focus();
    setSuggestionText(el.value);
  }

  // Picks up media handed off by ShareTargetGate ("New post" from another
  // app's Share sheet) — see share-target-store.ts. Checked both on mount
  // (covers navigating here from elsewhere) and via subscribePendingShareMedia
  // (covers the case confirmed live: PostComposer lives inline on /home,
  // which is also where ShareTargetGate itself renders over, so
  // router.push("/home") when already there doesn't remount this component
  // at all — the mount check alone silently missed it). Deferred a
  // microtask rather than read synchronously in the effect body — same
  // async-boundary shape as every other "check on mount" effect in this
  // codebase (e.g. ShareTargetGate's own checkForPendingShare().then(...)),
  // which react-hooks/set-state-in-effect wants rather than a same-tick
  // setState call directly in the effect body.
  useEffect(() => {
    function applyShare() {
      Promise.resolve().then(async () => {
        const shared = consumePendingShareMedia();
        if (!shared) return;
        // Through the same pickImages/pickVideo validation (type/size/
        // resize) as any other attach path, not straight into state — a
        // share-sheet hand-off is no more trustworthy than a raw file
        // picker/paste.
        if (shared.images.length > 0) pickImages(shared.images);
        if (shared.video) pickVideo(shared.video);
        if (shared.text) {
          const trimmed = shared.text.trim();
          // A share that's a bare link (no other caption text) is usually
          // a video app's own Share sheet handing over a link instead of
          // the actual file (confirmed live: a shared TikTok video landed
          // in the post body as a plain unclickable URL). Route it through
          // the same embed path "paste a link" already uses instead of
          // dropping it into the caption as inert text — not specific to
          // any one app: if direct parsing fails, resolveSharedVideoLink
          // follows the link's own redirect chain (any app's short/
          // tracking-link scheme, not just TikTok's) and re-checks the
          // landing URL the same way a manually pasted link would be.
          let handled = false;
          if (parseVideoEmbedUrl(trimmed)) {
            addEmbed(trimmed);
            handled = true;
          } else {
            const looksLikeUrl = (() => {
              try {
                new URL(trimmed);
                return true;
              } catch {
                return false;
              }
            })();
            if (looksLikeUrl) {
              const { url: resolved } = await resolveSharedVideoLink(trimmed);
              if (resolved) {
                addEmbed(resolved);
                handled = true;
              }
            }
          }
          if (!handled) appendDictatedText(trimmed);
        }
      });
    }
    applyShare();
    return subscribePendingShareMedia(applyShare);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount/subscribe-only; pickImages/pickVideo/appendDictatedText/addEmbed read current state via closures each render, but this effect's setup only ever needs to run once
  }, []);

  // Object URLs are created once per image set (memoized on `images`), not
  // on every render — creating one inline in JSX would leak a new blob URL
  // on every re-render. The paired effect only handles revocation.
  const imagePreviewUrls = useMemo(
    () => images.map((file) => URL.createObjectURL(file)),
    [images],
  );
  useEffect(() => {
    return () => {
      imagePreviewUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [imagePreviewUrls]);

  // FileList | File[] — a real <input>/paste event always hands this a
  // FileList, but ShareTargetGate's pending-share pickup (below) only has a
  // plain File[] (there's no real DOM FileList to build without a fake
  // DataTransfer), and Array.from() treats both identically.
  async function pickImages(files: FileList | File[] | null) {
    if (!files) return;
    const all = Array.from(files);
    const picked = all.filter((f) => IMAGE_TYPES.includes(f.type));
    // A device/native-picker MIME type this app doesn't recognize (seen
    // live with HEIC/HEIF, the default photo format on several recent
    // Android phones) used to just vanish here with zero feedback — the
    // exact "picked a photo, nothing happened" shape a HEIC pick produced
    // before GalleryPickerPlugin.java started normalizing to JPEG
    // natively. That native fix should mean this never fires for a normal
    // gallery pick anymore, but surfacing it beats a silent no-op if some
    // other device/format combination hits the same gap.
    if (picked.length === 0 && all.length > 0) {
      setStatus("error");
      setErrorText(t.composer.errors.imageFormat);
      return;
    }
    // Resize before the size check — a raw phone photo routinely exceeds
    // 25MB, but the resized version essentially never does, so this check
    // is really just a backstop against a resize failure (rare, fails
    // open to the original file) rather than the normal path.
    let next: File[];
    try {
      next = await Promise.all(picked.map(resizeImageFile));
    } catch (err) {
      console.error("[pickImages] resizeImageFile failed", err);
      setStatus("error");
      setErrorText(t.composer.errors.imageProcess);
      return;
    }
    const tooBig = next.find((f) => f.size > MAX_IMAGE_BYTES);
    if (tooBig) {
      setStatus("error");
      setErrorText(t.composer.errors.imageTooLarge);
      return;
    }
    setVideo(null);
    setVideoDurationSeconds(null);
    setEmbedUrl(null);
    setPendingGif(null);
    const remaining = Math.max(0, MAX_IMAGES - urlImages.length);
    setImages((prev) => [...prev, ...next].slice(0, remaining));
  }

  // Handles an image pasted straight from the keyboard — Gboard's own
  // suggestion strip (stickers, or an image search result) lands here as a
  // real clipboard file the same way a copy-pasted image from Photos would,
  // not as literal text, so a plain textarea wouldn't otherwise do anything
  // useful with it. Routed through the exact same pickImages() as the
  // "Add a photo" button — same resize/size-check/moderation pipeline, no
  // separate path to keep in sync. Only preventDefault()s when there's
  // actually an image to grab; an ordinary text paste (the overwhelming
  // majority of paste events here) falls through untouched.
  function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    if (e.clipboardData.files.length === 0) return;
    e.preventDefault();
    pickImages(e.clipboardData.files);
  }

  async function addImageUrl() {
    const url = imageUrlValue.trim();
    if (!url || imageCount >= MAX_IMAGES) return;
    setImageUrlPending(true);
    setImageUrlError(null);
    const fd = new FormData();
    fd.set("url", url);
    const result = await addImageFromUrl(fd);
    setImageUrlPending(false);
    if (result.error || !result.publicUrl) {
      setImageUrlError(byCode(t.composer.imageUrlErrors, result.error ?? "invalid"));
      return;
    }
    setVideo(null);
    setVideoDurationSeconds(null);
    setEmbedUrl(null);
    setPendingGif(null);
    setUrlImages((prev) => [...prev, result.publicUrl].slice(0, MAX_IMAGES));
    setImageUrlValue("");
    setShowImageUrlInput(false);
  }

  async function pickVideo(rawFile: File | undefined) {
    if (!rawFile) return;
    const file = normalizeVideoFile(rawFile);
    if (!file) {
      setStatus("error");
      setErrorText(t.composer.errors.videoType);
      return;
    }
    if (file.size > MAX_VIDEO_BYTES) {
      setStatus("error");
      setErrorText(t.composer.errors.videoTooLarge);
      return;
    }

    // Attach synchronously rather than waiting on the duration probe below
    // to resolve — that can take a while (or, on some Android devices/
    // codecs, never resolve at all) for a large file. Gating attachment on
    // it left `video` state null in the meantime, so a user who picked a
    // valid video and hit "Post" before it resolved fell through to the
    // generic "attach a photo/video" validation error despite having picked
    // one. Duration is checked in the background below and only removes
    // the video after the fact if it's too long — the common case (post
    // submitted any time after the picker closes) never sees that window
    // at all.
    setImages([]);
    setUrlImages([]);
    setEmbedUrl(null);
    setPendingGif(null);
    setVideo(file);
    setVideoDurationSeconds(null);
    setStatus("idle");
    setErrorText(null);

    // probeVideoDuration (not a plain loadedmetadata read) because some
    // video files — notably anything recorded via VideoRecorderModal's
    // "Record live" option just below, a MediaRecorder WebM blob — report
    // Infinity here until the file is actually scanned; see that
    // function's own doc comment. Resolving the real duration (rather than
    // giving up on it, which this used to do) also means a long recorded
    // video now correctly gets routed to manual review below instead of
    // silently skipping that check.
    const duration = await probeVideoDuration(file);
    // A different file may have been picked while this was resolving —
    // don't clobber it with a stale result.
    setVideo((current) => {
      if (current !== file) return current;
      if (duration === null) {
        // Can't determine duration — fails open (video stays attached
        // unchecked) rather than blocking a post over a client-side probe
        // that isn't a security boundary anyway. The server simply won't
        // get a videoDurationSeconds for this one, so if it's actually
        // over 60s it'll still just publish immediately like before this
        // check existed.
        return current;
      }
      if (duration > MAX_UPLOAD_VIDEO_SECONDS) {
        setStatus("error");
        setErrorText(videoTooLong);
        return null;
      }
      // Sent along with the post, which stores it with the video.
      setVideoDurationSeconds(Math.round(duration));
      return current;
    });
  }

  /**
   * Android-only counterpart to pickVideo, for a video picked via
   * pickVideoNative (see that file for why the plain <input type="file">
   * path is a dead end for video on this platform). Uploads eagerly, right
   * here at pick time, rather than deferring to Post like the File-based
   * path above — native code never hands the raw video bytes to JS at all
   * (see native-video-picker.ts), so there's no File to defer uploading
   * the usual way; the content:// URI itself may also not stay valid
   * indefinitely, so uploading promptly is the safer choice anyway.
   */
  async function handleNativeVideoAttach(native: NonNullable<Awaited<ReturnType<typeof pickVideoNative>>>) {
    if (native.size > MAX_VIDEO_BYTES) {
      setStatus("error");
      setErrorText(t.composer.errors.videoTooLarge);
      return;
    }
    if (native.durationSeconds && native.durationSeconds > MAX_UPLOAD_VIDEO_SECONDS) {
      setStatus("error");
      setErrorText(videoTooLong);
      return;
    }

    setImages([]);
    setUrlImages([]);
    setEmbedUrl(null);
    setPendingGif(null);
    setVideo(null);
    setNativeVideoUpload(null);
    setStatus("idle");
    setErrorText(null);
    setNativeVideoUploading(true);

    try {
      // A one-part multipart upload, not a single-PUT URL: the installed apps' native uploader can't send the signed
      // `If-None-Match: *` that makes those write-once, and a part URL stops working once the upload is completed
      // (see createSinglePartUpload in storage.ts).
      const fd = new FormData();
      fd.set("kind", "post-video");
      fd.set("contentType", native.mimeType);
      fd.set("size", String(native.size));
      const started = await withRetry(() => startNativeVideoViaRoute(fd), 2, 800).catch(() => ({
        error: presignFailureCode({ kind: "reject" }, typeof navigator === "undefined" || navigator.onLine !== false),
      }));
      if (started.error !== null || !("uploadId" in started)) {
        setStatus("error");
        setErrorText(failureMessage({ code: started.error ?? "other" } as AttemptFailure, 1));
        return;
      }
      const ref = new FormData();
      ref.set("key", started.key);
      ref.set("uploadId", started.uploadId);

      const uploaded = await uploadVideoNative(native.uri, started.partUrl, native.mimeType);
      if (!uploaded) {
        void abortMultipartViaRoute(ref).catch(() => {});
        setStatus("error");
        setErrorText(failureMessage({ code: "upload_failed" } as AttemptFailure, 1));
        return;
      }
      ref.set("partCount", "1");
      const completed = await withRetry(() => completeMultipartViaRoute(ref), 3, 800).catch(() => ({ error: "network" as const }));
      if (completed.error !== null) {
        void abortMultipartViaRoute(ref).catch(() => {});
        setStatus("error");
        setErrorText(failureMessage({ code: completed.error === "network" ? "network" : "upload_failed" } as AttemptFailure, 1));
        return;
      }

      // The thumbnail is a small JPEG File already (see
      // pickVideoNative/base64ToFile) — the existing, already-working
      // image upload path handles it from here, same as every other
      // photo upload in this app.
      const thumbnailResult = native.thumbnailFile
        ? await uploadFileDirect(native.thumbnailFile, "video-thumb")
        : null;

      setNativeVideoUpload({
        videoUrl: started.publicUrl,
        videoThumbnailUrl: thumbnailResult?.ok ? thumbnailResult.publicUrl : undefined,
        videoDurationSeconds: native.durationSeconds ?? undefined,
        name: native.name,
      });
    } finally {
      setNativeVideoUploading(false);
    }
  }

  // urlOverride lets the incoming-share handler above set an embed
  // programmatically (a resolved TikTok URL the user never typed anywhere)
  // instead of only ever reading the visible input field.
  function addEmbed(urlOverride?: string) {
    const url = (urlOverride ?? embedUrlValue).trim();
    // A recognized video provider gets a proper iframe embed; any other
    // http(s) link is still accepted and posted as a plain link — only the
    // protocol is checked, no allowlist of hosts.
    if (!parseVideoEmbedUrl(url) && !normalizeLinkUrl(url)) {
      setEmbedError(t.composer.errors.linkInvalid);
      return;
    }
    setImages([]);
    setUrlImages([]);
    setVideo(null);
    setVideoDurationSeconds(null);
    setPendingGif(null);
    setEmbedUrl(url);
    setEmbedError(null);
    setEmbedUrlValue("");
    setShowEmbedInput(false);
  }

  async function uploadAll(): Promise<
    | { error: string; step: AttemptStep }
    | {
        mediaType: "NONE" | "IMAGE" | "VIDEO" | "EMBED" | "LINK" | "GIF";
        mediaUrls: string[];
        /** Storage keys of this composer's own uploads the post will use (pinned before createPost, upload-pins.ts). */
        keys?: string[];
        videoUrl?: string;
        videoThumbnailUrl?: string;
        videoDurationSeconds?: number;
        embedUrl?: string;
      }
  > {
    if (pendingGif) {
      return { mediaType: "GIF", mediaUrls: [pendingGif] };
    }

    if (imageCount > 0) {
      // Each local image is an independent presigned-URL request + direct
      // PUT to R2 — uploading them one at a time in sequence was the main
      // cause of multi-image posts feeling slow. URL-sourced images are
      // already uploaded (that happened when they were added), so they just
      // pass straight through.
      const results = images.length > 0
        ? await Promise.all(images.map((file) => uploadFileDirect(file, "post-image")))
        : [];
      const failed = results.find((r) => !r.ok);
      if (failed && !failed.ok) return { error: failed.error, step: uploadFailureStep(failed) };
      return {
        mediaType: "IMAGE",
        mediaUrls: [...results.map((r) => (r.ok ? r.publicUrl : "")), ...urlImages],
        keys: results.flatMap((r) => (r.ok ? [r.key] : [])),
      };
    }

    if (nativeVideoUpload) {
      // Already uploaded eagerly at pick time by handleNativeVideoAttach —
      // nothing left to do here but hand the results through.
      return {
        mediaType: "VIDEO",
        mediaUrls: [],
        videoUrl: nativeVideoUpload.videoUrl,
        videoThumbnailUrl: nativeVideoUpload.videoThumbnailUrl,
        videoDurationSeconds: nativeVideoUpload.videoDurationSeconds,
      };
    }

    if (video) {
      // Frame capture reads the local file directly — it never depended on
      // the video actually being uploaded yet, so run both uploads
      // concurrently instead of the video → capture → thumbnail chain this
      // used to be. That chain was the main cause of "video posting feels
      // slow": two full network round-trips in sequence when neither one
      // needed to wait for the other.
      // Uploading started when the video was attached (see useEagerUploads), so this usually just collects the result.
      const [videoResult, thumbnailUrl] = await uploadVideoWithThumb(video, "post-video");
      if (!videoResult.ok) return { error: videoResult.error, step: uploadFailureStep(videoResult) };

      return {
        mediaType: "VIDEO",
        mediaUrls: [],
        videoUrl: videoResult.publicUrl,
        videoThumbnailUrl: thumbnailUrl?.ok ? thumbnailUrl.publicUrl : undefined,
        videoDurationSeconds: videoDurationSeconds ?? undefined,
        keys: [videoResult.key, ...(thumbnailUrl?.ok ? [thumbnailUrl.key] : [])],
      };
    }

    if (embedUrl) {
      // Nothing to upload — createPost re-parses and validates this link
      // itself; the client-side parse above is only for instant feedback.
      // A recognized video provider gets the iframe-embed treatment;
      // anything else is posted as a plain link.
      return {
        mediaType: parseVideoEmbedUrl(embedUrl) ? "EMBED" : "LINK",
        mediaUrls: [],
        embedUrl,
      };
    }

    return { mediaType: "NONE", mediaUrls: [] };
  }

  /**
   * Applies createPost's answer (post-create-client.ts) for an already-built, already-media-uploaded FormData, shared
   * by the normal submit and confirmDeviceCode's resubmission. Success and the device step-up are handled here; a
   * failure is returned for the caller to report.
   *
   * `optimisticId`, when set, means the composer already reset its own fields and handed a placeholder to
   * optimistic-posts-store the moment Post was tapped, so a success reports through that placeholder.
   * Absent for confirmDeviceCode's resubmission and for a Circle post or an event, where the composer itself is still
   * the thing to update.
   */
  function handleCreateAnswer(
    answer: CreateAnswer,
    fd: FormData,
    optimisticId?: string,
  ): AttemptBodyResult<"posted" | "device"> {
    if (answer.kind === "device") {
      // Held, not failed — don't clear the draft or the uploaded media
      // reference. The composer switches to a small inline code-entry
      // step; confirmDeviceCode resubmits this same fd once it passes.
      // Rare enough (a genuinely new/unrecognized device) that an
      // optimistic placeholder just gets withdrawn here rather than kept
      // spinning through a step that needs the composer's own UI anyway —
      // deviceChallenge is its own independent state, so its code-entry
      // prompt renders correctly regardless of whether the rest of the
      // composer already looks reset/empty at this point.
      if (optimisticId) removeOptimisticPost(optimisticId);
      setStatus("idle");
      setDeviceChallenge({ id: answer.challengeId, fd });
      return { ok: true, value: "device" };
    }
    if (answer.kind === "error") {
      return { ok: false, failure: { step: "create", code: answer.code, outcome: answer.outcome } };
    }
    resetAfterPost(optimisticId, t.composer.posted);
    return { ok: true, value: "posted" };
  }

  /**
   * The composer after a post that is done with: posted, or saved to the outbox (src/lib/post-outbox.ts) where it is
   * sent by itself. Withdraws the optimistic placeholder (the outbox tray is the indicator for a saved one), announces
   * `announcement`, and empties the composer.
   */
  function resetAfterPost(optimisticId: string | undefined, announcement: string) {
    if (optimisticId) removeOptimisticPost(optimisticId);
    announce(announcement);
    setStatus("idle");
    setErrorText(null);
    setFailureAdvice(null);
    setImages([]);
    setUrlImages([]);
    setVideo(null);
    setVideoDurationSeconds(null);
    setNativeVideoUpload(null);
    setEmbedUrl(null);
    setPendingGif(null);
    setIsEvent(false);
    setEventAt("");
    setEventLocation("");
    setEventRepeat("NONE");
    setRepeatEnds("count");
    setRepeatCount("4");
    setRepeatUntil("");
    setSuggestionText("");
    resetSuggestionState();
    setBackground(null);
    setShowBackgrounds(false);
    setMusic(null);
    setShowMusic(false);
    formRef.current?.reset();
    setAudienceChanged(false);
    // Saved offline: no refresh, its failed RSC fetch would hard-navigate to the offline page (offline-safe-router.ts).
    refreshUnlessOffline(router);
  }

  /**
   * Builds the optimistic placeholder's preview — deliberately its OWN fresh
   * URL.createObjectURL() for a picked file, not a reference to
   * imagePreviewUrls (memoized on `images`, revoked the moment `images`
   * changes — which the optimistic dispatch below does immediately after
   * calling this, to reset the composer). Owned and later revoked by
   * optimistic-posts-store itself once this post's placeholder is removed.
   */
  function buildOptimisticPreview(): { url: string | null; kind: "image" | "video" | "none" } {
    if (images[0]) return { url: URL.createObjectURL(images[0]), kind: "image" };
    if (urlImages[0]) return { url: urlImages[0], kind: "image" };
    if (video) return { url: URL.createObjectURL(video), kind: "video" };
    if (nativeVideoUpload) return { url: nativeVideoUpload.videoUrl, kind: "video" };
    if (pendingGif) return { url: pendingGif, kind: "image" };
    return { url: null, kind: "none" };
  }

  async function confirmDeviceCode() {
    if (!deviceChallenge) return;
    setDeviceChallengeError(null);
    setDeviceChallengePending(true);
    try {
      const res = await confirmPostDeviceChallenge(deviceChallenge.id, deviceCode.trim());
      if (res.error) {
        setDeviceChallengeError(byCode(t.composer.deviceErrors, res.error));
        return;
      }
      const fd = deviceChallenge.fd;
      setDeviceChallenge(null);
      setDeviceCode("");
      setStatus("uploading");
      // Same FormData, same clientRequestId: a resubmission createPost already stored answers success.
      const outcome = handleCreateAnswer(await submitCreatePost(fd), fd);
      if (!outcome.ok) {
        setStatus("error");
        setErrorText(failureMessage(outcome.failure, 1));
        setFailureAdvice(null);
      }
    } catch {
      setDeviceChallengeError(byCode(t.composer.deviceErrors, "network"));
    } finally {
      setDeviceChallengePending(false);
    }
  }

  return (
    <form
      ref={formRef}
      className="rounded-xl border border-line p-4"
      onPointerDownCapture={(e) => {
        if (e.target instanceof Element && e.target.closest("button, [role='button']")) {
          lastButtonPointerRef.current = Date.now();
        }
      }}
      action={(fd) => {
        if (attempts().isLocked()) return;
        const content = String(fd.get("content") ?? "").trim();
        if (!content && imageCount === 0 && !video && !nativeVideoUpload && !embedUrl && !pendingGif && !isEvent) {
          setStatus("error");
          setErrorText(t.composer.errors.empty);
          setFailureAdvice(null);
          return;
        }
        const backgroundStyle = activeBackground;
        if (textBackground && content.length > STYLED_POST_MAX_CHARS) {
          setStatus("error");
          setErrorText(format(t.composer.errors.background_too_long, { max: STYLED_POST_MAX_CHARS }));
          setFailureAdvice(null);
          return;
        }
        if (backgroundStyle) fd.set("backgroundStyle", backgroundStyle);
        else fd.delete("backgroundStyle");
        const musicTrack = activeMusic;
        if (musicTrack) fd.set("musicTrack", musicTrack);
        else fd.delete("musicTrack");
        // A track previewing in the picker stops on Post.
        stopPostMusic();
        if (isEvent) {
          if (!eventAt || new Date(eventAt) <= new Date()) {
            setStatus("error");
            setErrorText(t.composer.errors.eventDate);
            setFailureAdvice(null);
            return;
          }
          if (!eventLocation.trim()) {
            setStatus("error");
            setErrorText(t.composer.errors.eventLocation);
            setFailureAdvice(null);
            return;
          }
          if (circleId && eventRepeat !== "NONE") {
            const count = Number(repeatCount);
            if (repeatEnds === "count" && !(Number.isInteger(count) && count >= EVENT_SERIES_MIN_OCCURRENCES && count <= EVENT_SERIES_MAX_OCCURRENCES)) {
              setStatus("error");
              setErrorText(
                count > EVENT_SERIES_MAX_OCCURRENCES
                  ? t.composer.errors.repeat_too_long
                  : t.composer.errors.repeat_too_short,
              );
              setFailureAdvice(null);
              return;
            }
            if (repeatEnds === "until" && !repeatUntil) {
              setStatus("error");
              setErrorText(t.composer.errors.repeat_invalid);
              setFailureAdvice(null);
              return;
            }
            fd.set("eventRepeat", eventRepeat);
            if (repeatEnds === "count") fd.set("eventRepeatCount", String(count));
            // The last day, to its end in the author's own time: an occurrence starting that day still happens.
            else fd.set("eventRepeatUntil", new Date(`${repeatUntil}T23:59:59`).toISOString());
          }
        }
        if (circleId) fd.set("circleId", circleId);
        if (channelId) fd.set("channelId", channelId);
        // The datetime-local input's raw value has no timezone info, so
        // re-send it as an absolute instant: new Date(eventAt) here
        // correctly parses it as the browser's own local time, but the
        // server would parse the same raw string as UTC (its own
        // timezone) if we sent it unconverted — silently shifting the
        // event time by the server/client UTC offset.
        if (isEvent && eventAt) fd.set("eventAt", new Date(eventAt).toISOString());

        // This render's draft, kept for the attempt: the optimistic path below clears the composer straight away, and a
        // failure puts exactly this back (failed-post-draft.ts).
        const visibility = fd.get("visibility");
        const draft = {
          content,
          visibility: typeof visibility === "string" ? visibility : null,
          images,
          urlImages,
          video,
          videoDurationSeconds,
          nativeVideoUpload,
          embedUrl,
          pendingGif,
          backgroundStyle,
          musicTrack,
        };
        const files = [...images, ...(video ? [video] : [])];
        // One idempotency key per draft: a new one for every new attempt, except a retry of the same draft after an
        // attempt whose outcome is unknown (createPost may have stored it), which reuses it so createPost answers
        // success instead of posting twice (post-submit-attempt.ts).
        const ticket = attempts().begin({
          fingerprint: draftFingerprint({
            content,
            fields: {
              visibility: draft.visibility,
              circleId,
              channelId,
              eventAt: isEvent ? String(fd.get("eventAt") ?? "") : null,
              eventLocation: isEvent ? eventLocation.trim() : null,
              eventRepeat: String(fd.get("eventRepeat") ?? ""),
              eventRepeatCount: String(fd.get("eventRepeatCount") ?? ""),
              eventRepeatUntil: String(fd.get("eventRepeatUntil") ?? ""),
              nativeVideo: nativeVideoUpload?.videoUrl,
              backgroundStyle,
              musicTrack,
            },
            files,
            urls: [...urlImages, embedUrl, pendingGif],
          }),
          leaseMs: attemptLeaseMs(files.reduce((sum, f) => sum + f.size, 0)),
          newKey: newRequestKey,
        });
        if (!ticket) return;
        const { attempt, reusedKey } = ticket;
        const requestKey = ticket.key;
        fd.set("clientRequestId", requestKey);

        // Optimistic path: a plain Home post (not a Circle post — Circle
        // pages don't render PostFeedSection/ProfilePostsList, nothing
        // there to show a placeholder in — and not an event, which reads
        // oddly as a "Posting…" media-style card) shows up in the feed the
        // instant Post is tapped instead of the composer sitting on
        // "Uploading…"/"Posting…" until the whole round trip finishes. See
        // optimistic-posts-store.ts / handleCreateAnswer's own doc comment.
        const optimisticId = !circleId && !isEvent ? newRequestKey() : null;
        // Where this composer is, for the failed card's Retry on Home (the author's profile).
        const retryHref = `${window.location.pathname}?compose=1`;

        if (optimisticId) {
          const preview = buildOptimisticPreview();
          addOptimisticPost({
            localId: optimisticId,
            content,
            previewUrl: preview.url,
            previewKind: preview.kind,
            authorName: authorName ?? shell.common.you,
            authorAvatarUrl: authorAvatarUrl ?? null,
            createdAt: new Date(),
            status: "sending",
            backgroundStyle,
            musicTrack,
          });
          // Same reset the success path below used to wait for the whole
          // upload + createPost round trip before doing — the feed's own
          // placeholder is now what shows this post is on its way, so
          // there's nothing left for the composer itself to keep showing.
          // uploadAll() below is unaffected: it's called from a closure
          // created earlier this same tick, over this render's images/
          // video/etc. bindings — these setState calls affect the *next*
          // render, not the values that closure already captured.
          setImages([]);
          setUrlImages([]);
          setVideo(null);
          setVideoDurationSeconds(null);
          setNativeVideoUpload(null);
          setEmbedUrl(null);
          setPendingGif(null);
          setSuggestionText("");
          resetSuggestionState();
          setBackground(null);
          setShowBackgrounds(false);
          setMusic(null);
          setShowMusic(false);
          formRef.current?.reset();
          setAudienceChanged(false);
          setStatus("idle");
        } else {
          setStatus("uploading");
        }
        setErrorText(null);
        setFailureAdvice(null);

        startTransition(async () => {
          const result = await attempts().execute(ticket, ({ signal, setPhase }) => uploadAndSubmit(signal, setPhase));
          if (result.status === "failed") onAttemptFailed(result.failure, result.diagnostics);
        });

        async function uploadAndSubmit(
          signal: AbortSignal,
          setPhase: (phase: string | (() => string)) => void,
        ): Promise<AttemptBodyResult<"posted" | "device">> {
          // Diagnostics only: a lease timeout reports where the uploads were (upload-put, frame-capture, ...).
          setPhase(() => {
            const p = pendingUploadPhase(files);
            return p === "uploads-settled" || p === "no-files" ? "collect-uploads" : p;
          });
          // Offline there is nothing to wait for: the post is saved on the device and sent by itself when the network is back.
          if (isDeviceOffline()) return saveForLater();
          const media = await uploadAll();
          if ("error" in media) {
            if (isQueueableCode(media.error)) return saveForLater();
            return { ok: false, failure: { step: media.step, code: media.error, outcome: "no_post" } };
          }
          // The attempt's lease ran out while uploading: it has already been reported as a timeout, so never send a
          // createPost the person was told didn't happen.
          if (signal.aborted) return { ok: false, failure: { step: "timeout", code: "timeout", outcome: "no_post" } };
          setPhase("before-create");
          fd.set("mediaType", media.mediaType);
          fd.set("mediaUrls", JSON.stringify(media.mediaUrls));
          if (media.videoUrl) fd.set("videoUrl", media.videoUrl);
          if (media.videoThumbnailUrl) fd.set("videoThumbnailUrl", media.videoThumbnailUrl);
          if (media.videoDurationSeconds) fd.set("videoDurationSeconds", String(media.videoDurationSeconds));
          if (media.embedUrl) fd.set("embedUrl", media.embedUrl);

          // Once a try is sent, createPost may store a post using these uploads: submitCreatePost pins their keys right
          // before sending, so this page never deletes them unless the answer proves nothing was stored (upload-pins.ts).
          const answer = await submitCreatePost(fd, {
            signal,
            uploadKeys: media.keys ?? [],
            onTry: (n) => setPhase(`create-${n >= 3 ? "3+" : n}`),
          });
          setPhase("settling");
          const handled = handleCreateAnswer(answer, fd, optimisticId ?? undefined);
          // A try that failed for the connection or our servers is not an error to show: the same post, with the same
          // clientRequestId and the uploads that already finished, goes to the outbox and is sent by itself.
          if (!handled.ok && isQueueableCode(handled.failure.code)) {
            return saveForLater({
              imageUrls: media.mediaUrls.slice(0, images.length),
              videoUrl: media.videoUrl,
              thumbUrl: media.videoThumbnailUrl,
            });
          }
          return handled;
        }

        /**
         * Saves this post to the device's outbox (src/lib/post-outbox.ts). `uploaded` is whatever already reached
         * storage, so it is not uploaded again. The composer is emptied the same way a posted post empties it.
         */
        async function saveForLater(
          uploaded?: { imageUrls?: string[]; videoUrl?: string; thumbUrl?: string },
        ): Promise<AttemptBodyResult<"posted" | "device">> {
          const mediaType = pendingGif
            ? "GIF"
            : imageCount > 0
              ? "IMAGE"
              : nativeVideoUpload || video
                ? "VIDEO"
                : embedUrl
                  ? parseVideoEmbedUrl(embedUrl)
                    ? "EMBED"
                    : "LINK"
                  : "NONE";
          const saved = await sendLater(
            postEnqueueInput({
              entries: fd.entries(),
              mediaType,
              images,
              urlImages,
              video,
              videoDurationSeconds,
              nativeVideo: nativeVideoUpload,
              gifUrl: pendingGif,
              embedUrl,
              uploaded,
              label: content,
              destination: circleId ? "circle" : "feed",
              clientRequestId: requestKey,
            }),
          );
          if (!saved.ok) {
            const code = saved.code === "limit" ? "outbox_limit" : saved.code === "signed_out" ? "outbox_signed_out" : "file_unreadable";
            return { ok: false, failure: { step: "create", code, outcome: "no_post" } };
          }
          resetAfterPost(optimisticId ?? undefined, outboxText.outbox.saved);
          return { ok: true, value: "posted" };
        }

        function onAttemptFailed(failure: AttemptFailure, diagnostics?: LeaseTimeoutDiagnostics) {
          // Hand the uploads back so a retry reuses what is already stored. A key any createPost request carried (this
          // attempt or an earlier one) stays pinned for good unless that request was refused on its first try, so
          // removing, replacing, dismissing or closing the draft never deletes a post's media; uploads no createPost
          // was ever sent with (e.g. the lease ran out while uploading) stay discardable like any abandoned pick.
          releaseUploads(files);
          const advice = retryAdvice(failure);
          const message = failureMessage(failure, attempt);
          reportMediaUploadFailure({
            surface: "post",
            step: failure.step,
            code: failure.code,
            file: files[0] ?? null,
            duration: videoDurationSeconds,
            attempt,
            reusedKey,
            leaseTimeout: diagnostics ?? null,
          });
          // A file that can't be read any more can't be retried: it has to be picked again.
          const keepFiles = advice !== "repick";
          if (optimisticId) {
            const replaced = stashFailedPostDraft({
              ...draft,
              images: keepFiles ? draft.images : [],
              video: keepFiles ? draft.video : null,
              videoDurationSeconds: keepFiles ? draft.videoDurationSeconds : null,
              localId: optimisticId,
              message,
              advice,
            });
            if (replaced) markOptimisticPostError(replaced, t.post.postFailed);
            // Shown until a composer takes the draft back (right away if this one is on screen and empty).
            markOptimisticPostError(optimisticId, message, retryHref);
          } else {
            setStatus("error");
            setErrorText(message);
            setFailureAdvice(advice);
            if (!keepFiles) {
              setImages([]);
              setVideo(null);
              setVideoDurationSeconds(null);
            }
          }
        }
      }}
    >
      {/* With a background picked this is the live preview of the styled post: the same box, colors and font size
          the feed shows (styled-post-text.tsx), typed into directly. */}
      <div className="relative">
      <div
        className={cn(
          activeBackgroundStyle &&
            "animate-styled-post-in flex max-h-[28rem] w-full overflow-y-auto rounded-xl focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent focus-within:outline-solid",
          activeBackgroundStyle && STYLED_POST_BOX,
        )}
        style={activeBackgroundStyle ?? undefined}
      >
        <textarea data-guest-block dir="auto"
          ref={contentRef}
          name="content"
          data-reload-draft={draftKeptOnReload ? reloadDraftKey : undefined}
          // An automatic background never truncates: it keeps the plain limit and is dropped past the styled maximum.
          maxLength={textBackground && !autoBackgroundActive ? STYLED_POST_MAX_CHARS : 50000}
          rows={textBackground ? 1 : 3}
          placeholder={placeholder}
          aria-label={placeholder || t.composer.label}
          aria-describedby={textBackground ? counterId : undefined}
          onChange={(e) => {
            setSuggestionText(e.target.value);
            if (e.target.value.length < STYLED_POST_MAX_CHARS) setLimitHit(false);
          }}
          onBeforeInput={handleBeforeInput}
          onFocus={handleContentFocus}
          onBlur={handleContentBlur}
          onPaste={handlePaste}
          className={
            activeBackgroundStyle
              ? cn(
                  "m-auto block w-full resize-none overflow-hidden bg-transparent px-5 py-7 font-semibold outline-none [overflow-wrap:anywhere] placeholder:text-current placeholder:opacity-70",
                  styledSize.align === "start" ? "text-start" : "text-center",
                )
              : "w-full rounded-lg border border-line bg-background px-3 py-2 text-sm outline-none focus:border-accent"
          }
          style={
            activeBackgroundStyle
              ? {
                  color: activeBackgroundStyle.color,
                  fontSize: `${styledSize.fontSizeRem}rem`,
                  lineHeight: styledSize.lineHeight,
                }
              : undefined
          }
        />
      </div>
      {/* The suggestion / applied pill floats over the bottom edge INSIDE the text box (never in the flow), so
          showing or hiding it moves nothing: the box, the toolbar and Post keep their place. It exists ONLY while the
          text box is not focused, so it can never cover the caret or the text being typed. Only its buttons take
          pointer events; the side follows the writing direction. */}
      {suggestOn && textOnly && !focused && (
        <div className="pointer-events-none absolute inset-x-1.5 bottom-1 flex justify-end">
          {autoKey !== null && autoBackgroundActive && textBackground && (
            <BackgroundSuggestionChip
              mode="applied"
              compact
              swatch={postBackgroundStyle(autoKey) ?? undefined}
              label={format(t.composer.background.autoApplied, { name: t.composer.background.names[autoKey] })}
              primaryText={t.composer.background.remove}
              primaryLabel={format(t.composer.background.removeLabel, { name: t.composer.background.names[autoKey] })}
              onPrimary={() => {
                setBackground(null);
                setAutoKey(null);
                setBgDismissed(true);
              }}
            />
          )}
          {suggestedKey !== null && background === null && (
            <BackgroundSuggestionChip
              mode="suggest"
              compact
              swatch={postBackgroundStyle(suggestedKey) ?? undefined}
              label={format(t.composer.background.suggested, { name: t.composer.background.names[suggestedKey] })}
              primaryText={t.composer.background.apply}
              primaryLabel={format(t.composer.background.applyLabel, { name: t.composer.background.names[suggestedKey] })}
              onPrimary={() => {
                setBackground(suggestedKey);
                setBgDismissed(true);
                setAutoKey(null);
              }}
              dismissLabel={t.composer.background.dismissLabel}
              onDismiss={() => setBgDismissed(true)}
            />
          )}
        </div>
      )}
      </div>
      {textBackground && (
        <p
          id={counterId}
          className={cn(
            "mt-1 text-end text-xs",
            limitHit && styledLength >= STYLED_POST_MAX_CHARS ? "text-danger" : "text-foreground-soft",
          )}
        >
          <span aria-hidden>
            {styledLength}/{STYLED_POST_MAX_CHARS}
          </span>
          <span className="sr-only">
            {format(t.composer.background.count, { count: styledLength, max: STYLED_POST_MAX_CHARS })}
          </span>
        </p>
      )}
      {textBackground && limitHit && styledLength >= STYLED_POST_MAX_CHARS && (
        // The box stops at the limit (a longer paste is cut): say so instead of cutting silently.
        <p role="alert" className="mt-1 text-end text-xs text-danger">
          {format(t.composer.errors.background_too_long, { max: STYLED_POST_MAX_CHARS })}
        </p>
      )}
      <EmojiTypeSuggestions text={suggestionText} onSelect={insertEmoji} />
      {canStyle && showBackgrounds && (
        <PostBackgroundPicker
          forVideo={canFrame}
          value={background}
          onChange={(next) => {
            setBackground(next);
            // Their own choice (including "No background") ends any suggestion for this draft.
            setBgDismissed(true);
            setAutoKey(null);
            if (next === null && !canFrame) contentRef.current?.focus();
          }}
        />
      )}
      {canMusic && showMusic && (
        <PostMusicPicker value={music} onChange={setMusic} replacesVideoSound={hasVideo} />
      )}
      {activeMusic && !showMusic && (
        <div className="mt-2 flex items-center gap-2 text-xs text-foreground-soft">
          <Music2 size={14} aria-hidden className="shrink-0" />
          <span dir="auto" className="truncate">
            {format(t.post.musicLabel, { name: t.composer.music.names[activeMusic] })}
          </span>
          {hasVideo && <span className="hidden sm:inline">· {t.composer.music.replacesVideoSound}</span>}
          <button
            type="button"
            onClick={() => setMusic(null)}
            aria-label={t.composer.music.none}
            title={t.composer.music.none}
            className="-m-2 p-2 text-foreground-soft hover:text-danger"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {(images.length > 0 || urlImages.length > 0) && (
        <div className="mt-2 flex flex-wrap gap-2">
          {images.map((_, i) => (
            <div key={`local-${i}`} className="relative h-16 w-16 overflow-hidden rounded-lg border border-line">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={imagePreviewUrls[i]}
                alt=""
                className="h-full w-full object-cover"
              />
              <button
                type="button"
                onClick={() => setImages((prev) => prev.filter((_, idx) => idx !== i))}
                aria-label={t.composer.removeImage}
                className="absolute end-0 top-0 rounded-full bg-black/60 p-1.5 text-white"
              >
                <X size={12} />
              </button>
            </div>
          ))}
          {urlImages.map((url, i) => (
            <div key={`url-${url}`} className="relative h-16 w-16 overflow-hidden rounded-lg border border-line">
              {/* Already a public URL of our own bucket (fetched server-side) — no object URL needed. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt="" className="h-full w-full object-cover" />
              <button
                type="button"
                onClick={() => setUrlImages((prev) => prev.filter((_, idx) => idx !== i))}
                aria-label={t.composer.removeImage}
                className="absolute end-0 top-0 rounded-full bg-black/60 p-1.5 text-white"
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      {showImageUrlInput && (
        <div className="mt-2 flex items-center gap-2">
          <input dir="ltr"
            aria-label={t.composer.imageUrlLabel}
            type="url"
            value={imageUrlValue}
            onChange={(e) => setImageUrlValue(e.target.value)}
            placeholder="https://example.com/image.jpg"
            className="flex-1 rounded-lg border border-line bg-background px-3 py-1.5 text-sm outline-none focus:border-accent"
          />
          <button
            type="button"
            disabled={imageUrlPending || !imageUrlValue.trim()}
            onClick={addImageUrl}
            className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-accent-ink disabled:opacity-50"
          >
            {imageUrlPending ? t.composer.adding : t.composer.add}
          </button>
          <button
            type="button"
            onClick={() => {
              setShowImageUrlInput(false);
              setImageUrlError(null);
            }}
            aria-label={shell.common.cancel}
            className="p-2 -m-2 text-foreground-soft"
          >
            <X size={16} />
          </button>
        </div>
      )}
      {imageUrlError && <p role="alert" className="mt-1 text-xs text-danger">{imageUrlError}</p>}

      {video && (
        <div className="mt-2 rounded-lg border border-line px-3 py-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="flex-1 truncate">{video.name}</span>
            <button
              type="button"
              onClick={() => {
                setVideo(null);
                setVideoDurationSeconds(null);
              }}
              aria-label={t.composer.removeVideo}
              className="p-2 -m-2 text-danger"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {nativeVideoUploading && (
        <div className="mt-2 rounded-lg border border-line px-3 py-2 text-xs text-foreground-soft">
          {t.composer.uploadingVideo}
        </div>
      )}

      {nativeVideoUpload && (
        <div className="mt-2 rounded-lg border border-line px-3 py-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="flex-1 truncate">{nativeVideoUpload.name}</span>
            <button
              type="button"
              onClick={() => setNativeVideoUpload(null)}
              aria-label={t.composer.removeVideo}
              className="p-2 -m-2 text-danger"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {hasVideo && (activeBackground || activeMusic || (canStyle && showBackgrounds)) && (
        <ComposerVideoPreview
          file={video}
          url={nativeVideoUpload?.videoUrl ?? null}
          posterUrl={nativeVideoUpload?.videoThumbnailUrl ?? null}
          backgroundKey={activeBackground}
          music={activeMusic}
        />
      )}

      {embedUrl && (
        <div className="mt-2 flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-xs">
          <span className="flex-1 truncate">
            {parsedEmbed ? format(t.composer.videoLinked, { provider: EMBED_PROVIDER_LABELS[parsedEmbed.provider] }) : embedUrl}
          </span>
          <button
            type="button"
            onClick={() => setEmbedUrl(null)}
            aria-label={t.composer.removeLinkedVideo}
            className="p-2 -m-2 text-danger"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {pendingGif && (
        <div className="mt-2 flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-xs">
          {/* eslint-disable-next-line @next/next/no-img-element -- Giphy-hosted preview, not a local/optimizable asset */}
          <img src={pendingGif} alt="" className="h-8 w-8 shrink-0 rounded object-cover" />
          <span className="flex-1 truncate">{t.composer.gifAttached}</span>
          <button
            type="button"
            onClick={() => setPendingGif(null)}
            aria-label={t.composer.removeGif}
            className="p-2 -m-2 text-danger"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {showEmbedInput && (
        <div className="mt-2 flex items-center gap-2">
          <input
            aria-label={t.composer.linkLabel}
            type="url"
            value={embedUrlValue}
            onChange={(e) => setEmbedUrlValue(e.target.value)}
            placeholder={t.composer.linkPlaceholder}
            className="flex-1 rounded-lg border border-line bg-background px-3 py-1.5 text-sm outline-none focus:border-accent"
          />
          <button
            type="button"
            disabled={!embedUrlValue.trim()}
            onClick={() => addEmbed()}
            className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-accent-ink disabled:opacity-50"
          >
            {t.composer.add}
          </button>
          <button
            type="button"
            onClick={() => {
              setShowEmbedInput(false);
              setEmbedError(null);
            }}
            aria-label={shell.common.cancel}
            className="text-foreground-soft"
          >
            <X size={16} />
          </button>
        </div>
      )}
      {embedError && <p role="alert" className="mt-1 text-xs text-danger">{embedError}</p>}

      {isEvent && (
        <div className="mt-2 space-y-2 rounded-lg border border-line p-3">
          <div>
            <label className="block text-xs font-medium text-foreground-soft">{t.composer.when}</label>
            <input
              aria-label={t.composer.when}
              type="datetime-local"
              name="eventAt"
              value={eventAt}
              onChange={(e) => setEventAt(e.target.value)}
              min={nowForDateTimeLocal()}
              className="mt-1 w-full rounded-lg border border-line bg-background px-3 py-1.5 text-sm outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-foreground-soft">{t.composer.where}</label>
            <input
              aria-label={t.composer.where}
              type="text"
              name="eventLocation"
              value={eventLocation}
              onChange={(e) => setEventLocation(e.target.value)}
              maxLength={200}
              placeholder={t.composer.wherePlaceholder}
              className="mt-1 w-full rounded-lg border border-line bg-background px-3 py-1.5 text-sm outline-none focus:border-accent"
            />
          </div>
          {circleId && (
            <div className="space-y-2">
              <div>
                <label htmlFor={`${repeatFieldId}-repeat`} className="block text-xs font-medium text-foreground-soft">
                  {t.composer.repeat}
                </label>
                <select
                  id={`${repeatFieldId}-repeat`}
                  value={eventRepeat}
                  onChange={(e) => setEventRepeat(e.target.value as "NONE" | EventRepeatFrequency)}
                  className="mt-1 w-full max-w-full rounded-lg border border-line bg-background px-3 py-1.5 text-sm outline-none focus:border-accent"
                >
                  <option value="NONE">{t.composer.repeatNone}</option>
                  <option value="WEEKLY">{t.composer.repeatWeekly}</option>
                  <option value="BIWEEKLY">{t.composer.repeatBiweekly}</option>
                  <option value="MONTHLY">{t.composer.repeatMonthly}</option>
                </select>
              </div>
              {eventRepeat !== "NONE" && (
                <>
                  <fieldset>
                    <legend className="block text-xs font-medium text-foreground-soft">{t.composer.repeatEnds}</legend>
                    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                      <label className="flex items-center gap-1.5">
                        <input
                          type="radio"
                          name={`${repeatFieldId}-ends`}
                          checked={repeatEnds === "count"}
                          onChange={() => setRepeatEnds("count")}
                        />
                        {t.composer.repeatEndsAfter}
                      </label>
                      <label className="flex items-center gap-1.5">
                        <input
                          type="radio"
                          name={`${repeatFieldId}-ends`}
                          checked={repeatEnds === "until"}
                          onChange={() => setRepeatEnds("until")}
                        />
                        {t.composer.repeatEndsOn}
                      </label>
                    </div>
                  </fieldset>
                  {repeatEnds === "count" ? (
                    <div>
                      <label htmlFor={`${repeatFieldId}-count`} className="block text-xs font-medium text-foreground-soft">
                        {t.composer.repeatCount}
                      </label>
                      <input
                        id={`${repeatFieldId}-count`}
                        type="number"
                        inputMode="numeric"
                        min={EVENT_SERIES_MIN_OCCURRENCES}
                        max={EVENT_SERIES_MAX_OCCURRENCES}
                        value={repeatCount}
                        onChange={(e) => setRepeatCount(e.target.value)}
                        className="mt-1 w-24 rounded-lg border border-line bg-background px-3 py-1.5 text-sm outline-none focus:border-accent"
                      />
                    </div>
                  ) : (
                    <div>
                      <label htmlFor={`${repeatFieldId}-until`} className="block text-xs font-medium text-foreground-soft">
                        {t.composer.repeatUntil}
                      </label>
                      <input
                        id={`${repeatFieldId}-until`}
                        type="date"
                        value={repeatUntil}
                        onChange={(e) => setRepeatUntil(e.target.value)}
                        min={eventAt ? eventAt.slice(0, 10) : undefined}
                        className="mt-1 w-full max-w-full rounded-lg border border-line bg-background px-3 py-1.5 text-sm outline-none focus:border-accent"
                      />
                    </div>
                  )}
                  <p className="text-[0.6875rem] text-foreground-soft">{t.composer.repeatNote}</p>
                </>
              )}
            </div>
          )}
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        {/* Both groups can wrap within themselves too (not just onto
            separate lines from each other) — at a large iOS text size
            either one alone can be wider than the composer. */}
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          <input
            ref={imageInputRef}
            type="file"
            accept={IMAGE_TYPES.join(",")}
            multiple
            className="hidden"
            onChange={(e) => {
              markNativePickerInactive();
              // Copied before the input is cleared (clearing empties the live FileList), and cleared so picking the
              // same photo again, e.g. after a failed post, still fires `change` (iOS fires none for an unchanged value).
              const picked = Array.from(e.target.files ?? []);
              e.target.value = "";
              pickImages(picked);
            }}
          />
          {/* accept must include the literal "image/*" — Capacitor's own
              WebView file-chooser handler only routes a capture-enabled
              input to the native camera intent when
              acceptTypes.contains("image/*") is true; a list of only
              specific MIME types fails that check and silently falls back
              to the plain file/gallery picker instead of opening the
              camera — confirmed live. */}
          <input
            ref={cameraInputRef}
            type="file"
            accept={`${IMAGE_TYPES.join(",")},image/*`}
            capture="environment"
            className="hidden"
            onChange={(e) => {
              markNativePickerInactive();
              const picked = Array.from(e.target.files ?? []);
              e.target.value = "";
              pickImages(picked);
            }}
          />
          {/* accept must include the literal "video/*" — confirmed live via
              adb logcat on a real Samsung device: the WebView's file-chooser
              handler collapses this multi-type accept list down to a single
              MIME type on the GET_CONTENT intent it sends to Android's
              picker (typ=video/mp4 only, video/webm silently dropped), so
              any device-recorded video whose reported type doesn't match
              that one exact string never shows as pickable — no error, the
              composer just never receives a file. Same fix shape as the
              already-working "image/*" fallback on the camera-capture input
              above. */}
          <input
            ref={videoInputRef}
            type="file"
            accept={`${VIDEO_TYPES.join(",")},video/*`}
            className="hidden"
            onChange={(e) => {
              markNativePickerInactive();
              const picked = e.target.files?.[0];
              e.target.value = "";
              pickVideo(picked);
            }}
          />
          <MediaPickerButton
            icon={<ImagePlus size={16} />}
            title={t.composer.addPhoto}
            disabled={hasOtherMedia || imageCount >= MAX_IMAGES}
            options={[
              {
                label: t.composer.uploadFromDevice,
                icon: <Upload size={14} />,
                onSelect: () => {
                  // Decided synchronously: anything but Capacitor Android
                  // with the GalleryPicker plugin (iOS above all) opens the
                  // <input> in this same tick — an `await` before `.click()`
                  // loses the user activation and WebKit drops the click.
                  if (!shouldUseAndroidNativePicker()) {
                    openFilePicker(imageInputRef.current);
                    return;
                  }
                  if (!canOpenPicker()) return;
                  // Nicer native multi-select on Android (see
                  // native-gallery-picker.ts); null means it didn't run
                  // (failed), so fall back to the plain <input>. An empty
                  // (non-null) array means the user backed out — a no-op.
                  void (async () => {
                    const native = await pickImagesNative(MAX_IMAGES - imageCount);
                    if (native) {
                      if (native.length > 0) await pickImages(native);
                      return;
                    }
                    openFilePicker(imageInputRef.current);
                  })();
                },
              },
              {
                label: t.composer.takePhoto,
                icon: <Camera size={14} />,
                onSelect: () => {
                  openFilePicker(cameraInputRef.current);
                },
              },
              {
                label: t.composer.addFromUrl,
                icon: <ImageDown size={14} />,
                onSelect: () => setShowImageUrlInput(true),
              },
            ]}
          />
          <MediaPickerButton
            icon={<Video size={16} />}
            title={t.composer.addVideo}
            disabled={
              imageCount > 0 ||
              Boolean(video) ||
              Boolean(nativeVideoUpload) ||
              nativeVideoUploading ||
              Boolean(embedUrl) ||
              Boolean(pendingGif)
            }
            options={[
              {
                label: t.composer.uploadFromDevice,
                icon: <Upload size={14} />,
                onSelect: () => {
                  // Same synchronous split as the photo picker above.
                  if (!shouldUseAndroidNativePicker()) {
                    openFilePicker(videoInputRef.current);
                    return;
                  }
                  if (!canOpenPicker()) return;
                  void (async () => {
                    const native = await pickVideoNative();
                    if (native) {
                      await handleNativeVideoAttach(native);
                      return;
                    }
                    openFilePicker(videoInputRef.current);
                  })();
                },
              },
              {
                label: t.composer.recordLive,
                icon: <Circle size={14} className="text-danger" fill="currentColor" />,
                onSelect: () => setShowRecorder(true),
              },
            ]}
          />
          <button
            type="button"
            onClick={() => setShowEmbedInput((v) => !v)}
            disabled={
              imageCount > 0 || Boolean(video) || Boolean(nativeVideoUpload) || nativeVideoUploading || Boolean(pendingGif)
            }
            className={cn(
              "rounded-lg p-2.5 -m-1 hover:bg-line disabled:opacity-40",
              showEmbedInput ? "text-accent" : "text-foreground-soft",
            )}
            title={t.composer.addLink}
            aria-label={t.composer.addLink}
            aria-expanded={showEmbedInput}
          >
            <LinkIcon size={16} />
          </button>
          <button
            type="button"
            onClick={() => setShowBackgrounds((v) => !v)}
            disabled={!canStyle}
            className={cn(
              "rounded-lg p-2.5 -m-1 hover:bg-line disabled:opacity-40",
              showBackgrounds || activeBackground ? "text-accent" : "text-foreground-soft",
            )}
            title={canFrame ? t.composer.background.frameLabel : t.composer.background.label}
            aria-label={canFrame ? t.composer.background.frameLabel : t.composer.background.label}
            aria-expanded={canStyle && showBackgrounds}
          >
            <Palette size={16} />
          </button>
          <button
            type="button"
            onClick={() => setShowMusic((v) => !v)}
            disabled={!canMusic}
            className={cn(
              "rounded-lg p-2.5 -m-1 hover:bg-line disabled:opacity-40",
              showMusic || activeMusic ? "text-accent" : "text-foreground-soft",
            )}
            title={t.composer.music.label}
            aria-label={t.composer.music.label}
            aria-expanded={canMusic && showMusic}
          >
            <Music2 size={16} />
          </button>
          <button
            type="button"
            onClick={() => setIsEvent((v) => !v)}
            className={cn(
              "rounded-lg p-2.5 -m-1 hover:bg-line",
              isEvent ? "text-accent" : "text-foreground-soft",
            )}
            title={isEvent ? t.composer.removeEvent : t.composer.addEvent}
            aria-label={isEvent ? t.composer.removeEvent : t.composer.addEvent}
            aria-expanded={isEvent}
          >
            <Calendar size={16} />
          </button>
          <EmojiPickerButton onSelect={insertEmoji} />
          <GifPickerButton onSelect={(gifUrl) => setPendingGif(gifUrl)} disabled={hasOtherMedia || imageCount > 0} />
          <button
            type="button"
            onClick={() => setShowDictation(true)}
            disabled={showDictation}
            className="rounded-lg p-2.5 -m-1 text-foreground-soft hover:bg-line disabled:opacity-40"
            title={dictation.button}
            aria-label={dictation.button}
          >
            <Mic size={16} />
          </button>
        </div>
        <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">
          {/* Meaningless inside a Circle — membership there is already the
              access boundary, and createPost always stores those PUBLIC
              server-side regardless of what this would send. */}
          {!circleId && (
            <>
              <label htmlFor="post-visibility" className="sr-only">
                {t.composer.audience}
              </label>
              <select
                id="post-visibility"
                name="visibility"
                defaultValue={defaultVisibility}
                onChange={(e) => setAudienceChanged(e.target.value !== defaultVisibility)}
                title={t.composer.audience}
                aria-label={t.composer.audience}
                className="rounded-lg border border-line bg-background px-2 py-1.5 text-xs text-foreground-soft outline-none focus:border-accent"
              >
                <option value="PUBLIC">{t.composer.everyone}</option>
                <option value="CONNECTIONS_ONLY">{t.composer.friendsOnly}</option>
                <option value="PRIVATE">{t.composer.private}</option>
              </select>
            </>
          )}
          <button
            type="submit"
            disabled={isPending || nativeVideoUploading || status === "uploading"}
            className="rounded-lg bg-accent px-4 py-1.5 text-sm font-medium text-accent-ink disabled:opacity-50"
          >
            {/* status also goes "uploading" during confirmDeviceCode's
                resubmission above, which isn't wrapped in startTransition
                (isPending would never flip true for it) — checking status
                alone covers both that flow and the normal Post-button
                submit. */}
            {status === "uploading" ? t.composer.posting : t.composer.post}
          </button>
        </div>
      </div>
      {showDictation && (
        <DictationRecorder
          onTranscribed={appendDictatedText}
          onError={(code) => {
            setStatus("error");
            setErrorText(dictationErrorMessage(dictation.errors, code));
          }}
          onDone={() => setShowDictation(false)}
        />
      )}

      {status === "error" && errorText && (
        <p role="alert" className="mt-1 text-xs text-danger">
          {errorText}
          {errorText === t.composer.errors.stale_deployment && (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="ml-1.5 font-medium underline"
            >
              {t.composer.refresh}
            </button>
          )}
          {(failureAdvice === "retry" || failureAdvice === "wait") && (
            <button
              type="button"
              // The same draft through the same submit path: the attempt lock and key policy apply, and uploads that
              // already finished are reused, so only the step that failed runs again.
              onClick={() => formRef.current?.requestSubmit()}
              disabled={isPending}
              className="ms-1.5 font-medium underline disabled:opacity-50"
            >
              {isPending ? postUpload.retrying : postUpload.retry}
            </button>
          )}
        </p>
      )}

      <VideoRecorderModal
        open={showRecorder}
        maxSeconds={MAX_RECORD_VIDEO_SECONDS}
        onClose={() => setShowRecorder(false)}
        onRecorded={(file) => {
          setShowRecorder(false);
          pickVideo(file);
        }}
      />
      {deviceChallenge && (
        <div className="mt-3 rounded-lg border border-line bg-surface p-4 text-sm">
          <p className="font-semibold">{t.composer.deviceTitle}</p>
          <p className="mt-1 text-foreground-soft">
            {t.composer.deviceBody}
          </p>
          {deviceChallengeError && <p role="alert" className="mt-2 text-danger">{deviceChallengeError}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input
              aria-label={t.composer.codeLabel}
              value={deviceCode}
              onChange={(e) => setDeviceCode(e.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="000000"
              className="w-32 rounded-lg border border-line bg-background px-3 py-2 text-center text-sm tracking-[0.3em] outline-none focus:border-accent"
            />
            <button
              type="button"
              disabled={deviceChallengePending || deviceCode.trim().length === 0}
              onClick={confirmDeviceCode}
              className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-ink disabled:opacity-60"
            >
              {deviceChallengePending ? t.composer.confirming : t.composer.confirm}
            </button>
            <button
              type="button"
              onClick={() => {
                setDeviceChallenge(null);
                setDeviceCode("");
                setDeviceChallengeError(null);
                setStatus("idle");
              }}
              className="rounded-lg border border-line px-4 py-2 text-sm font-medium hover:border-accent hover:text-accent"
            >
              {shell.common.cancel}
            </button>
          </div>
        </div>
      )}
    </form>
  );
}
