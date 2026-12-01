"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Link as LinkIcon, Share as ShareIcon, Send, CirclePlus, House, Download, Check } from "lucide-react";
import { Skeleton } from "@/components/skeleton";
import { recordMuseShare, shareMuseToStory } from "@/app/actions/muse";
import { getMyConversationsForShare } from "@/app/actions/messages";
import { shareMuseToConversations } from "@/app/actions/share-to-chats";
import { canShareNatively, shareNative } from "@/lib/native-share";
import { canonicalUrl } from "@/lib/app-links";
import { prepareBrandedMuseVideo, type BrandedMuseVideo } from "@/lib/muse-download-client";
import { museDownloadFileName } from "@/lib/muse-download";
import { saveMediaToGalleryDetailed } from "@/lib/save-to-gallery";
import { Sheet } from "@/components/sheet";
import { useFeedText } from "@/components/feed-text";
import { SendToChatsPicker } from "@/components/send-to-chats-picker";
import { useMuseText } from "@/components/muse-text";
import { byCode } from "@/lib/i18n/locales";

// A Story only takes a clip up to this long (storage.ts MAX_STORY_VIDEO_SECONDS — duplicated because that file is
// server-only); a longer Muse can still go to Home, a friend, or anywhere via the device share sheet.
const MAX_STORY_VIDEO_SECONDS = 120;

type Conversation = { id: string; label: string; avatarUrl: string | null; username: string | null };

/** Fetches the video into a File the Web Share API can attach — best effort, never throws (null on any failure: CORS, network). */
async function fetchAsFile(url: string, name: string): Promise<File | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    return new File([blob], name, { type: blob.type || "video/mp4" });
  } catch {
    return null;
  }
}

/** The server's "this file isn't yours to take" answers (link share instead), as opposed to "not now" (try again). */
function isFileRefusal(reason: string): boolean {
  return reason === "not_allowed" || reason === "audio" || reason === "embed" || reason === "not_found";
}

/**
 * Share sheet for a Muse. Home, Story and "Send to a friend" share the actual VIDEO in the app. Download and the
 * device's share sheet hand the file out of the app: only when `downloadable` (an uploaded video without replacement
 * audio whose creator allows downloads, or the viewer's own; prepareMuseDownload decides again), and only ever the
 * yukon3t-branded copy: while it is being made the button says "Preparing…" (up to a minute), and if it isn't ready
 * the person is asked to try again, never given the original file. Otherwise the device share sends the link only.
 */
export function MuseShareModal({
  museId,
  caption,
  videoDurationSeconds,
  downloadable,
  reshared,
  onToggleReshare,
  onShareCountChange,
  open,
  onClose,
}: {
  museId: string;
  caption: string | null;
  videoDurationSeconds: number;
  /** Download and a device share with the file are offered (lib/muse-download.ts); otherwise link share only. */
  downloadable: boolean;
  /** Whether the viewer has already put this Muse on their Home. */
  reshared: boolean;
  onToggleReshare: () => Promise<void> | void;
  onShareCountChange: (count: number) => void;
  open: boolean;
  onClose: () => void;
}) {
  const { dir, t: muse } = useMuseText();
  const t = muse.share;
  // Everything this sheet shares with the post share sheet is worded there.
  const { t: feed } = useFeedText();
  const [view, setView] = useState<"root" | "friends">("root");
  // Sends a reopened modal back to its root screen — adjusted during
  // render (React's documented pattern for this) rather than a useEffect,
  // which this project's lint config flags for a synchronous setState call.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setView("root");
  }
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [copied, setCopied] = useState(false);
  const [sharingViaDevice, setSharingViaDevice] = useState(false);
  const [sharingToStory, setSharingToStory] = useState(false);
  const [sharedToStory, setSharedToStory] = useState(false);
  const [sharingToHome, setSharingToHome] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [download, setDownload] = useState<"idle" | "preparing" | "saving" | "saved">("idle");
  // One file hand-out at a time (Download or the device share), refused in the same tick as the tap.
  const fileBusyRef = useRef(false);
  // A closed sheet stops its "Preparing…" loop.
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  }, [open]);
  const [, startTransition] = useTransition();

  const canShareToStory = videoDurationSeconds <= MAX_STORY_VIDEO_SECONDS;
  const url = canonicalUrl(`/muse/${museId}`);
  const canNativeShare = canShareNatively() || (typeof navigator !== "undefined" && "share" in navigator);

  useEffect(() => {
    if (view === "friends" && conversations === null) {
      getMyConversationsForShare().then((r) => setConversations(r.conversations));
    }
  }, [view, conversations]);

  function countShare() {
    startTransition(async () => {
      const result = await recordMuseShare(museId);
      if (!result.error && result.shareCount !== undefined) onShareCountChange(result.shareCount);
    });
  }

  function copyLink() {
    navigator.clipboard
      .writeText(url)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
        countShare();
      })
      .catch(() => setNotice(t.copyFailed));
  }

  /** Why a branded copy couldn't be handed out, in words. Never offers the original file instead. */
  function fileMessage(result: Exclude<BrandedMuseVideo, { kind: "ready" } | { kind: "cancelled" }>, sharing: boolean) {
    if (result.kind === "timeout") return sharing ? t.download.notReadyShare : t.download.notReady;
    if (result.kind === "unavailable" && result.reason === "rate_limited") return t.download.rateLimited;
    if (result.kind === "unavailable" && result.reason !== "failed" && result.reason !== "not_configured") {
      return t.download.unavailable;
    }
    return t.download.failed;
  }

  async function downloadVideo() {
    if (fileBusyRef.current) return;
    fileBusyRef.current = true;
    setNotice(null);
    setDownload("preparing");
    try {
      const branded = await prepareBrandedMuseVideo(museId, () => !openRef.current);
      if (branded.kind === "cancelled") {
        setDownload("idle");
        return;
      }
      if (branded.kind !== "ready") {
        setDownload("idle");
        setNotice(fileMessage(branded, false));
        return;
      }
      setDownload("saving");
      const outcome = await saveMediaToGalleryDetailed(branded.url, "video", museDownloadFileName(museId));
      if (outcome === "saved") {
        setDownload("saved");
        setTimeout(() => setDownload("idle"), 2500);
        return;
      }
      setDownload("idle");
      setNotice(outcome === "denied" ? t.download.permissionDenied : t.download.saveFailed);
    } finally {
      fileBusyRef.current = false;
    }
  }

  async function shareViaDevice() {
    if (fileBusyRef.current) return;
    fileBusyRef.current = true;
    setNotice(null);
    setSharingViaDevice(true);
    try {
      // The file goes along only when it's theirs to take, and only as the branded copy (prepareMuseDownload). The
      // server refusing the file (its rules: a copy of a Muse with downloads off or its own sound, an embed, gone)
      // still shares the link; a copy that isn't ready, or a failure, stops with "try again" (Copy link is right
      // below): never an unbranded fallback.
      let fileUrl: string | null = null;
      if (downloadable) {
        const branded = await prepareBrandedMuseVideo(museId, () => !openRef.current);
        if (branded.kind === "cancelled") return;
        if (branded.kind === "ready") fileUrl = branded.url;
        else if (!(branded.kind === "unavailable" && isFileRefusal(branded.reason))) {
          setNotice(fileMessage(branded, true));
          return;
        }
      }
      const fileName = museDownloadFileName(museId);

      if (canShareNatively()) {
        const result = await shareNative({
          url,
          text: caption ?? undefined,
          sources: fileUrl ? [{ src: fileUrl, fileName, watermark: false }] : [],
        });
        if (result.canceled) return;
        if (result.warning) setNotice(result.warning);
        else if (!fileUrl) setNotice(t.linkOnlyByRule);
        countShare();
        return;
      }
      const data: ShareData = { url, text: caption ?? undefined };
      if (fileUrl) {
        // Attach the video so WhatsApp / SMS / etc. receive it, not a bare link. Needs the file to be fetchable from
        // the browser (storage CORS) and the browser to support sharing files; otherwise it falls back to text+link.
        const file = await fetchAsFile(fileUrl, fileName);
        if (file && navigator.canShare?.({ files: [file] })) {
          data.files = [file];
        } else {
          setNotice(t.linkOnly);
        }
      } else {
        setNotice(t.linkOnlyByRule);
      }
      try {
        await navigator.share(data);
        countShare();
      } catch (err) {
        // Cancelled, or (after a long "Preparing…") the browser no longer counts this as the tap's own share: the copy
        // is ready now, so a second tap shares it at once.
        if (fileUrl && (err as { name?: unknown } | null)?.name === "NotAllowedError") setNotice(t.download.readyTapAgain);
      }
    } finally {
      setSharingViaDevice(false);
      fileBusyRef.current = false;
    }
  }

  function shareToHome() {
    if (sharingToHome || reshared) return;
    setSharingToHome(true);
    Promise.resolve(onToggleReshare()).finally(() => setSharingToHome(false));
  }

  function shareToStory() {
    if (sharingToStory || sharedToStory) return;
    setNotice(null);
    setSharingToStory(true);
    startTransition(async () => {
      const result = await shareMuseToStory(museId);
      setSharingToStory(false);
      if (result.error) {
        setNotice(byCode(t.storyErrors, result.error));
        return;
      }
      setSharedToStory(true);
      if (result.shareCount !== undefined) onShareCountChange(result.shareCount);
    });
  }

  // The video itself, to every ticked chat at once.
  async function sendToFriends(conversationIds: string[]) {
    setNotice(null);
    const result = await shareMuseToConversations(museId, conversationIds);
    if (result.error) {
      // A Muse that is gone (or whose author is now blocked) reads as a plain "couldn't send"; the picker words the rest.
      return { error: result.error, message: result.error === "not_found" ? t.sendErrors.other : undefined };
    }
    onShareCountChange(result.shareCount);
    return { sent: result.sent, failed: result.failed };
  }

  return (
    // Sheet portals itself to the root overlay host; opened from the Muse viewer it lands one layer above it
    // (src/lib/overlay-layers.ts), so no stacking-context wrapper is needed here any more.
      <Sheet open={open} onClose={onClose} title={view === "root" ? t.title : feed.share.sendToFriend}>
        {notice && <p role="alert" className="break-words rounded-lg bg-danger/10 px-2 py-1.5 text-xs text-danger">{notice}</p>}

        {view === "root" && (
          <div className="mt-3 space-y-1">
            <button
              type="button"
              disabled={sharingToHome || reshared}
              onClick={shareToHome}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-line/60 disabled:opacity-60"
            >
              <House size={16} />
              {reshared ? t.onHome : sharingToHome ? t.sharingToHome : t.toHome}
            </button>
            {canShareToStory && (
              <button
                type="button"
                disabled={sharingToStory || sharedToStory}
                onClick={shareToStory}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-line/60 disabled:opacity-60"
              >
                <CirclePlus size={16} />
                {sharedToStory ? feed.share.addedToStory : sharingToStory ? feed.share.addingToStory : feed.share.toStory}
              </button>
            )}
            <button
              type="button"
              onClick={() => setView("friends")}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-line/60"
            >
              <Send size={16} />
              {feed.share.sendToFriend}
            </button>
            {canNativeShare && (
              <button
                type="button"
                disabled={sharingViaDevice || download !== "idle"}
                onClick={shareViaDevice}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-line/60 disabled:opacity-60"
              >
                <ShareIcon size={16} />
                {sharingViaDevice ? feed.share.preparing : feed.share.viaDevice}
              </button>
            )}
            {downloadable && (
              <button
                type="button"
                disabled={sharingViaDevice || download !== "idle"}
                onClick={downloadVideo}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-start text-sm hover:bg-line/60 disabled:opacity-60"
              >
                {download === "saved" ? <Check size={16} className="shrink-0" /> : <Download size={16} className="shrink-0" />}
                <span className="flex flex-col">
                  <span>
                    {download === "preparing"
                      ? feed.share.preparing
                      : download === "saving"
                        ? t.download.saving
                        : download === "saved"
                          ? t.download.saved
                          : t.download.label}
                  </span>
                  <span className="text-xs text-foreground-soft">{t.download.hint}</span>
                </span>
              </button>
            )}
            {/* Announced while the visible label changes under a screen reader already on the button. */}
            <span role="status" className="sr-only">
              {download === "preparing" ? feed.share.preparing : download === "saved" ? t.download.saved : ""}
            </span>
            <button
              type="button"
              onClick={copyLink}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-line/60"
            >
              <LinkIcon size={16} />
              {copied ? feed.share.linkCopied : feed.share.copyLink}
            </button>
          </div>
        )}

        {view === "friends" && (
          <div className="mt-3">
            <button type="button" onClick={() => setView("root")} className="mb-1 text-xs text-accent hover:underline">
              {`${dir === "rtl" ? "→" : "←"} ${feed.share.back}`}
            </button>
            <SendToChatsPicker
              items={conversations}
              getKey={(c) => c.id}
              getName={(c) => c.label}
              getUsername={(c) => c.username}
              getAvatarUrl={(c) => c.avatarUrl}
              listClassName="max-h-64"
              loading={
                <>
                  {Array.from({ length: 4 }).map((_, i) => (
                    <li key={i} className="flex items-center gap-2 px-2 py-2">
                      <Skeleton className="h-[26px] w-[26px] rounded-full" />
                      <Skeleton className="h-3 w-32" />
                    </li>
                  ))}
                </>
              }
              texts={{ search: feed.share.searchFriends, clear: feed.share.clearSearch, noMatch: feed.share.noFriendMatch, empty: feed.share.noConversations }}
              onSend={sendToFriends}
              onSent={({ failed }) => {
                if (failed === 0) setTimeout(onClose, 1200);
              }}
            />
          </div>
        )}
      </Sheet>
  );
}
