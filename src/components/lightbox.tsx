"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Check, ChevronLeft, ChevronRight, Download, X } from "lucide-react";
import { ZoomableImage } from "@/components/zoomable-image";
import { saveMediaToGallery } from "@/lib/save-to-gallery";
import { holdPageMedia, releasePageMedia } from "@/lib/video-playback-guard";
import { useDialogFocus } from "@/lib/use-dialog-focus";
import { OverlayPortal, useOverlayZ } from "@/components/overlay-root";
import { cn } from "@/lib/utils";
import { blockImageSave, PROTECTED_IMAGE_CLASS } from "@/lib/protected-image";
import { useSecureWindow } from "@/lib/secure-window";
import { useShellText } from "@/components/ui-text";
import { format } from "@/lib/i18n/locales";
import { MusicVideoPlayer } from "@/components/music-video-player";
import type { PostMusicKey } from "@/lib/post-music";
import { useOriginalVideoSave } from "@/lib/use-original-video-save";
import type { VideoSaveTarget } from "@/lib/original-video-save-shared";

function SaveButton({ url, kind }: { url: string; kind: "photo" | "video" }) {
  const { t } = useShellText();
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");

  async function handleSave() {
    if (state === "saving") return;
    setState("saving");
    const ok = await saveMediaToGallery(url, kind);
    setState(ok ? "saved" : "error");
    if (ok) setTimeout(() => setState("idle"), 2000);
  }

  return (
    <>
    {/* The button's own label changing isn't reliably re-announced by a
        screen reader that's already sitting on it — this is. */}
    <span role="status" className="sr-only">
      {state === "saving" && t.viewer.saving}
      {state === "saved" && t.viewer.savedToDevice}
      {state === "error" && t.viewer.saveFailed}
    </span>
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        handleSave();
      }}
      disabled={state === "saving"}
      // Only while idle — in every other state the visible text ("Saving…",
      // "Saved", "Couldn't save") is the name, so the label never hides it.
      aria-label={state === "idle" ? t.viewer.saveToDevice : undefined}
      title={t.viewer.saveToDevice}
      className={cn(
        "absolute left-4 top-[calc(1rem+max(env(safe-area-inset-top),var(--status-bar-inset-top,0px)))] z-10 flex items-center gap-1.5 rounded-full bg-black/40 px-3 py-1.5 text-xs font-medium text-white/80 hover:text-white disabled:opacity-60",
        state === "error" && "text-danger",
      )}
    >
      {state === "saved" ? <Check size={16} aria-hidden /> : <Download size={16} aria-hidden />}
      {state === "saving" && t.viewer.saving}
      {state === "saved" && t.viewer.saved}
      {state === "error" && t.viewer.saveFailed}
      {state === "idle" && t.viewer.save}
    </button>
    </>
  );
}

/**
 * Full-screen media viewer for a post's images or video — Escape/click-outside/arrow-key navigable.
 * `protect` (a profile picture): no Save button, and no context menu, drag or
 * long-press callout anywhere in the viewer (see src/lib/protected-image.ts).
 */
export function Lightbox({
  images,
  index,
  video,
  onIndexChange,
  onClose,
  alt,
  protect = false,
  blockScreenCapture = false,
  videoMusic,
  videoSave,
  saveControl,
}: {
  images?: string[];
  index?: number;
  video?: string;
  onIndexChange?: (index: number) => void;
  onClose: () => void;
  alt?: string;
  protect?: boolean;
  /**
   * Someone else's profile picture: in the Android app, screenshots and screen recordings come out black while this
   * viewer is open (FLAG_SECURE via src/lib/secure-window.ts). No effect on the web, iOS or older app builds.
   */
  blockScreenCapture?: boolean;
  /**
   * The video's sound is its post's music (src/lib/post-music.ts): the music plays instead, the native controls (whose
   * volume would bring the original sound back) are replaced, and there is no Save (the file has the original sound).
   */
  videoMusic?: PostMusicKey;
  /**
   * The post or message the video belongs to. A video gets Save (and its native controls' download) only once the
   * server says its original file may be saved (POST /api/video-save: never a copy of a Muse's video); without this,
   * or until then, or on any failure, it has neither.
   */
  videoSave?: VideoSaveTarget;
  /**
   * Replaces the default Save button: a chat photo passes its own server-checked Download
   * (chat-media-download-button.tsx), or `null` for no save control at all (view-once never opens here; a secret
   * chat's photo, a held or deleted message). Undefined keeps the default.
   */
  saveControl?: ReactNode;
}) {
  const { t } = useShellText();
  useSecureWindow(blockScreenCapture);
  const isGallery = Boolean(images && images.length > 0 && index !== undefined && onIndexChange);
  const currentMediaUrl = isGallery && images && index !== undefined ? images[index] : video;
  const videoSaveAllowed = useOriginalVideoSave(video && !videoMusic ? (videoSave ?? null) : null);
  const saveOffered = video ? videoSaveAllowed : true;

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (isGallery && images && onIndexChange && index !== undefined) {
        if (e.key === "ArrowLeft") onIndexChange((index - 1 + images.length) % images.length);
        if (e.key === "ArrowRight") onIndexChange((index + 1) % images.length);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isGallery, images, index, onIndexChange, onClose]);

  // Pauses whatever else was playing behind this overlay (a feed video, a voice message) and resumes it on close: the
  // page hold of video-playback-guard.ts, which also hands over correctly with a call ringing or under way.
  useEffect(() => {
    holdPageMedia();
    return () => releasePageMedia();
  }, []);

  // Escape goes through the hook rather than the arrow-key listener above:
  // the hook only lets the topmost open dialog answer it, so a sheet opened
  // over this lightbox closes alone instead of taking the lightbox with it.
  const dialogRef = useDialogFocus<HTMLDivElement>(true, onClose);
  // A full-screen viewer (src/lib/overlay-layers.ts), portaled to the root overlay host: it opens from post cards,
  // chat bubbles and profile avatars, any of which can sit in a transformed or scrolling container.
  const viewerZ = useOverlayZ("viewer");

  return (
    <OverlayPortal z={viewerZ}>
    <div
      ref={dialogRef}
      style={{ zIndex: viewerZ }}
      className={cn(
        "animate-modal-backdrop-in fixed inset-0 flex items-center justify-center bg-black/90 p-4 outline-none",
        protect && PROTECTED_IMAGE_CLASS,
      )}
      onClick={onClose}
      onContextMenu={protect ? blockImageSave : undefined}
      role="dialog"
      aria-modal="true"
      aria-label={
        video
          ? t.viewer.video
          : isGallery && images && index !== undefined && images.length > 1
            ? format(t.viewer.photoOf, { index: index + 1, total: images.length })
            : t.viewer.photo
      }
      tabIndex={-1}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label={t.common.close}
        className="absolute right-4 top-[calc(1rem+max(env(safe-area-inset-top),var(--status-bar-inset-top,0px)))] z-10 text-white/80 hover:text-white"
      >
        <X size={24} aria-hidden />
      </button>

      {/* Keyed on the URL so a stale "Saved"/error state from a previous
          image/video doesn't carry over when navigating to the next one —
          simpler than resetting state in an effect for the same reason
          ZoomableImage below is keyed on index. */}
      {saveControl !== undefined
        ? !protect && saveControl
        : currentMediaUrl && !protect && saveOffered && !(video && videoMusic) && <SaveButton key={currentMediaUrl} url={currentMediaUrl} kind={video ? "video" : "photo"} />}

      {isGallery && images && index !== undefined && onIndexChange && (
        <>
          {images.length > 1 && (
            <button
              type="button"
              aria-label={t.viewer.previous}
              onClick={(e) => {
                e.stopPropagation();
                onIndexChange((index - 1 + images.length) % images.length);
              }}
              className="absolute left-2 top-1/2 z-10 -translate-y-1/2 rounded-full bg-black/40 p-2 text-white/80 hover:text-white sm:left-4"
            >
              <ChevronLeft size={28} aria-hidden />
            </button>
          )}
          {/* Keyed on index so pinch/pan/zoom state resets on every
              prev/next navigation instead of carrying over onto the next
              image. */}
          <ZoomableImage key={index} src={images[index]} alt={alt} protect={protect} />

          {images.length > 1 && (
            <button
              type="button"
              aria-label={t.viewer.next}
              onClick={(e) => {
                e.stopPropagation();
                onIndexChange((index + 1) % images.length);
              }}
              className="absolute right-2 top-1/2 z-10 -translate-y-1/2 rounded-full bg-black/40 p-2 text-white/80 hover:text-white sm:right-4"
            >
              <ChevronRight size={28} aria-hidden />
            </button>
          )}
        </>
      )}

      {video && videoMusic && <MusicVideoPlayer src={video} music={videoMusic} label={alt || t.viewer.videoLabel} />}
      {video && !videoMusic && (
        <video
          src={video}
          controls
          // The browser's own download in the controls, only where Save is offered too.
          controlsList={videoSaveAllowed ? undefined : "nodownload"}
          onContextMenu={videoSaveAllowed ? undefined : (e) => e.preventDefault()}
          autoPlay
          onClick={(e) => e.stopPropagation()}
          aria-label={alt || t.viewer.videoLabel}
          className="max-h-[90vh] max-w-full rounded-lg bg-black"
        />
      )}
    </div>
    </OverlayPortal>
  );
}
