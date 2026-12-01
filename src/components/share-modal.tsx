"use client";

import { useEffect, useState, useTransition } from "react";
import { Link as LinkIcon, Share as ShareIcon, Send, Users, CirclePlus, Clapperboard } from "lucide-react";
import { Skeleton } from "@/components/skeleton";
import { SendToChatsPicker } from "@/components/send-to-chats-picker";
import { recordShare, shareToCircle, shareToStory, shareToMuse } from "@/app/actions/shares";
import { getMyConversationsForShare } from "@/app/actions/messages";
import { sendToConversations } from "@/app/actions/share-to-chats";
import { getMyCircles } from "@/app/actions/circles";
import { canShareNatively, shareNative } from "@/lib/native-share";
import { canonicalUrl } from "@/lib/app-links";
import { watermarkImageFile } from "@/lib/watermark";
import { resolveBrandedVideoUrl } from "@/lib/branded-video-client";
import { Sheet } from "@/components/sheet";
import { announce } from "@/lib/announce";
import { useFeedText } from "@/components/feed-text";
import { format } from "@/lib/i18n/locales";
import { musicReplacesVideoSound, postMusicKey } from "@/lib/post-music";

// Duplicated from storage.ts's MAX_MUSE_VIDEO_DURATION_SECONDS rather than
// imported — that file pulls in @aws-sdk/client-s3, which is server-only
// and isn't safe in a client bundle. Same reasoning/pattern as
// muse-composer.tsx's own MAX_MUSE_SECONDS duplicate.
const MAX_MUSE_VIDEO_DURATION_SECONDS = 300;

type Conversation = { id: string; label: string; avatarUrl: string | null; username: string | null };
type Circle = { id: string; name: string; slug: string; coverImageUrl: string | null; parentName: string | null };

/** Placeholder rows shown while the friends/circles list is being fetched — same shape/size as the real rows so nothing jumps once they land. */
function RowSkeletons() {
  return (
    <>
      {Array.from({ length: 4 }).map((_, i) => (
        <li key={i} className="flex items-center gap-2 px-2 py-2">
          <Skeleton className="h-[26px] w-[26px] rounded-full" />
          <Skeleton className="h-3 w-32" />
        </li>
      ))}
    </>
  );
}

type View = "root" | "friends" | "circles";

/** Fetches a media URL into a File the Web Share API can attach — best-effort, never throws (returns null on any failure: CORS, network, unsupported type). */
async function fetchAsFile(url: string, name: string): Promise<File | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    return new File([blob], name, { type: blob.type });
  } catch {
    return null;
  }
}

/**
 * Share destinations for a post — copy link, native device share, send to a
 * friend (DM), or share into a Circle. Migrated onto the shared Sheet
 * component (see that file): the caller now renders this unconditionally
 * once `open` has ever been true, so the view-reset below is what sends a
 * reopened modal back to its root screen instead of wherever it was left
 * last time (previously automatic, since each open used to be a brand new
 * mount).
 */
export function ShareModal({
  postId,
  content,
  mediaType,
  mediaUrls,
  videoUrl,
  videoDurationSeconds,
  musicTrack = null,
  open,
  onClose,
  onShareCountChange,
}: {
  postId: string;
  content: string;
  mediaType: "NONE" | "IMAGE" | "VIDEO" | "EMBED" | "LINK" | "GIF";
  mediaUrls: string[];
  videoUrl: string | null;
  videoDurationSeconds: number | null;
  /** The post's optional music (src/lib/post-music.ts). */
  musicTrack?: string | null;
  open: boolean;
  onClose: () => void;
  onShareCountChange: (count: number) => void;
}) {
  const { t, dir } = useFeedText();
  const [view, setView] = useState<View>("root");
  // Sends a reopened modal back to its root screen — adjusted during
  // render (React's documented pattern for this) rather than a useEffect,
  // which this project's lint config flags for a synchronous setState call.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setView("root");
  }
  const [copied, setCopied] = useState(false);
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [circles, setCircles] = useState<Circle[] | null>(null);
  const [sentToId, setSentToId] = useState<string | null>(null);
  const [sharingViaDevice, setSharingViaDevice] = useState(false);
  const [sharingToStory, setSharingToStory] = useState(false);
  const [sharedToStory, setSharedToStory] = useState(false);
  const [sharingToMuse, setSharingToMuse] = useState(false);
  const [sharedToMuse, setSharedToMuse] = useState(false);
  const [museHeld, setMuseHeld] = useState(false);
  // Surfaces exactly why a device share didn't attach the actual photo/video
  // — this app's release build doesn't forward WebView console output to
  // logcat and has remote debugging disabled, so an on-screen message is
  // the only way to see a real failure reason at all on a real device.
  const [shareWarning, setShareWarning] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // A Story holds a photo, a video or an embedded video (StoryMediaType IMAGE/VIDEO/EMBED; shareToStory copies an
  // embed's provider + id) — a text-only, link or GIF post has nothing that fits it, same gate shareToStory itself
  // enforces server-side.
  // A video whose author replaced its sound with built-in music: its file still has the original sound, so it never
  // goes anywhere that would play or hand out that file (Story, Muse, the device share sheet's attachment); it is
  // shared as a link, where the post plays with its music. Same rule server-side (shareToStory / shareToMuse).
  const musicVideo = musicReplacesVideoSound({ mediaType, musicTrack });
  // A photo post's music doesn't travel with the photo (a Story / an attachment is the picture only): said so.
  const photoMusic = mediaType === "IMAGE" && postMusicKey(musicTrack) !== null;
  const canShareToStory = !musicVideo && (mediaType === "IMAGE" || mediaType === "VIDEO" || mediaType === "EMBED");
  // Muse is video-only (unlike Story, no image/text variant at all) and
  // caps at MAX_MUSE_VIDEO_DURATION_SECONDS — a Post video can run up to an
  // hour, far past what a Muse allows. Same gate shareToMuse itself
  // enforces server-side.
  const canShareToMuse =
    !musicVideo &&
    mediaType === "VIDEO" &&
    videoDurationSeconds !== null &&
    videoDurationSeconds <= MAX_MUSE_VIDEO_DURATION_SECONDS;

  const url = canonicalUrl(`/post/${postId}`);
  // The native path (Android Intent.ACTION_SEND / iOS UIActivityViewController,
  // via @capacitor/share) is checked first since WebView support for the
  // Web Share API varies by the device's installed system WebView build and
  // isn't reliable — falls back to navigator.share for a plain browser tab.
  const canNativeShare =
    canShareNatively() || (typeof navigator !== "undefined" && "share" in navigator);

  useEffect(() => {
    if (view === "friends" && conversations === null) {
      getMyConversationsForShare().then((r) => setConversations(r.conversations));
    }
    if (view === "circles" && circles === null) {
      getMyCircles().then((r) => setCircles(r.circles));
    }
  }, [view, conversations, circles]);

  function bumpShareCount() {
    startTransition(async () => {
      const result = await recordShare(postId);
      if (!result.error && result.shareCount !== undefined) {
        onShareCountChange(result.shareCount);
      }
    });
  }

  function copyLink() {
    navigator.clipboard
      .writeText(url)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => {});
    bumpShareCount();
  }

  async function nativeShare() {
    const extension = mediaType === "VIDEO" ? "mp4" : mediaType === "GIF" ? "gif" : "jpg";
    const rawSources =
      !musicVideo && (mediaType === "IMAGE" || mediaType === "VIDEO" || mediaType === "GIF")
        ? mediaType === "VIDEO"
          ? videoUrl
            ? [videoUrl]
            : []
          : mediaUrls
        : [];

    setShareWarning(null);
    // Covers the branding wait just below too, not just the actual share
    // call — otherwise the button would sit back at "Share via device" for
    // up to ~20s while a video's branded copy is being resolved, looking
    // like nothing happened.
    setSharingViaDevice(true);

    // A video's yukon3t brand mark is baked in server-side (see
    // branded-video-client.ts) rather than stamped client-side the way a
    // still image is below — resolves to the original, unwatermarked URL if
    // Cloudflare Stream can't produce a branded copy within a short wait, so
    // a share is never blocked or degraded over this.
    const resolved = await Promise.all(
      rawSources.map((src) =>
        mediaType === "VIDEO"
          ? resolveBrandedVideoUrl(postId, src)
          : Promise.resolve({ kind: "file" as const, url: src }),
      ),
    );
    // No file when the video may only go as a link (a Muse copy whose file this viewer may not take), or when its
    // branded copy didn't come in time and the server allowed no original instead (any copy of a Muse's video, or no
    // answer at all): the link alone, saying why.
    const noFile = resolved.find((r) => r.kind === "link");
    const sources = noFile ? [] : resolved.flatMap((r) => (r.kind === "file" ? [r.url] : []));
    if (noFile) setShareWarning(noFile.reason === "rule" ? t.share.linkOnlyVideo : t.share.linkOnlyNotReady);

    if (canShareNatively()) {
      try {
        const result = await shareNative({
          url,
          text: content || undefined,
          sources: sources.map((src, i) => ({
            src,
            fileName: `post-${postId}-${i}.${extension}`,
            // Only a still IMAGE is watermarked here — a VIDEO source was
            // already branded (or not) by resolveBrandedVideoUrl above.
            watermark: mediaType === "IMAGE",
          })),
        });
        if (result.canceled) return;
        if (result.warning) setShareWarning(result.warning);
        bumpShareCount();
      } finally {
        setSharingViaDevice(false);
      }
      return;
    }

    const shareData: ShareData = { url, text: content || undefined };

    try {
      // Attach the actual photo/video so whatever the OS share sheet sends
      // this to (WhatsApp, Instagram, SMS, ...) shows the real post instead
      // of a bare yukon3t.com link most of those don't unfurl richly. Only
      // attempted when the platform supports file sharing and the media can
      // actually be fetched (R2 CORS, network) — falls back to the plain
      // text+url share (still not just a link) on any failure.
      if (sources.length > 0) {
        const fetchFailures: string[] = [];
        const files = (
          await Promise.all(
            sources.map(async (src, i) => {
              const name = `post-${postId}-${i}.${extension}`;
              const fetched = await fetchAsFile(src, name);
              if (!fetched) fetchFailures.push(name);
              return fetched && mediaType === "IMAGE" ? watermarkImageFile(fetched) : fetched;
            }),
          )
        ).filter((f): f is File => f !== null);

        if (files.length === sources.length && files.length > 0 && navigator.canShare?.({ files })) {
          shareData.files = files;
        } else if (fetchFailures.length > 0) {
          setShareWarning(format(t.share.linkOnlyFetchFailed, { details: fetchFailures.join(", ") }));
        } else if (files.length > 0 && !navigator.canShare?.({ files })) {
          setShareWarning(t.share.linkOnlyUnsupported);
        }
      }
    } finally {
      setSharingViaDevice(false);
    }

    navigator.share(shareData).then(bumpShareCount).catch(() => {});
  }

  // The post's link, to every ticked chat at once. The share count goes up once per send, however many chats it reached.
  async function sendLinkToChats(conversationIds: string[]) {
    const fd = new FormData();
    for (const id of conversationIds) fd.append("conversationIds", id);
    fd.set("content", url);
    const result = await sendToConversations(fd);
    return result.error ? { error: result.error } : { sent: result.sent, failed: result.failed };
  }

  function shareToMyStory() {
    if (sharingToStory) return;
    setSharingToStory(true);
    startTransition(async () => {
      const result = await shareToStory(postId);
      setSharingToStory(false);
      if (!result.error) {
        setSharedToStory(true);
        if (result.shareCount !== undefined) onShareCountChange(result.shareCount);
      }
    });
  }

  function shareToMuseFeed() {
    if (sharingToMuse) return;
    setSharingToMuse(true);
    startTransition(async () => {
      const result = await shareToMuse(postId);
      setSharingToMuse(false);
      if (!result.error) {
        setSharedToMuse(true);
        if ("held" in result && result.held) setMuseHeld(true);
        if (result.shareCount !== undefined) onShareCountChange(result.shareCount);
      }
    });
  }

  function shareIntoCircle(circleId: string) {
    startTransition(async () => {
      const fd = new FormData();
      fd.set("postId", postId);
      fd.set("circleId", circleId);
      const result = await shareToCircle(fd);
      if (!result.error && result.shareCount !== undefined) {
        setSentToId(circleId);
        announce(t.share.shared);
        onShareCountChange(result.shareCount);
      }
    });
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={view === "root" ? t.share.title : view === "friends" ? t.share.sendToFriend : t.share.toCircle}
    >
        {shareWarning && (
          <p role="alert" className="mt-2 break-words rounded-lg bg-danger/10 px-2 py-1.5 text-xs text-danger">{shareWarning}</p>
        )}

        {view === "root" && musicVideo && (
          <p className="mt-2 text-xs text-foreground-soft">{t.share.musicVideoLinkOnly}</p>
        )}

        {view === "root" && (
          <div className="mt-3 space-y-1">
            <button
              type="button"
              onClick={copyLink}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-line/60"
            >
              <LinkIcon size={16} />
              {copied ? t.share.linkCopied : t.share.copyLink}
            </button>
            {canNativeShare && (
              <button
                type="button"
                disabled={sharingViaDevice}
                onClick={nativeShare}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-line/60 disabled:opacity-50"
              >
                <ShareIcon size={16} />
                {sharingViaDevice ? t.share.preparing : t.share.viaDevice}
              </button>
            )}
            {canShareToStory && (
              <button
                type="button"
                disabled={sharingToStory || sharedToStory}
                onClick={shareToMyStory}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-line/60 disabled:opacity-50"
              >
                <CirclePlus size={16} />
                {sharedToStory ? t.share.addedToStory : sharingToStory ? t.share.addingToStory : t.share.toStory}
              </button>
            )}
            {canShareToStory && photoMusic && (
              <p className="px-2 pb-1 text-[0.6875rem] text-foreground-soft">{t.share.musicStaysOnPost}</p>
            )}
            {canShareToMuse && (
              <button
                type="button"
                disabled={sharingToMuse || sharedToMuse}
                onClick={shareToMuseFeed}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-line/60 disabled:opacity-50"
              >
                <Clapperboard size={16} />
                {sharedToMuse ? (museHeld ? t.share.sharedToMuseHeld : t.share.sharedToMuse) : sharingToMuse ? t.share.sharingToMuse : t.share.toMuse}
              </button>
            )}
            <button
              type="button"
              onClick={() => setView("friends")}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-line/60"
            >
              <Send size={16} />
              {t.share.sendToFriend}
            </button>
            <button
              type="button"
              onClick={() => setView("circles")}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-line/60"
            >
              <Users size={16} />
              {t.share.toCircle}
            </button>
          </div>
        )}

        {view === "friends" && (
          <SendToChatsPicker
            items={conversations}
            getKey={(c) => c.id}
            getName={(c) => c.label}
            getUsername={(c) => c.username}
            getAvatarUrl={(c) => c.avatarUrl}
            loading={<RowSkeletons />}
            texts={{ search: t.share.searchFriends, clear: t.share.clearSearch, noMatch: t.share.noFriendMatch, empty: t.share.noConversations }}
            onSend={sendLinkToChats}
            onSent={({ failed }) => {
              bumpShareCount();
              if (failed === 0) setTimeout(onClose, 1200);
            }}
          />
        )}

        {view === "circles" && (
          <ul className="mt-3 max-h-72 space-y-1 overflow-y-auto">
            {circles === null && <RowSkeletons />}
            {circles?.length === 0 && (
              <li className="px-2 py-1 text-sm text-foreground-soft">{t.share.noCircles}</li>
            )}
            {circles?.map((circle) => (
              <li key={circle.id}>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => shareIntoCircle(circle.id)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-sm hover:bg-line/60"
                >
                  <span className="truncate">{circle.parentName ? `${circle.parentName} › ${circle.name}` : circle.name}</span>
                  {sentToId === circle.id && <span className="shrink-0 text-xs text-success">{t.share.shared}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}

        {view !== "root" && (
          <button
            type="button"
            onClick={() => setView("root")}
            className="mt-3 text-xs text-foreground-soft hover:text-accent"
          >
            {`${dir === "rtl" ? "→" : "←"} ${t.share.back}`}
          </button>
        )}
    </Sheet>
  );
}
