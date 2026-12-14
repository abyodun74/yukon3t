"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { X, Video, Music, Upload } from "lucide-react";
import { probeVideoDuration, uploadFileDirect, uploadVideoWithThumb } from "@/lib/upload-client";
import { useEagerUploads } from "@/lib/use-eager-uploads";
import { submitCreateMuse, type PostingStatus } from "@/lib/posting-client";
import { newClientRequestId } from "@/lib/client-request-id";
import { isQueueableCode } from "@/lib/post-outbox";
import { museEnqueueInput } from "@/lib/post-outbox-enqueue";
import { isDeviceOffline, sendLater } from "@/lib/post-outbox-client";
import { pushUnlessOffline, refreshUnlessOffline } from "@/lib/offline-safe-router";
import { useStoryUploadText } from "@/components/story-upload-text";
import { useNetworkQuality } from "@/lib/network-quality-client";
import { useReloadHold } from "@/lib/stale-build-client";
import { EmojiPickerButton } from "@/components/emoji-picker-button";
import { EmojiTypeSuggestions } from "@/components/emoji-type-suggestions";
import { cn } from "@/lib/utils";
import { markNativePickerInactive, openFilePicker } from "@/lib/native-picker-activity";
import { Sheet } from "@/components/sheet";
import { useMuseText } from "@/components/muse-text";
import { formatDuration } from "@/lib/format-date";
import { byCode, plural } from "@/lib/i18n/locales";

// Duplicated from storage.ts's MAX_MUSE_VIDEO_DURATION_SECONDS rather than
// imported — that file pulls in @aws-sdk/client-s3, which is server-only and
// isn't safe in a client bundle. Same reasoning/pattern as post-composer.tsx's
// own MAX_UPLOAD_VIDEO_SECONDS duplicate.
const MAX_MUSE_SECONDS = 300;

// "original" = the video's own sound plays, untouched. "custom" = an
// entirely separate uploaded audio file replaces it (the video always
// plays muted in that case) — never both at once, matching Muse.audioUrl's
// own schema comment. Chosen once here at post time, not per-viewer.
type SoundMode = "original" | "custom";

/**
 * Migrated onto the shared Sheet component (see that file), responsive
 * bottom-sheet variant — the caller now renders this unconditionally once
 * `open` has ever been true rather than conditionally mounting/unmounting
 * it, so the reset-on-reopen block below is what gives a reopened
 * composer its fresh-form behavior back (previously automatic, since each
 * open used to be a brand new mount). Resetting `video` to null also
 * discards any abandoned eager upload the normal way — useEagerUploads
 * already discards whatever drops out of its file list, the same path a
 * user manually removing a picked video goes through.
 */
export function MuseComposer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const { locale, t: muse } = useMuseText();
  const t = muse.composer;
  const { t: outboxText } = useStoryUploadText();
  const offline = useNetworkQuality() === "offline";
  // Covers both uploadFileDirect's error codes and createMuse's own.
  const errorMessage = (code: string) => byCode(t.errors, code);
  const [video, setVideo] = useState<File | null>(null);
  // The video (and its poster frame) starts uploading as soon as it's picked; removing it deletes the upload again.
  const eagerItems = useMemo(
    () => (video ? [{ file: video, kind: "muse-video" as const, withThumb: true }] : []),
    [video],
  );
  useEagerUploads(eagerItems);
  const [videoDurationSeconds, setVideoDurationSeconds] = useState<number | null>(null);
  const [soundMode, setSoundMode] = useState<SoundMode>("original");
  const [audio, setAudio] = useState<File | null>(null);
  const [caption, setCaption] = useState("");
  const [status, setStatus] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [errorText, setErrorText] = useState<string | null>(null);
  // A quiet line while the post is retried by itself ("trying again...", "waiting a moment..."): not an error.
  const [postingNote, setPostingNote] = useState<string | null>(null);
  // One clientRequestId per draft (the same video, sound and caption), kept across taps of Post Muse: a tap after a lost
  // answer sends the same key, so the server answers with the Muse it already made instead of making a second one.
  const requestKeyRef = useRef<{ fingerprint: string; id: string } | null>(null);
  // Reloads for a stale build wait while posting (work) and while a picked video isn't posted yet (media).
  useReloadHold("work", status === "busy");
  useReloadHold("media", video !== null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);

  // Resets the form at the start of each new open, so a reopen starts
  // fresh — on reopen, not on close, so closing doesn't blank the still-
  // visible form while Sheet's exit animation is fading it out. Adjusted
  // during render (React's documented pattern for this) rather than a
  // useEffect, which this project's lint config flags for a synchronous
  // setState call.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setVideo(null);
      setVideoDurationSeconds(null);
      setSoundMode("original");
      setAudio(null);
      setCaption("");
      setStatus("idle");
      setErrorText(null);
      // A new open is a new Muse: never reuse the key of one posted (or abandoned) before.
      requestKeyRef.current = null;
    }
  }

  async function pickVideo(file: File) {
    requestKeyRef.current = null; // a newly picked clip is a new Muse, even if it is the same file and caption
    setVideo(file);
    setVideoDurationSeconds(null);
    setStatus("idle");
    setErrorText(null);

    // probeVideoDuration (not a plain loadedmetadata read) specifically
    // because some picked video files — anything re-encoded/forwarded
    // through another app, in particular — report Infinity here until the
    // file is actually scanned; see that function's own doc comment. A
    // video genuinely well under MAX_MUSE_SECONDS used to get silently
    // stuck here forever: unlike Post's own duration probe, Muse's server
    // action requires videoDurationSeconds for a VIDEO Muse, so this can't
    // fail open the way Post's does — it has to actually resolve a real
    // number, or tell the person why it didn't, not just leave "Post Muse"
    // disabled with no explanation.
    const duration = await probeVideoDuration(file);
    // A different file may have been picked while this was resolving —
    // don't clobber it with a stale result.
    setVideo((current) => {
      if (current !== file) return current;
      if (duration === null) {
        setStatus("error");
        setErrorText(t.unreadable);
        return null;
      }
      if (duration > MAX_MUSE_SECONDS) {
        setStatus("error");
        setErrorText(plural(locale, t.tooLong, MAX_MUSE_SECONDS / 60));
        return null;
      }
      setVideoDurationSeconds(Math.round(duration));
      return current;
    });
  }

  async function submit() {
    if (!video) return;
    const customAudioFile = soundMode === "custom" ? audio : null;
    setStatus("busy");
    setErrorText(null);

    const fingerprint = JSON.stringify([
      video.name,
      video.size,
      video.lastModified,
      customAudioFile ? [customAudioFile.name, customAudioFile.size, customAudioFile.lastModified] : null,
      caption.trim(),
      videoDurationSeconds,
    ]);
    if (requestKeyRef.current?.fingerprint !== fingerprint) {
      requestKeyRef.current = { fingerprint, id: newClientRequestId() };
    }
    const clientRequestId = requestKeyRef.current.id;

    // Saves this Muse to the device's outbox (src/lib/post-outbox.ts) and closes the composer: it is sent by itself when
    // the network is back, with this same clientRequestId, so a try whose answer was lost can never post it twice.
    async function saveForLater(): Promise<boolean> {
      if (!video) return false;
      const saved = await sendLater(
        museEnqueueInput({ video, audio: customAudioFile, caption, durationSeconds: videoDurationSeconds, clientRequestId }),
      );
      if (!saved.ok) {
        setStatus("error");
        setErrorText(
          saved.code === "limit" ? outboxText.outbox.limit : saved.code === "signed_out" ? outboxText.outbox.signedOut : errorMessage("file_unreadable"),
        );
        return false;
      }
      requestKeyRef.current = null;
      setStatus("done");
      refreshUnlessOffline(router); // offline a refresh would hard-navigate to the offline page (offline-safe-router.ts)
      onClose();
      return true;
    }

    if (isDeviceOffline()) {
      await saveForLater();
      return;
    }

    // All three uploads run concurrently rather than chained — same
    // "don't make the user wait on sequential round-trips" reasoning as
    // post-composer.tsx's own video+thumbnail upload.
    // The video and its poster frame started uploading when the video was picked (useEagerUploads).
    const [[videoResult, thumbnailResult], audioResult] = await Promise.all([
      uploadVideoWithThumb(video, "muse-video"),
      customAudioFile ? uploadFileDirect(customAudioFile, "muse-audio") : Promise.resolve(null),
    ]);
    if (!videoResult.ok) {
      if (isQueueableCode(videoResult.error)) {
        await saveForLater();
        return;
      }
      setStatus("error");
      setErrorText(errorMessage(videoResult.error));
      return;
    }
    if (audioResult && !audioResult.ok) {
      if (isQueueableCode(audioResult.error)) {
        await saveForLater();
        return;
      }
      setStatus("error");
      setErrorText(errorMessage(audioResult.error));
      return;
    }

    const fd = new FormData();
    fd.set("clientRequestId", clientRequestId);
    fd.set("videoUrl", videoResult.publicUrl);
    if (thumbnailResult?.ok) fd.set("videoThumbnailUrl", thumbnailResult.publicUrl);
    fd.set("videoDurationSeconds", String(videoDurationSeconds ?? 0));
    if (caption.trim()) fd.set("caption", caption.trim());
    if (audioResult?.ok) fd.set("audioUrl", audioResult.publicUrl);

    // POST /api/muse (not the createMuse Server Action, which runs in the tab's one-at-a-time action queue with no
    // timeout): network trouble, timeouts and 5xx are retried quietly with the same key, a limiter's "not yet" is waited
    // out, and only what retrying can't fix is shown, with its own cause. What retrying could not fix because of the
    // connection goes to the outbox instead of an error.
    const result = await submitCreateMuse(fd, {
      onStatus: (status: PostingStatus | null) =>
        setPostingNote(status === "retrying" ? t.retrying : status === "waiting" ? t.waiting : null),
    });
    setPostingNote(null);
    if (!result.ok) {
      if (isQueueableCode(result.code)) {
        await saveForLater();
        return;
      }
      setStatus("error");
      setErrorText(errorMessage(result.code));
      return;
    }

    requestKeyRef.current = null; // posted: the next Muse (even the same clip and caption) gets its own key
    setStatus("done");
    if (pushUnlessOffline(router, "/muse")) refreshUnlessOffline(router);
    onClose();
  }

  const busy = status === "busy";

  return (
    <Sheet
      open={open}
      // Can't close by backdrop/drag/X while actively uploading/posting —
      // same guard the old onClick={() => !busy && onClose()} had; passing
      // the already-guarded function through is enough, Sheet calls
      // whatever onClose it's given from every dismiss path alike.
      onClose={() => !busy && onClose()}
      variant="bottom-sheet"
      responsive
      title={t.title}
    >
        <p className="text-xs text-foreground-soft">{plural(locale, t.intro, MAX_MUSE_SECONDS / 60)}</p>

        <input
          ref={fileInputRef}
          type="file"
          accept="video/mp4,video/webm,video/quicktime"
          className="hidden"
          onChange={(e) => {
            markNativePickerInactive();
            const file = e.target.files?.[0];
            if (file) pickVideo(file);
            e.target.value = "";
          }}
        />

        {!video ? (
          <button
            type="button"
            onClick={() => {
              openFilePicker(fileInputRef.current);
            }}
            className="mt-3 flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed border-line py-8 text-foreground-soft hover:border-accent hover:text-accent"
          >
            <Video size={28} />
            <span className="text-sm font-medium">{t.chooseVideo}</span>
          </button>
        ) : (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-line px-3 py-2">
            <Video size={16} className="shrink-0 text-foreground-soft" />
            <span dir="auto" className="min-w-0 flex-1 truncate text-sm">{video.name}</span>
            {videoDurationSeconds !== null && (
              <span className="shrink-0 text-xs text-foreground-soft">
                {formatDuration(videoDurationSeconds, "second", locale)}
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                requestKeyRef.current = null;
                setVideo(null);
                setVideoDurationSeconds(null);
              }}
              disabled={busy}
              aria-label={t.removeVideo}
              className="shrink-0 text-foreground-soft hover:text-danger disabled:opacity-40"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {video && (
          <div className="mt-3">
            <div className="flex gap-1.5 rounded-lg bg-background p-1">
              <button
                type="button"
                onClick={() => setSoundMode("original")}
                disabled={busy}
                aria-pressed={soundMode === "original"}
                className={cn(
                  "flex-1 rounded-md px-2 py-1.5 text-xs font-medium disabled:opacity-60",
                  soundMode === "original" ? "bg-accent text-accent-ink" : "text-foreground-soft hover:text-foreground",
                )}
              >
                {t.originalSound}
              </button>
              <button
                type="button"
                onClick={() => setSoundMode("custom")}
                disabled={busy}
                aria-pressed={soundMode === "custom"}
                className={cn(
                  "flex-1 rounded-md px-2 py-1.5 text-xs font-medium disabled:opacity-60",
                  soundMode === "custom" ? "bg-accent text-accent-ink" : "text-foreground-soft hover:text-foreground",
                )}
              >
                {t.customAudio}
              </button>
            </div>

            {soundMode === "custom" && (
              <>
                <input
                  ref={audioInputRef}
                  type="file"
                  accept="audio/mpeg,audio/mp4,audio/webm"
                  className="hidden"
                  onChange={(e) => {
                    markNativePickerInactive();
                    const file = e.target.files?.[0];
                    if (file) setAudio(file);
                    e.target.value = "";
                  }}
                />
                {!audio ? (
                  <button
                    type="button"
                    onClick={() => {
                      openFilePicker(audioInputRef.current);
                    }}
                    disabled={busy}
                    className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border-2 border-dashed border-line py-3 text-foreground-soft hover:border-accent hover:text-accent disabled:opacity-60"
                  >
                    <Music size={16} />
                    <span className="text-sm font-medium">{t.chooseAudio}</span>
                  </button>
                ) : (
                  <div className="mt-2 flex items-center gap-2 rounded-lg border border-line px-3 py-2">
                    <Music size={16} className="shrink-0 text-foreground-soft" />
                    <span dir="auto" className="min-w-0 flex-1 truncate text-sm">{audio.name}</span>
                    <button
                      type="button"
                      onClick={() => setAudio(null)}
                      disabled={busy}
                      aria-label={t.removeAudio}
                      className="shrink-0 text-foreground-soft hover:text-danger disabled:opacity-40"
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        <div className="mt-3">
          <div className="flex items-center gap-1 rounded-lg border border-line px-2">
            <input
              aria-label={t.caption}
              dir="auto"
              value={caption}
              onChange={(e) => setCaption(e.target.value.slice(0, 200))}
              placeholder={t.caption}
              disabled={busy}
              className="w-full bg-transparent py-2 text-sm outline-none disabled:opacity-60"
            />
            <EmojiPickerButton onSelect={(emoji) => setCaption((c) => (c + emoji).slice(0, 200))} />
          </div>
          <EmojiTypeSuggestions text={caption} onSelect={(emoji) => setCaption((c) => (c + emoji).slice(0, 200))} />
        </div>

        {errorText && <p role="alert" className="mt-2 text-xs text-danger">{errorText}</p>}
        {postingNote && <p role="status" className="mt-2 text-xs text-foreground-soft">{postingNote}</p>}
        {offline && <p role="status" className="mt-2 text-xs text-foreground-soft">{outboxText.outbox.offlineHint}</p>}
        {status === "done" && <p className="mt-2 text-xs text-accent">{t.posted}</p>}

        <button
          type="button"
          onClick={submit}
          disabled={!video || busy || videoDurationSeconds === null}
          className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-accent-ink disabled:opacity-50"
        >
          <Upload size={15} />
          {busy ? t.posting : t.post}
        </button>
    </Sheet>
  );
}
