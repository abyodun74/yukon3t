"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Send, SquarePen, CirclePlus, Clapperboard, Users, Hash, Lock, X } from "lucide-react";
import { Capacitor } from "@capacitor/core";
import { checkForPendingShare, type PendingShareMedia } from "@/lib/share-receiver";
import { createSerialRunner, isShareHandOffUrl } from "@/lib/share-receiver-read";
import { holdReload } from "@/lib/stale-build";
import { setPendingShareMedia } from "@/lib/share-target-store";
import { getMyConversationsForShare } from "@/app/actions/messages";
import { sendToConversations } from "@/app/actions/share-to-chats";
import { createPost, getShareTargetCircles } from "@/app/actions/circles";
import { createStory } from "@/app/actions/stories";
import { createMuse } from "@/app/actions/muse";
import { uploadFileDirect, captureVideoFrameDetailed, probeVideoDuration, withRetry } from "@/lib/upload-client";
import { normalizeVideoFile } from "@/lib/video-file";
import { normalizeMediaType, safeUploadName, wholeSeconds } from "@/lib/media-file";
import { reportMediaUploadFailure } from "@/lib/media-upload-diagnostics";
import { looksLikeStaleServerActionError } from "@/lib/stale-build";
import {
  addOptimisticPost,
  removeOptimisticPost,
  markOptimisticPostError,
  markOptimisticPostHeld,
} from "@/lib/optimistic-posts-store";
import { SendToChatsPicker, type SendToChatsOutcome } from "@/components/send-to-chats-picker";
import { parseVideoEmbedUrl } from "@/lib/video-embed";
import { useDialogFocus } from "@/lib/use-dialog-focus";
import { useShellText } from "@/components/ui-text";
import { format, plural, byCode } from "@/lib/i18n/locales";
import {
  SHARE_CAPTION_MAX_CHARS,
  STORY_CAPTION_MAX_CHARS,
  chatMessagesForShare,
  chatMessagesForPrivateShare,
  combineChatSendOutcomes,
  composerHandOffPath,
  shareTargetOptions,
  type ChatSendOutcome,
  type ShareChannel,
  type ShareCircleRole,
  type UploadedShareMedia,
  type UploadedChatShareMedia,
} from "@/lib/share-target-destinations";

const EMBED_PROVIDER_LABEL: Record<string, string> = {
  YOUTUBE: "YouTube",
  VIMEO: "Vimeo",
  TIKTOK: "TikTok",
  DAILYMOTION: "Dailymotion",
  INSTAGRAM: "Instagram",
  FACEBOOK: "Facebook",
};

type Conversation = { id: string; label: string; avatarUrl: string | null; username: string | null };
type ShareCircle = {
  id: string;
  name: string;
  slug: string;
  parentName: string | null;
  role: ShareCircleRole;
  channels: ShareChannel[];
};
type View = "root" | "friends" | "circles";
type Status = "idle" | "busy" | "done" | "error";
type UploadOutcome = { ok: true; media: UploadedShareMedia } | { ok: false; error: string };
type ChatUploadOutcome = { ok: true; media: UploadedChatShareMedia } | { ok: false; error: string };

/**
 * Drops any http(s) link out of shared text before it's used as a public
 * post/story/Muse caption — the whole point of this feature is handing over
 * the actual photo/video Instagram/TikTok/etc. attached, not the bare link
 * those apps' own "Share" action often tacks on alongside it (or, for an
 * app that only ever shares a link with nothing attached, in place of real
 * media). It only seeds the caption box: what the person leaves there is
 * what's posted. Returns "" (not the original text) when nothing but a link
 * remains.
 */
function stripLinks(text: string | null): string {
  if (!text) return "";
  return text
    .replace(/\bhttps?:\/\/\S+/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * The inverse of stripLinks() — pulls out just the first http(s) URL from
 * shared text, e.g. "Check this out! https://instagram.com/reel/xyz" → the
 * URL alone. Needed because parseVideoEmbedUrl (video-embed.ts) expects a
 * bare URL, not caption text with one embedded in it — some source apps
 * send exactly that combined string as EXTRA_TEXT.
 */
function extractFirstUrl(text: string | null): string | null {
  if (!text) return null;
  return text.match(/\bhttps?:\/\/\S+/i)?.[0] ?? null;
}

/**
 * A shared video's length in whole seconds (Muse needs an integer), or null when this device can't read it. Uses
 * upload-client's probeVideoDuration, which handles the Infinity an iPhone screen recording reports until scanned
 * (the local probe this replaced returned null for those, which hid "Post to Muse" for every screen recording).
 */
function probeWholeSeconds(file: File): Promise<number | null> {
  return probeVideoDuration(file).then((d) => (d === null ? null : wholeSeconds(d)));
}

/**
 * A shared photo with a type the server and resizeImageFile understand: the iOS Share Extension and Android content
 * providers can hand over an empty/generic type or an alias (image/jpg). Kept as-is when already right.
 */
function normalizeSharedImage(file: File): File {
  const normalized = normalizeMediaType(file.type, file.name);
  if (!normalized || normalized.kind !== "image" || normalized.type === file.type) return file;
  return new File([file], safeUploadName("image", normalized.type), { type: normalized.type });
}

function newRequestId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Uploads whatever media a share carries through the normal write-once upload path (uploadFileDirect: photos are
 * resized and re-encoded in the browser first, which also drops their EXIF/location data, like every other photo
 * upload). Always the "post-*" kinds whatever the destination: post/message/story share the same size caps (see
 * storage.ts's MEDIA_LIMITS), so one upload is valid for every action below.
 */
async function uploadShare(share: PendingShareMedia): Promise<UploadOutcome> {
  if (share.video) {
    // .MP4/.MOV in any case, an empty or aliased type (video/x-m4v): the upload sends file.type as the object's
    // Content-Type, which the server checks against its exact allow-list.
    const video = normalizeVideoFile(share.video);
    if (!video) {
      reportMediaUploadFailure({ surface: "share-target", step: "video_type", code: "invalid", file: share.video });
      return { ok: false, error: "invalid" };
    }
    const [videoResult, thumbnailResult, duration] = await Promise.all([
      uploadFileDirect(video, "post-video"),
      captureVideoFrameDetailed(video).then((captured) => {
        if (captured.frame) return uploadFileDirect(captured.frame, "video-thumb");
        // Story, Muse and chats can refuse a video with no still: say why in the report, not just "frame_required".
        reportMediaUploadFailure({
          surface: "share-target",
          step: `frame_capture_${captured.reason ?? "unknown"}`,
          code: "frame_required",
          file: video,
          duration: captured.rawDuration,
        });
        return null;
      }),
      probeWholeSeconds(video),
    ]);
    if (!videoResult.ok) {
      reportMediaUploadFailure({ surface: "share-target", step: "video_upload", code: videoResult.error, file: video, duration });
      return { ok: false, error: videoResult.error };
    }
    return {
      ok: true,
      media: {
        mediaType: "VIDEO",
        mediaUrls: [],
        videoUrl: videoResult.publicUrl,
        videoThumbnailUrl: thumbnailResult?.ok ? thumbnailResult.publicUrl : undefined,
        videoDurationSeconds: duration ?? undefined,
      },
    };
  }
  if (share.images.length === 0) return { ok: true, media: { mediaType: "NONE", mediaUrls: [] } };
  const images = share.images.map(normalizeSharedImage);
  const uploaded = await Promise.all(images.map((f) => uploadFileDirect(f, "post-image")));
  const failedIndex = uploaded.findIndex((u) => !u.ok);
  const failed = failedIndex >= 0 ? uploaded[failedIndex] : null;
  if (failed && !failed.ok) {
    reportMediaUploadFailure({ surface: "share-target", step: "image_upload", code: failed.error, file: images[failedIndex] });
    return { ok: false, error: failed.error };
  }
  return {
    ok: true,
    media: { mediaType: "IMAGE", mediaUrls: uploaded.map((u) => (u.ok ? u.publicUrl : "")).filter(Boolean) },
  };
}

/**
 * "Send to friends" while new chat media is private (CHAT_MEDIA_PRIVATE=all, CLAUDE.md "Private chat media" Phase 3):
 * the share's files uploaded into the private chat bucket with the chat kinds (chat-image / chat-video + its frame as
 * chat-thumb), keys only. Never the public post-* upload: that one is only made for (and used by) a feed / Circle /
 * Story / Muse post. Same normalising, resizing (EXIF dropped) and diagnostics as uploadShare.
 */
async function uploadShareForChat(share: PendingShareMedia): Promise<ChatUploadOutcome> {
  if (share.video) {
    const video = normalizeVideoFile(share.video);
    if (!video) {
      reportMediaUploadFailure({ surface: "share-target", step: "video_type", code: "invalid", file: share.video });
      return { ok: false, error: "invalid" };
    }
    const [videoResult, thumbnailResult] = await Promise.all([
      uploadFileDirect(video, "chat-video"),
      captureVideoFrameDetailed(video).then((captured) => {
        if (captured.frame) return uploadFileDirect(captured.frame, "chat-thumb");
        reportMediaUploadFailure({
          surface: "share-target",
          step: `frame_capture_${captured.reason ?? "unknown"}`,
          code: "frame_required",
          file: video,
          duration: captured.rawDuration,
        });
        return null;
      }),
    ]);
    if (!videoResult.ok) {
      reportMediaUploadFailure({ surface: "share-target", step: "video_upload", code: videoResult.error, file: video });
      return { ok: false, error: videoResult.error };
    }
    return {
      ok: true,
      media: { mediaType: "VIDEO", mediaKey: videoResult.key, mediaThumbnailKey: thumbnailResult?.ok ? thumbnailResult.key : undefined },
    };
  }
  if (share.images.length === 0) return { ok: true, media: { mediaType: "NONE" } };
  const images = share.images.map(normalizeSharedImage);
  const uploaded = await Promise.all(images.map((f) => uploadFileDirect(f, "chat-image")));
  const failedIndex = uploaded.findIndex((u) => !u.ok);
  const failed = failedIndex >= 0 ? uploaded[failedIndex] : null;
  if (failed && !failed.ok) {
    reportMediaUploadFailure({ surface: "share-target", step: "image_upload", code: failed.error, file: images[failedIndex] });
    return { ok: false, error: failed.error };
  }
  return { ok: true, media: { mediaType: "IMAGE", mediaKeys: uploaded.map((u) => (u.ok ? u.key : "")).filter(Boolean) } };
}

/**
 * Root-mounted (src/app/layout.tsx) for signed-in members only (never a guest preview session), Android and iOS —
 * the incoming half of the Share-target feature: another app's Share sheet ("Share to YuKon3t", e.g. a screenshot or
 * photos from the gallery) launches or resumes this app, the native side stashes it (Android: MainActivity's
 * handleShareIntent + ShareReceiverPlugin.java; iOS: the Share Extension writes it to the App Group container,
 * ShareReceiverPlugin.swift reads it back) and checkForPendingShare() below reads/consumes it exactly once.
 *
 * Destinations (shareTargetOptions): Story, Muse, Home Feed, a Circle channel the person may post in
 * (getShareTargetCircles; the owner/co-admin also sees private channels), or up to 5 chats (SendToChatsPicker).
 * Picking one uploads the shared media once (cached across destinations) and publishes through the same server
 * actions as everywhere else (createPost / createStory / createMuse / sendToConversations), so every check —
 * verification, membership, channel access, blocks, hidden/secret chats, size/type, moderation and the review hold —
 * applies unchanged. Picking the destination is the confirmation, as tapping "Post" is in the composer; the optional
 * caption box is the only thing edited here.
 *
 * Several photos become one album on Home or in a Circle (createPost makes one Post per photo sharing an albumId), and
 * one message per photo in a chat (chatMessagesForShare). Home posts are optimistic like the composer's: the sheet
 * closes at once and a "Posting…" card shows on Home (optimistic-posts-store.ts) until createPost answers. Circle
 * posts, Story, Muse and chats wait for the answer in the sheet, as their own composers do. createPost's new-device
 * code step needs the composer's code entry: on that answer the share is handed to the composer instead
 * (composerHandOffPath).
 *
 * A share that never carried a photo/video (the source app only sent a link — confirmed live, 2026-09-25: Instagram/
 * TikTok/etc. never attach a file to their own "More"/system-share option for any third-party app) still gets
 * Feed/Circle/Story/Muse whenever that link is a known video-embed provider (parseVideoEmbedUrl): the real player is
 * posted, moderated by the source, the trust boundary createPost's EMBED branch already established. Any other link
 * can only go to a chat.
 */
export function ShareTargetGate({
  userId,
  privateChatMedia = false,
}: {
  userId: string;
  /** The server's CHAT_MEDIA_PRIVATE is `all` and the chat bucket is set up: "Send to friends" uploads privately. */
  privateChatMedia?: boolean;
}) {
  const { t, dir, locale } = useShellText();
  // Not being let into a conversation and being blocked read the same: the send didn't go through.
  const publishError = (code: string) =>
    byCode(t.shareTarget.postErrors, code === "not_a_member" || code === "blocked" ? "send_failed" : code);
  const router = useRouter();
  const [share, setShare] = useState<PendingShareMedia | null>(null);
  const [caption, setCaption] = useState("");
  const [heldNotice, setHeldNotice] = useState<boolean | "muse">(false);
  const [view, setView] = useState<View>("root");
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [circles, setCircles] = useState<ShareCircle[] | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [videoDurationSeconds, setVideoDurationSeconds] = useState<number | null>(null);
  const uploadCacheRef = useRef<UploadedShareMedia | null>(null);
  // The private chat-bucket upload for "Send to friends" (separate from the public one above), and the server's own
  // answer after a send was refused because the switch changed since this page loaded.
  const chatUploadCacheRef = useRef<UploadedChatShareMedia | null>(null);
  const [privateChatMediaHint, setPrivateChatMediaHint] = useState<boolean | null>(null);
  const chatUploadsPrivate = privateChatMediaHint ?? privateChatMedia;

  useEffect(() => {
    const platform = Capacitor.getPlatform();
    if (platform !== "android" && platform !== "ios") return;
    let cancelled = false;
    const listeners: { remove: () => void }[] = [];

    // The native side hands a share over once. A stale-build reload (capacitor-bridge's "resume" check) landing
    // between reading it and showing this sheet would lose it, so reloads wait until the sheet (aria-modal, which
    // holds them from then on) is up.
    const check = createSerialRunner(async () => {
      const release = holdReload("work");
      try {
        const result = await checkForPendingShare();
        if (cancelled || !result) return;
        setShare(result);
        setCaption(stripLinks(result.text).slice(0, SHARE_CAPTION_MAX_CHARS));
      } finally {
        release();
      }
    });

    void check();
    import("@capacitor/app").then(({ App }) => {
      if (cancelled) return;
      const keep = (h: { remove: () => void }) => {
        if (cancelled) h.remove();
        else listeners.push(h);
      };
      App.addListener("resume", () => void check()).then(keep);
      // iOS: yukon3t://share, if iOS lets the Share Extension open the app.
      App.addListener("appUrlOpen", (event) => {
        if (isShareHandOffUrl(event.url)) void check();
      }).then(keep);
    });

    return () => {
      cancelled = true;
      for (const h of listeners) h.remove();
    };
  }, []);

  useEffect(() => {
    if (view === "friends" && conversations === null) {
      getMyConversationsForShare()
        .then((r) => setConversations(r.conversations))
        .catch(() => setConversations([]));
    }
  }, [view, conversations]);

  useEffect(() => {
    if (view === "circles" && circles === null) {
      getShareTargetCircles()
        .then((r) => setCircles(r.circles))
        .catch(() => setCircles([]));
    }
  }, [view, circles]);

  const previewUrl = useMemo(() => {
    const first = share?.images[0] ?? share?.video ?? null;
    return first ? URL.createObjectURL(first) : null;
  }, [share]);
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  // Needed up front (before anything is uploaded) to decide whether "Add to
  // your story"/"Post to Muse" even show at all — each has its own duration
  // ceiling, probed client-side since a freshly shared file's duration isn't
  // known any other way yet. close() resets it.
  useEffect(() => {
    if (!share?.video) return;
    let cancelled = false;
    probeWholeSeconds(share.video).then((d) => {
      if (!cancelled) setVideoDurationSeconds(d);
    });
    return () => {
      cancelled = true;
    };
  }, [share]);

  // Declared up here, ahead of the early return below, because the Escape
  // handler passed to useDialogFocus needs it and hooks can't come after
  // that return.
  function close() {
    setShare(null);
    setCaption("");
    setView("root");
    setConversations(null);
    setCircles(null);
    setStatus("idle");
    setErrorText(null);
    setHeldNotice(false);
    setVideoDurationSeconds(null);
    uploadCacheRef.current = null;
    chatUploadCacheRef.current = null;
  }

  const dialogRef = useDialogFocus<HTMLDivElement>(share !== null, () => {
    if (status !== "busy") close();
  });

  if (!share) return null;
  const current = share;
  const hasMedia = current.images.length > 0 || Boolean(current.video);
  // Only attempted when there's no real file — share.text alongside real
  // media is usually a caption/link the source app tacked on, not the point.
  const embedUrl = !hasMedia ? extractFirstUrl(current.text) : null;
  const embed = embedUrl ? parseVideoEmbedUrl(embedUrl) : null;
  const options = shareTargetOptions({
    imageCount: current.images.length,
    hasVideo: Boolean(current.video),
    hasEmbed: Boolean(embed),
    videoDurationSeconds,
  });
  const postCaption = caption.trim();

  // Uploads once — bouncing between destinations (open the chat list, go
  // back, pick a Circle instead) must not upload the same file twice.
  async function ensureUploaded(): Promise<UploadOutcome> {
    if (uploadCacheRef.current) return { ok: true, media: uploadCacheRef.current };
    const result = await uploadShare(current);
    if (result.ok) uploadCacheRef.current = result.media;
    return result;
  }

  // createPost's fields for this share, Home or Circle alike. An embed has no
  // upload at all: createPost's EMBED branch re-parses the link server-side.
  function postFormData(media: UploadedShareMedia | null): FormData {
    const fd = new FormData();
    fd.set("content", postCaption);
    if (embed || !media) {
      fd.set("mediaType", "EMBED");
      fd.set("embedUrl", embedUrl!);
    } else {
      fd.set("mediaType", media.mediaType);
      fd.set("mediaUrls", JSON.stringify(media.mediaUrls));
      if (media.mediaType === "VIDEO") {
        fd.set("videoUrl", media.videoUrl);
        if (media.videoThumbnailUrl) fd.set("videoThumbnailUrl", media.videoThumbnailUrl);
        if (media.videoDurationSeconds) fd.set("videoDurationSeconds", String(media.videoDurationSeconds));
      }
    }
    // One key per submission, kept by withRetry's retries: createPost answers a key it already posted with success.
    fd.set("clientRequestId", newRequestId());
    return fd;
  }

  function submitPost(fd: FormData) {
    return withRetry(() => createPost(fd), 3, 1000, false, (err) => !looksLikeStaleServerActionError(err));
  }

  // The composer takes over for the new-device code step, with the caption the person typed (an embed keeps its link).
  function handOffToComposer(target: Parameters<typeof composerHandOffPath>[0]) {
    setPendingShareMedia({ ...current, text: embed ? current.text : postCaption || null });
    close();
    router.push(composerHandOffPath(target));
  }

  // Optimistic, like the composer's Home post: the sheet closes now and the
  // "Posting…" card on Home reports the outcome.
  function publishToFeed() {
    const localId = newRequestId();
    const cached = uploadCacheRef.current;
    const previewFile = current.images[0] ?? current.video ?? null;
    addOptimisticPost({
      localId,
      content: postCaption,
      previewUrl: previewFile ? URL.createObjectURL(previewFile) : null,
      previewKind: current.images[0] ? "image" : current.video ? "video" : "none",
      authorName: t.common.you,
      authorAvatarUrl: null,
      createdAt: new Date(),
      status: "sending",
    });
    close();
    router.push("/home");

    void (async () => {
      let media: UploadedShareMedia | null = null;
      if (!embed) {
        const uploaded = cached ? ({ ok: true, media: cached } as const) : await uploadShare(current);
        if (!uploaded.ok) {
          markOptimisticPostError(localId, byCode(t.shareTarget.uploadErrors, uploaded.error));
          return;
        }
        media = uploaded.media;
      }
      let result;
      try {
        result = await submitPost(postFormData(media));
      } catch (err) {
        markOptimisticPostError(
          localId,
          looksLikeStaleServerActionError(err) ? t.shareTarget.uploadErrors.stale_deployment : publishError("network"),
        );
        return;
      }
      if (result.error === "device_verification_required") {
        removeOptimisticPost(localId);
        setPendingShareMedia({ ...current, text: embed ? current.text : postCaption || null });
        router.push(composerHandOffPath({ kind: "feed", userId }));
        return;
      }
      if (result.error) {
        markOptimisticPostError(localId, publishError(result.error));
        return;
      }
      if ("held" in result && result.held) markOptimisticPostHeld(localId, t.shareTarget.postHeld);
      else removeOptimisticPost(localId);
      router.refresh();
    })();
  }

  async function publishToCircle(circle: ShareCircle, channel: ShareChannel) {
    setStatus("busy");
    setErrorText(null);
    let media: UploadedShareMedia | null = null;
    if (!embed) {
      const uploaded = await ensureUploaded();
      if (!uploaded.ok) {
        setStatus("error");
        setErrorText(byCode(t.shareTarget.uploadErrors, uploaded.error));
        return;
      }
      media = uploaded.media;
    }
    const fd = postFormData(media);
    fd.set("circleId", circle.id);
    fd.set("channelId", channel.id);
    let result;
    try {
      result = await submitPost(fd);
    } catch (err) {
      setStatus("error");
      setErrorText(
        looksLikeStaleServerActionError(err) ? t.shareTarget.uploadErrors.stale_deployment : publishError("network"),
      );
      return;
    }
    if (result.error === "device_verification_required") {
      handOffToComposer({ kind: "circle", circleSlug: circle.slug, channelSlug: channel.slug });
      return;
    }
    if (result.error) {
      setStatus("error");
      setErrorText(publishError(result.error));
      return;
    }
    if ("held" in result && result.held) {
      // Stored but hidden until an admin reviews it: say so, and leave it on screen long enough to read.
      setHeldNotice(true);
      setStatus("done");
      router.refresh();
      setTimeout(close, 6000);
      return;
    }
    setStatus("done");
    router.push(composerHandOffPath({ kind: "circle", circleSlug: circle.slug, channelSlug: channel.slug }));
    router.refresh();
    setTimeout(close, 500);
  }

  // The share to every ticked chat at once. Photos go one message each (a message carries one file), the caption with
  // the first; a share without a file sends its text as is (links kept: a link is normal in a DM). The picker shows
  // the outcome; the gate only stays "busy" meanwhile so the dialog can't be dismissed mid-upload.
  // While new chat media is private (chatUploadsPrivate) the files are uploaded again, privately, for the chats
  // (uploadShareForChat), never the public post upload.
  async function ensureChatUploaded(): Promise<ChatUploadOutcome> {
    if (chatUploadCacheRef.current) return { ok: true, media: chatUploadCacheRef.current };
    const result = await uploadShareForChat(current);
    if (result.ok) chatUploadCacheRef.current = result.media;
    return result;
  }

  async function sendToFriends(conversationIds: string[]): Promise<SendToChatsOutcome> {
    setStatus("busy");
    setErrorText(null);
    try {
      const text = hasMedia ? postCaption : (current.text ?? "");
      let messages;
      if (chatUploadsPrivate) {
        const uploaded = await ensureChatUploaded();
        if (!uploaded.ok) {
          return { error: "upload", message: byCode(t.shareTarget.uploadErrors, uploaded.error) };
        }
        messages = chatMessagesForPrivateShare(uploaded.media, text);
      } else {
        const uploaded = await ensureUploaded();
        if (!uploaded.ok) {
          return { error: "upload", message: byCode(t.shareTarget.uploadErrors, uploaded.error) };
        }
        messages = chatMessagesForShare(uploaded.media, text);
      }
      const outcomes: ChatSendOutcome[] = [];
      for (const message of messages) {
        const fd = new FormData();
        for (const id of conversationIds) fd.append("conversationIds", id);
        fd.set("content", message.content);
        fd.set("mediaType", message.mediaType);
        if (message.mediaUrl) fd.set("mediaUrl", message.mediaUrl);
        if (message.mediaThumbnailUrl) fd.set("mediaThumbnailUrl", message.mediaThumbnailUrl);
        if (message.mediaKey) fd.set("mediaKey", message.mediaKey);
        if (message.mediaThumbnailKey) fd.set("mediaThumbnailKey", message.mediaThumbnailKey);
        const result = await sendToConversations(fd);
        if (result.error === "mode_changed" && "privateMedia" in result) {
          // The switch changed since this page loaded and the server deleted this upload: the next tap uploads the
          // way the server now asks for (the picker shows its generic "couldn't send" meanwhile).
          setPrivateChatMediaHint(result.privateMedia);
          chatUploadCacheRef.current = null;
          uploadCacheRef.current = null;
        }
        if (result.error) {
          // Content-level refusals keep this sheet's own wording; "unavailable"/"rate_limited" are the picker's.
          const own = result.error === "moderation" || result.error === "too_large";
          outcomes.push({ error: result.error, message: own ? publishError(result.error) : undefined });
          break;
        }
        outcomes.push({ sent: result.sent, failed: result.failed });
      }
      return combineChatSendOutcomes(outcomes, conversationIds.length);
    } finally {
      setStatus("idle");
    }
  }

  function afterSentToFriends({ sent, failed, conversationIds }: { sent: number; failed: number; conversationIds: string[] }) {
    if (failed > 0) return;
    // One chat: open it, as sending to a single friend always did. Several: the "Sent to N chats" line, then close.
    if (sent === 1 && conversationIds.length === 1) {
      router.push(`/messages/${conversationIds[0]}`);
      setTimeout(close, 500);
      return;
    }
    setTimeout(close, 1200);
  }

  async function addToStory() {
    setStatus("busy");
    setErrorText(null);
    const fd = new FormData();
    if (embed) {
      fd.set("mediaType", "EMBED");
      fd.set("embedUrl", embedUrl!);
    } else {
      const uploaded = await ensureUploaded();
      if (!uploaded.ok) {
        setStatus("error");
        setErrorText(byCode(t.shareTarget.uploadErrors, uploaded.error));
        return;
      }
      if (uploaded.media.mediaType === "NONE") {
        setStatus("error");
        setErrorText(t.shareTarget.storyNeedsMedia);
        return;
      }
      fd.set("mediaType", uploaded.media.mediaType);
      fd.set("mediaUrl", uploaded.media.mediaType === "VIDEO" ? uploaded.media.videoUrl : uploaded.media.mediaUrls[0]);
      if (uploaded.media.mediaType === "VIDEO" && uploaded.media.videoThumbnailUrl) {
        fd.set("mediaThumbnailUrl", uploaded.media.videoThumbnailUrl);
      }
      // The video's length, when known: a later repost of this Story to Feed or Muse routes its video check on it.
      if (uploaded.media.mediaType === "VIDEO" && uploaded.media.videoDurationSeconds) {
        fd.set("videoDurationSeconds", String(uploaded.media.videoDurationSeconds));
      }
    }
    // storySchema caps captions at 200 chars: cut rather than fail the whole story with a generic "invalid".
    if (postCaption) fd.set("caption", postCaption.slice(0, STORY_CAPTION_MAX_CHARS));
    const result = await createStory(fd);
    if (result.error) {
      reportMediaUploadFailure({ surface: "share-target", step: "create_story", code: result.error, file: current.video ?? current.images[0] ?? null });
      setStatus("error");
      setErrorText(publishError(result.error));
      return;
    }
    if ("held" in result && result.held) {
      // Stored but hidden until an admin reviews it: say so, and leave it on screen long enough to read.
      setHeldNotice(true);
      setStatus("done");
      router.refresh();
      setTimeout(close, 6000);
      return;
    }
    setStatus("done");
    router.push("/home");
    router.refresh();
    setTimeout(close, 500);
  }

  async function postToMuse() {
    setStatus("busy");
    setErrorText(null);
    const fd = new FormData();
    if (embed) {
      fd.set("mediaType", "EMBED");
      fd.set("embedUrl", embedUrl!);
    } else {
      const uploaded = await ensureUploaded();
      if (!uploaded.ok) {
        setStatus("error");
        setErrorText(byCode(t.shareTarget.uploadErrors, uploaded.error));
        return;
      }
      if (uploaded.media.mediaType !== "VIDEO") {
        setStatus("error");
        setErrorText(t.shareTarget.museNeedsVideo);
        return;
      }
      fd.set("videoUrl", uploaded.media.videoUrl);
      if (uploaded.media.videoThumbnailUrl) fd.set("videoThumbnailUrl", uploaded.media.videoThumbnailUrl);
      if (uploaded.media.videoDurationSeconds) fd.set("videoDurationSeconds", String(uploaded.media.videoDurationSeconds));
    }
    if (postCaption) fd.set("caption", postCaption);
    const result = await createMuse(fd);
    if (result.error) {
      setStatus("error");
      setErrorText(publishError(result.error));
      return;
    }
    if ("held" in result && result.held) {
      // Stored FLAGGED, hidden until reviewed: say so, and leave it on screen long enough to read.
      setHeldNotice("muse");
      setStatus("done");
      router.refresh();
      setTimeout(close, 6000);
      return;
    }
    setStatus("done");
    router.push("/muse");
    router.refresh();
    setTimeout(close, 500);
  }

  const busy = status === "busy";
  // Only truly "link only, nothing this app can do with it" when there's no
  // real media AND the link isn't a recognized embeddable provider either.
  const linkOnly = !hasMedia && !embed && Boolean(current.text);
  const title = view === "root" ? t.shareTarget.title : view === "friends" ? t.shareTarget.sendToFriend : t.shareTarget.chooseCircle;
  const optionClass =
    "flex w-full items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-line/60 disabled:opacity-50";
  const backButton = (
    <button
      type="button"
      onClick={() => setView("root")}
      disabled={busy}
      className="mt-3 text-xs text-foreground-soft hover:text-accent disabled:opacity-50"
    >
      {`${dir === "rtl" ? "→" : "←"} ${t.shareTarget.back}`}
    </button>
  );

  return (
    <div
      ref={dialogRef}
      className="animate-modal-backdrop-in fixed inset-0 z-[var(--z-blocking)] flex items-start justify-center overflow-y-auto overscroll-contain bg-black/60 p-4 outline-none"
      onClick={busy ? undefined : close}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      tabIndex={-1}
    >
      <div
        className="animate-modal-panel-in my-auto w-full max-w-sm rounded-xl bg-surface p-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">{title}</h2>
          {!busy && (
            <button type="button" onClick={close} aria-label={t.common.close} className="text-foreground-soft hover:text-danger">
              <X size={18} />
            </button>
          )}
        </div>

        {previewUrl &&
          (current.video ? (
            <video src={previewUrl} className="mt-3 max-h-48 w-full rounded-lg bg-black object-contain" controls />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- a transient blob: URL, not a real asset next/image can optimize
            <img src={previewUrl} alt="" className="mt-3 max-h-48 w-full rounded-lg object-contain" />
          ))}
        {!current.video && current.images.length > 1 && (
          <p className="mt-2 text-xs text-foreground-soft">
            {format(t.shareTarget.albumNote, { count: current.images.length })}
          </p>
        )}
        {/* No File object exists for an embed — nothing to build a previewUrl
            from — so this is its own notice instead. */}
        {embed && (
          <p className="mt-3 rounded-lg bg-background px-3 py-2 text-xs text-foreground-soft">
            {EMBED_PROVIDER_LABEL[embed.provider]
              ? format(t.shareTarget.embedDetected, { provider: EMBED_PROVIDER_LABEL[embed.provider] })
              : t.shareTarget.embedDetectedOther}
          </p>
        )}

        {linkOnly && (
          <p className="mt-3 rounded-lg bg-background px-3 py-2 text-xs text-foreground-soft">
            {t.shareTarget.linkOnly}
          </p>
        )}
        {current.skipped > 0 && (
          <p role="alert" className="mt-3 rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">
            {plural(locale, t.shareTarget.skipped, current.skipped)}
          </p>
        )}

        {view === "root" && options.feed && (
          <textarea
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            maxLength={SHARE_CAPTION_MAX_CHARS}
            disabled={busy}
            rows={2}
            dir="auto"
            aria-label={t.shareTarget.caption}
            placeholder={t.shareTarget.caption}
            className="mt-3 w-full resize-none rounded-lg border border-line bg-background px-3 py-2 text-sm outline-none focus:border-accent disabled:opacity-50"
          />
        )}

        {errorText && <p role="alert" className="mt-3 text-xs text-danger">{errorText}</p>}
        {status === "busy" && <p className="mt-3 text-xs text-foreground-soft">{t.shareTarget.posting}</p>}
        {status === "done" &&
          (heldNotice ? (
            <p role="status" className="mt-3 text-xs text-foreground-soft">{heldNotice === "muse" ? t.shareTarget.museHeld : t.shareTarget.postHeld}</p>
          ) : (
            <p role="status" className="mt-3 text-xs text-success">{t.shareTarget.posted}</p>
          ))}

        {view === "root" && (
          <div className="mt-3 space-y-1">
            {options.story && (
              <button type="button" onClick={addToStory} disabled={busy} className={optionClass}>
                <CirclePlus size={16} />
                {t.shareTarget.toStory}
              </button>
            )}
            {options.muse && (
              <button type="button" onClick={postToMuse} disabled={busy} className={optionClass}>
                <Clapperboard size={16} />
                {t.shareTarget.toMuse}
              </button>
            )}
            {options.feed && (
              <button type="button" onClick={publishToFeed} disabled={busy} className={optionClass}>
                <SquarePen size={16} />
                {t.shareTarget.toFeed}
              </button>
            )}
            {options.circle && (
              <button type="button" onClick={() => setView("circles")} disabled={busy} className={optionClass}>
                <Users size={16} />
                {t.shareTarget.toCircle}
              </button>
            )}
            <button type="button" onClick={() => setView("friends")} disabled={busy} className={optionClass}>
              <Send size={16} />
              {t.shareTarget.sendToFriend}
            </button>
          </div>
        )}

        {view === "circles" && (
          <>
            {circles === null ? (
              <p className="mt-3 px-2 text-sm text-foreground-soft">{t.common.loading}</p>
            ) : circles.length === 0 ? (
              <p className="mt-3 px-2 text-sm text-foreground-soft">{t.shareTarget.noCircles}</p>
            ) : (
              <ul className="mt-3 max-h-80 space-y-3 overflow-y-auto">
                {circles.map((circle) => (
                  <li key={circle.id}>
                    <div className="flex items-center gap-2 px-2 text-sm font-medium">
                      <span dir="auto" className="min-w-0 flex-1 truncate">
                        {circle.parentName ? `${circle.parentName} › ${circle.name}` : circle.name}
                      </span>
                      {circle.role !== "member" && (
                        <span className="shrink-0 rounded-full bg-accent/10 px-2 py-0.5 text-[11px] text-accent">
                          {circle.role === "owner" ? t.shareTarget.circleOwner : t.shareTarget.circleCoAdmin}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 space-y-0.5">
                      {circle.channels.map((channel) => (
                        <button
                          key={channel.id}
                          type="button"
                          onClick={() => publishToCircle(circle, channel)}
                          disabled={busy || status === "done"}
                          className="flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-sm hover:bg-line/60 disabled:opacity-50"
                        >
                          {channel.isPrivate ? <Lock size={14} aria-hidden /> : <Hash size={14} aria-hidden />}
                          <span dir="auto" className="min-w-0 truncate">{channel.name}</span>
                          {channel.isPrivate && <span className="sr-only">{t.shareTarget.privateChannel}</span>}
                        </button>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {backButton}
          </>
        )}

        {view === "friends" && (
          <>
            <SendToChatsPicker
              items={conversations}
              getKey={(c) => c.id}
              getName={(c) => c.label}
              getUsername={(c) => c.username}
              getAvatarUrl={(c) => c.avatarUrl}
              loading={<li className="px-2 py-1 text-sm text-foreground-soft">{t.common.loading}</li>}
              texts={{ search: t.shareTarget.searchFriends, clear: t.shareTarget.clearSearch, noMatch: t.shareTarget.noFriendMatch, empty: t.shareTarget.noConversations }}
              onSend={sendToFriends}
              onSent={afterSentToFriends}
            />
            {backButton}
          </>
        )}
      </div>
    </div>
  );
}
