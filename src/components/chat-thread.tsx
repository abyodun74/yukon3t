"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useTransition, type ClipboardEvent, type PointerEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Camera, Check, CheckCheck, Circle, Clock, Eye, Forward, ImagePlus, Languages, Mic, MoreHorizontal, Play, Reply, RotateCcw, Send, ShoppingCart, Upload, Video, X } from "lucide-react";
import {
  sendMessage,
  getConversationMessages,
  deleteMessageForMe,
  deleteMessageForEveryone,
  editMessage,
  toggleMessageReaction,
  suggestCorrection,
  removeCorrection,
} from "@/app/actions/messages";
import { EmojiPickerButton } from "@/components/emoji-picker-button";
import { GifPickerButton } from "@/components/gif-picker-button";
import { GiftChatCard } from "@/components/gift-chat-card";
import { SendGiftButton } from "@/components/profile-gifts";
import { GiftOccasionChip } from "@/components/gift-occasion-chip";
import { EmojiTypeSuggestions } from "@/components/emoji-type-suggestions";
import { ReactionBar } from "@/components/reaction-bar";
import { summarizeReactionRows } from "@/lib/reactions";
import { AudioRecorderModal } from "@/components/audio-recorder-modal";
import type { RecordingInfo } from "@/lib/use-audio-recorder";
import { VideoRecorderModal } from "@/components/video-recorder-modal";
import { MediaPickerButton } from "@/components/media-picker-button";
import { DictationRecorder, dictationErrorMessage } from "@/components/dictation-recorder";
import { UserLink } from "@/components/user-link";
import { useOriginalVideoSave } from "@/lib/use-original-video-save";
import { useChatMediaSource } from "@/lib/use-chat-media-source";
import { Lightbox } from "@/components/lightbox";
import { ChatMediaDownloadButton } from "@/components/chat-media-download-button";
import { chatMediaDownloadOffered } from "@/lib/chat-media-download";
import { composerUsesPrivateMedia, type ChatMediaPrivateScope } from "@/lib/chat-media-flag";
import { StoryViewer, type StoryData } from "@/components/story-viewer";
import { PageMediaHold } from "@/components/page-media-hold";
import { getStory } from "@/app/actions/stories";
import type { EmbedProvider } from "@/lib/video-embed";
import { uploadFileDirect, uploadVideoWithThumb, uploadViewOnceMedia, resizeImageFile } from "@/lib/upload-client";
import { useEagerUploads } from "@/lib/use-eager-uploads";
import { sendViewOnceMessage } from "@/app/actions/view-once";
import { ViewOnceViewer } from "@/components/view-once-viewer";
import { VIEW_ONCE_MAX_VIDEO_BYTES, viewOnceLabel, viewOnceState } from "@/lib/view-once";
import { hapticSelection } from "@/lib/haptics";
import { consumePendingShareMedia, subscribePendingShareMedia } from "@/lib/share-target-store";
import { isEmojiOnly, QUICK_REACTIONS } from "@/lib/emoji";
import { cn } from "@/lib/utils";
import { linkifyText } from "@/lib/linkify";
import { useRealtimeEvent } from "@/lib/realtime-client";
import { useSecretChat } from "@/lib/e2ee/use-secret-chat";
import { SecretChatBar } from "@/components/secret-chat-bar";
import { ReportModal } from "@/components/report-form";
import { E2EE_MAX_PLAINTEXT_BYTES, isEncryptedContent } from "@/lib/e2ee/constants";
import { utf8ByteLength } from "@/lib/e2ee/crypto";
import { REALTIME_CHANNELS } from "@/lib/realtime-channels";
import { formatClockTime, formatDateTime, formatDaySeparator } from "@/lib/format-date";
import { markNativePickerInactive, openFilePicker } from "@/lib/native-picker-activity";
import { getDraft, setDraft } from "@/lib/message-draft-storage";
import { useReloadHold } from "@/lib/stale-build-client";
import { RELOAD_DRAFT_KEPT } from "@/lib/reload-draft-stash";
import { announce } from "@/lib/announce";
import { hiddenUnlockPath } from "@/lib/hidden-chats-rules";
import { useMessagesText } from "@/components/messages-text";
import { useUiText } from "@/components/ui-text";
import { useContentTranslation } from "@/components/content-translation";
import { ForwardMessageSheet } from "@/components/forward-message-sheet";
import { ShoppingListSheet, emptyShoppingListDraft, type ShoppingListDraft } from "@/components/shopping-list-sheet";
import { ChecklistBubble } from "@/components/checklist-bubble";
import { LostInTranslationCard, LostInTranslationSheet } from "@/components/lost-in-translation";
import { useLostInTranslationText } from "@/components/lost-in-translation-text";
import { startLostInTranslation } from "@/app/actions/lost-in-translation";
import type { LitCardData } from "@/lib/lost-in-translation";
import {
  checklistFallbackText,
  formatShoppingList,
  normalizeChecklistInput,
  type ChecklistData,
} from "@/lib/shopping-list";
import { canOfferForward } from "@/lib/message-forward";
import type { messagesEn } from "@/lib/i18n/en/messages";
import { byCode, format, type Locale } from "@/lib/i18n/locales";
import { clearDeliveredPushesFor } from "@/lib/delivered-push-clear";
import {
  formatRecordingClock,
  isAccidentalRecording,
  newOutboxItem,
  outboxFailureFor,
  outboxReducer,
  type OutboxAction,
  type OutboxFailure,
  type OutboxItem,
  type OutboxKind,
} from "@/lib/chat-media-outbox";

// Kept in sync with storage.ts's MAX_AUDIO_NOTE_SECONDS/MAX_VIDEO_NOTE_SECONDS
// and MEDIA_LIMITS — duplicated locally rather than imported, since
// storage.ts pulls in the server-only @aws-sdk/client-s3 SDK and can't be
// bundled into a "use client" component (same pattern post-composer.tsx
// already uses for its own MAX_VIDEO_SECONDS).
const MAX_AUDIO_NOTE_SECONDS = 60;
const MAX_VIDEO_NOTE_SECONDS = 30;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
// Kept in sync with storage.ts's MAX_VIDEO_BYTES — duplicated locally for the
// same reason as post-composer.tsx's MAX_VIDEO_BYTES.
const MAX_VIDEO_UPLOAD_BYTES = 2048 * 1024 * 1024;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime"];

type ThreadText = typeof messagesEn.thread;

function viewOnceErrorMessage(t: ThreadText, code: string) {
  switch (code) {
    case "unavailable":
    case "not_supported":
    case "too_large":
    case "invalid_type":
    case "frame_required":
    case "moderation":
    case "moderation_unavailable":
      return t.viewOnceErrors[code];
    case "blocked":
      return t.errors.blocked;
    case "hidden_locked":
      // A hidden chat's PIN unlock ran out while the thread was open.
      return t.errors.hiddenLocked;
    case "rate_limited":
      return t.errors.rateLimited;
    case "network":
    case "stale_deployment":
      return t.errors.network;
    default:
      return t.errors.send;
  }
}

type MessageMediaType = "NONE" | "AUDIO" | "VIDEO" | "IMAGE" | "GIF";

type MessageData = {
  id: string;
  senderId: string;
  content: string;
  mediaType: MessageMediaType;
  // What the bubble loads (src/lib/chat-media-client-message.ts): `/api/chat-media/<id>/m` for a photo, video or voice
  // note (the route checks the viewer on every load), the Giphy URL for a GIF, a `blob:` preview while sending, else
  // null. Never a storage URL or key: the server strips those before a message reaches the browser.
  mediaSrc: string | null;
  // A video's still frame, `/api/chat-media/<id>/t`, else null.
  posterSrc: string | null;
  moderationStatus: "PUBLISHED" | "FLAGGED" | "REMOVED";
  deliveredAt: Date | null;
  readAt: Date | null;
  deletedForEveryoneAt: Date | null;
  editedAt: Date | null;
  createdAt: Date;
  reactions: { emoji: string; userId: string }[];
  corrections: CorrectionData[];
  // Only set for a message referencing a story — either a reply
  // (replyToStory) or a forward (shareStoryToConversations), distinguished
  // by isForwardedStory below — null once the story itself has expired and
  // been swept by the cron.
  story: {
    id: string;
    mediaType: "IMAGE" | "VIDEO" | "EMBED";
    // Nullable only for EMBED — see StoryMediaType's own doc comment.
    mediaUrl: string | null;
    mediaThumbnailUrl: string | null;
    embedProvider: EmbedProvider | null;
    embedId: string | null;
    caption: string | null;
  } | null;
  isForwardedStory: boolean;
  // Forwarded from another chat (forwardMessage): shows a small "Forwarded" label, nothing about where it came from.
  forwarded: boolean;
  // A digital gift sent from this chat (src/lib/gifts.ts): the bubble shows its card (GiftChatCard).
  giftSendId?: string | null;
  // A shared checklist (the composer's "Shopping list", src/lib/shopping-list.ts): the bubble shows ChecklistBubble
  // instead of `content`, which is only its one-line stand-in for previews.
  checklist?: ChecklistData | null;
  // A Lost in Translation game card (src/lib/lost-in-translation.ts): the bubble shows LostInTranslationCard instead of
  // `content`, which is only its one-line stand-in for previews.
  lostInTranslationGame?: LitCardData | null;
  // A "for your eyes only" photo/video: mediaSrc is always null (the file is in the private bucket and is fetched
  // once, through ViewOnceViewer), mediaType says which it is, and these say what the chip shows.
  viewOnce: boolean;
  viewOnceOpenedAt: Date | null;
  viewOnceExpiresAt: Date | null;
  // View-only (never from the server): set by ChatThread's viewOf() on a message whose stored body was
  // ciphertext, so the bubble can hide corrections and attach the decrypted text to a report.
  wasEncrypted?: boolean;
  // Set when this message is a swipe-to-reply quote of an earlier message
  // in the same thread — null once that message ages out or the reply
  // reference itself was never set.
  replyTo: {
    id: string;
    content: string;
    mediaType: MessageMediaType;
    deletedForEveryoneAt: Date | null;
    sender: { id: string; name: string | null };
  } | null;
};

type CorrectionData = {
  id: string;
  authorId: string;
  correctedText: string;
  author: { name: string | null };
};

type MemberData = {
  userId: string;
  name: string;
  username?: string | null;
  avatarUrl?: string | null;
  lastReadAt: Date | null;
};

const SEEN_BY_NAME_LIMIT = 3;

function seenByLabel(names: string[], t: ThreadText["receipts"], separator: string) {
  if (names.length === 0) return t.sent;
  const shown = names.slice(0, SEEN_BY_NAME_LIMIT).join(separator);
  const rest = names.length - SEEN_BY_NAME_LIMIT;
  return rest > 0 ? format(t.seenByMore, { names: shown, rest }) : format(t.seenBy, { names: shown });
}

// Client-generated ids for a message optimistically appended before the
// server confirms it (see buildOptimisticMessage/handleSend below) — never
// collide with a real cuid, so `.startsWith` alone reliably tells the two
// apart everywhere a bubble needs to render differently while "sending".
const OPTIMISTIC_ID_PREFIX = "optimistic-";

function isSendingMessage(message: MessageData): boolean {
  return message.id.startsWith(OPTIMISTIC_ID_PREFIX);
}

function ReceiptIcon({ message }: { message: MessageData }) {
  const t = useMessagesText().t.thread.receipts;
  if (isSendingMessage(message)) {
    return <Clock size={12} role="img" aria-label={t.sending} className="text-accent-ink/70" />;
  }
  if (message.readAt) {
    return <CheckCheck size={13} role="img" aria-label={t.read} className="text-sky-400" />;
  }
  if (message.deliveredAt) {
    return <CheckCheck size={13} role="img" aria-label={t.delivered} className="text-accent-ink/70" />;
  }
  return <Check size={13} role="img" aria-label={t.sent} className="text-accent-ink/70" />;
}

function formatTime(date: Date, locale: Locale) {
  return formatClockTime(date, locale);
}

/** One-line summary of a quoted message for the reply preview — shared by the composer bar and the in-bubble quote. */
function replyPreviewText(
  target: {
    content: string;
    mediaType: MessageMediaType;
    deletedForEveryoneAt: Date | null;
  },
  t: ThreadText["bubble"],
) {
  if (target.deletedForEveryoneAt) return t.quoteDeleted;
  if (target.mediaType === "IMAGE") return t.photo;
  if (target.mediaType === "VIDEO") return t.video;
  if (target.mediaType === "AUDIO") return t.voiceNote;
  if (target.mediaType === "GIF") return t.gif;
  return target.content;
}

// How far a bubble must be dragged (rightwards; leftwards where the page reads right to left) before releasing counts as
// "reply" rather than an aborted swipe — matches the common WhatsApp/
// Telegram threshold closely enough to feel familiar.
const SWIPE_REPLY_THRESHOLD_PX = 56;
// Drag is clamped past the threshold so the bubble can't be flung
// arbitrarily far off its row while the finger/pointer is still down.
const SWIPE_MAX_DRAG_PX = 80;
// Matches the menu's own w-40 (10rem) — used to check available viewport
// space before deciding which side it should open on. Read from the real
// root font size rather than assuming 16px: the root follows the iOS text
// size setting (src/lib/text-scale.ts), and the menu grows with it.
const MESSAGE_MENU_WIDTH_REM = 10;
function messageMenuWidthPx(): number {
  const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize);
  return MESSAGE_MENU_WIDTH_REM * (Number.isFinite(rootPx) && rootPx > 0 ? rootPx : 16);
}

function CorrectionList({
  corrections,
  currentUserId,
  mine,
  onRemove,
}: {
  corrections: CorrectionData[];
  currentUserId: string;
  mine: boolean;
  onRemove: (correctionId: string) => void;
}) {
  const { t: messages } = useMessagesText();
  const t = messages.thread.bubble;
  if (corrections.length === 0) return null;

  return (
    <div className={cn("mt-1 flex flex-col gap-1", mine ? "items-end" : "items-start")}>
      {corrections.map((c) => (
        <div
          key={c.id}
          // Same reasoning as the message bubble itself (see its own
          // ph-no-capture comment) — a suggested correction is private DM
          // content too, rendered as a sibling of the bubble div rather
          // than inside it, so it needs its own exclusion from PostHog
          // session replay rather than inheriting the bubble's.
          className="ph-no-capture max-w-[min(calc(100vw-7.5rem),26rem)] rounded-lg border border-line bg-surface px-2 py-1 text-xs"
        >
          <div className="flex items-center gap-2">
            <span className="font-medium text-foreground-soft">
              {format(t.suggestedBy, { name: c.author.name ?? messages.fallback.someone })}
            </span>
            {c.authorId === currentUserId && (
              <button
                type="button"
                onClick={() => onRemove(c.id)}
                aria-label={t.removeCorrection}
                className="ms-auto text-foreground-soft hover:text-danger"
              >
                <X size={11} />
              </button>
            )}
          </div>
          <p dir="auto" className="mt-0.5 whitespace-pre-wrap break-words">{c.correctedText}</p>
        </div>
      ))}
    </div>
  );
}

/** Stands in for the media of a view-once message — the bubble never has the photo or video itself. */
function ViewOnceChip({
  message,
  mine,
  sending,
  onOpen,
}: {
  message: MessageData;
  mine: boolean;
  sending: boolean;
  onOpen: () => void;
}) {
  // Read once per mount: the only thing the clock decides here is "expired", 14 days out.
  const [now] = useState(() => Date.now());
  const mediaType = message.mediaType === "VIDEO" ? "VIDEO" : "IMAGE";
  const { locale, t: messages } = useMessagesText();
  const state = viewOnceState({ ...message, mine, sending }, now);
  const label = viewOnceLabel(state, mediaType, messages.thread.viewOnce.chip);

  if (state === "available") {
    return (
      <button
        type="button"
        onClick={onOpen}
        className="flex items-center gap-1.5 rounded-full bg-black/5 px-3 py-1.5 text-sm font-medium hover:bg-black/10"
      >
        <Eye size={15} aria-hidden className="shrink-0 text-accent" />
        {label}
      </button>
    );
  }
  return (
    <p className={cn("flex items-center gap-1.5 italic rtl:not-italic", mine ? "text-accent-ink/80" : "text-foreground-soft")}>
      <Eye size={15} aria-hidden className="shrink-0" />
      <span>
        {label}
        {mine && state === "opened" && message.viewOnceOpenedAt && (
          <span suppressHydrationWarning> · {formatTime(message.viewOnceOpenedAt, locale)}</span>
        )}
      </span>
    </p>
  );
}

/**
 * A video message. Its native controls offer their own download, and the bubble its Download button, only once the
 * server says the original file may be saved (POST /api/video-save, batched): never for a copy of a Muse's video (a
 * Muse sent with "Send to a friend", forwarded on), which leaves the app only as the Muse's branded copy, and never
 * where the bubble doesn't offer downloads at all (`downloadOffered`: chatMediaDownloadOffered, e.g. a secret chat).
 * Until then, and on any failure, neither. The Download button asks the server again on every tap.
 */
function ChatVideo({
  messageId,
  src,
  poster,
  label,
  downloadOffered,
  onHiddenLocked,
}: {
  messageId: string;
  src: string;
  poster?: string;
  label: string;
  downloadOffered: boolean;
  onHiddenLocked: () => void;
}) {
  const serverAllowed = useOriginalVideoSave(downloadOffered ? { kind: "message", id: messageId } : null);
  const saveAllowed = downloadOffered && serverAllowed;
  // A /api/chat-media/ path plays through a fetched, re-minted link (src/lib/use-chat-media-source.ts); the poster is a
  // plain same-origin image load through the route.
  const videoRef = useRef<HTMLVideoElement>(null);
  const playable = useChatMediaSource(src, videoRef);
  return (
    <div className="relative">
      <video
        ref={videoRef}
        controls
        controlsList={saveAllowed ? undefined : "nodownload"}
        onContextMenu={saveAllowed ? undefined : (e) => e.preventDefault()}
        preload="metadata"
        poster={poster}
        aria-label={label}
        className="max-h-72 w-full rounded-lg bg-black"
        src={playable.src}
        onError={playable.onError}
      />
      {saveAllowed && (
        <ChatMediaDownloadButton messageId={messageId} kind="video" variant="bubble" onHiddenLocked={onHiddenLocked} />
      )}
    </div>
  );
}

/** A voice note: like ChatVideo, a /api/chat-media/ path plays through a fetched, re-minted link. */
function ChatAudio({ src, label }: { src: string; label: string }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const playable = useChatMediaSource(src, audioRef);
  return (
    <audio
      ref={audioRef}
      controls
      preload="metadata"
      aria-label={label}
      className="h-10 w-56 max-w-full"
      src={playable.src}
      onError={playable.onError}
    />
  );
}

// Memoised: ChatThread re-renders on every composer keystroke, and every prop it passes here is kept stable (see
// shownMessages and the useCallback handlers there), so a bubble re-renders only when its own message changes.
const MessageBubble = memo(function MessageBubble({
  message,
  mine,
  currentUserId,
  sender,
  seenByNames,
  onDeleted,
  onEdited,
  onReacted,
  onCorrected,
  onReply,
  onForward,
  onViewOnceOpened,
  onHiddenLocked,
  secretActive,
  encryptForEdit,
  giftsEnabled = false,
  onOpenGame,
  conversationId,
}: {
  message: MessageData;
  mine: boolean;
  currentUserId: string;
  /** Group chats only: the sender, shown above the bubble for non-own messages not grouped with the previous one. */
  sender?: MemberData;
  /** Group chats only: passed for the sender's own most recent message, to render "Seen by ..." in place of the DM checkmark. */
  seenByNames?: string[];
  onDeleted: (messageId: string, mode: "me" | "everyone") => void;
  onEdited: (message: MessageData) => void;
  onReacted: (messageId: string, reactions: { emoji: string; userId: string }[]) => void;
  onCorrected: (messageId: string, corrections: CorrectionData[]) => void;
  onReply: (message: MessageData) => void;
  /** Opens the thread's Forward sheet for this message. */
  onForward: (message: MessageData) => void;
  /** The recipient's one open of a view-once message was claimed on the server. */
  onViewOnceOpened: (messageId: string) => void;
  /** A checklist change was refused because this hidden chat's PIN unlock ran out: off to the PIN prompt. */
  onHiddenLocked: () => void;
  /** This is a secret (end-to-end encrypted) chat: edits must be encrypted, and corrections aren't offered. */
  secretActive: boolean;
  encryptForEdit: (text: string) => Promise<string>;
  /** Digital gifts are on for the viewer (giftsEnabledFor): a gift message shows its card. */
  giftsEnabled?: boolean;
  /** Opens the thread's Lost in Translation sheet on this card's game. */
  onOpenGame: (gameId: string) => void;
  /** This chat (a game card's level celebration is remembered per chat). */
  conversationId: string;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  // Sticky "has this ever been opened" flag — see post-card.tsx's
  // likersEverOpenedRef for why ReportModal's mount now needs this
  // instead of `reporting` itself (Sheet owns the exit animation).
  const [reportEverOpened, setReportEverOpened] = useState(false);
  // Which side the dropdown's own edge pins to (it opens toward the
  // opposite side). Defaults to the old mine-based guess so the first
  // paint before any click is reasonable, but the real decision happens in
  // toggleMenu, which measures actual space against the viewport — the
  // menu's anchor (the "..." button) can end up near either screen edge
  // regardless of whose message it is, e.g. next to a wide incoming bubble.
  const [menuAlign, setMenuAlign] = useState<"left" | "right">(mine ? "right" : "left");
  const menuAnchorRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const [editError, setEditError] = useState<string | null>(null);
  const [correcting, setCorrecting] = useState(false);
  const [correctionDraft, setCorrectionDraft] = useState("");
  const [correctionError, setCorrectionError] = useState<string | null>(null);
  const [imageOpen, setImageOpen] = useState(false);
  const [viewOnceOpen, setViewOnceOpen] = useState(false);
  const [storyViewer, setStoryViewer] = useState<{
    stories: StoryData[];
    authorId: string;
    authorName: string;
    authorAvatarUrl: string | null;
    isOwner: boolean;
  } | null>(null);
  const [storyLoading, setStoryLoading] = useState(false);
  const [storyError, setStoryError] = useState(false);
  const { locale, dir, t: messages } = useMessagesText();
  const { t: ui } = useUiText();
  const thread = messages.thread;
  const t = thread.bubble;
  // Which way the page reads decides which way a bubble is swiped to reply: away from the edge it sits against for
  // an incoming message, so rightwards in a left-to-right page and leftwards in a right-to-left one.
  const swipeSign = dir === "rtl" ? -1 : 1;

  async function openStory() {
    if (!message.story || storyLoading) return;
    setStoryLoading(true);
    setStoryError(false);
    const result = await getStory(message.story.id);
    setStoryLoading(false);
    if (result.error || !result.story) {
      setStoryError(true);
      return;
    }
    setStoryViewer({
      stories: [result.story],
      authorId: result.authorId,
      authorName: result.authorName,
      authorAvatarUrl: result.authorAvatarUrl,
      isOwner: result.isOwner,
    });
  }
  const [isPending, startTransition] = useTransition();
  const deleted = Boolean(message.deletedForEveryoneAt);
  // Still in flight (see buildOptimisticMessage/handleSend) — has no real
  // id yet, so nothing that acts on the message by id (reply-swipe, the
  // options menu, reactions, edit) is usable on it until it's replaced by
  // the server's real one.
  const sending = isSendingMessage(message);
  const bigEmoji = !deleted && !editing && message.moderationStatus === "PUBLISHED" && isEmojiOnly(message.content);
  // "Translate" under someone else's message in another language. Never in a secret chat: its text exists in readable
  // form only on this device, and translating means sending it to the server and our AI provider.
  const translation = useContentTranslation({
    kind: "message",
    id: message.id,
    text: message.content,
    enabled:
      !mine &&
      !secretActive &&
      !message.wasEncrypted &&
      !deleted &&
      !editing &&
      !sending &&
      !message.viewOnce &&
      !message.checklist &&
      !message.lostInTranslationGame &&
      message.moderationStatus === "PUBLISHED",
  });
  const myCorrection = message.corrections.find((c) => c.authorId === currentUserId);
  // Not offered in a secret chat (hidden the same way as "Suggest a correction"), nor on view-once, deleted, held,
  // story or still-sending messages: see canOfferForward / forwardSourceRefusal.
  // The forward rules ask whether the message has its file; the bubble only knows it by its route path.
  const forwardable = canOfferForward({
    secretActive,
    wasEncrypted: message.wasEncrypted,
    sending,
    message: { ...message, mediaUrl: message.mediaSrc, mediaThumbnailUrl: message.posterSrc },
  });
  // "Download" on a photo / video (src/lib/chat-media-download.ts): never view-once, a secret chat, deleted, held or
  // still sending. The route checks all of it again, and more (membership, hidden-chat lock, blocks, Muse copies).
  const downloadOffered = chatMediaDownloadOffered({
    mediaType: message.mediaType,
    mediaUrl: message.mediaSrc,
    viewOnce: message.viewOnce,
    deleted,
    moderationStatus: message.moderationStatus,
    sending,
    secret: secretActive || Boolean(message.wasEncrypted),
  });

  // Swipe-right-to-reply: a plain pointer-drag on the bubble itself, not a
  // library — the gesture is one axis, one direction, and needs to coexist
  // with normal text selection/scrolling, which a general-purpose gesture
  // lib would add more ceremony to configure than it'd save here.
  const [dragX, setDragX] = useState(0);
  // Drives the CSS transition (off while actively dragging, on for the
  // snap-back) — plain state rather than reading dragStateRef.current
  // during render, which React's rules of hooks disallows.
  const [isDragging, setIsDragging] = useState(false);
  const dragStateRef = useRef<{ pointerId: number; startX: number; startY: number; active: boolean } | null>(null);
  // Fires hapticSelection() once per drag, the instant dx first reaches
  // SWIPE_REPLY_THRESHOLD_PX — the "this will commit if you let go now"
  // moment — not on every pointermove past it, which would buzz
  // continuously for as long as the finger stays there.
  const thresholdCrossedRef = useRef(false);

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    if (deleted || editing || sending) return;
    // Typing in a checklist row: a drag there selects text, it isn't a swipe to reply.
    if ((e.target as Element | null)?.closest?.("input, textarea")) return;
    // Only primary touch/mouse input — ignore secondary buttons/multi-touch.
    if (e.button !== 0) return;
    dragStateRef.current = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, active: false };
    thresholdCrossedRef.current = false;
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = (e.clientX - drag.startX) * swipeSign;
    const dy = e.clientY - drag.startY;

    if (!drag.active) {
      // Require a clearly-horizontal gesture in the reply direction (dx is positive that way) before capturing the
      // pointer — otherwise a normal vertical scroll on mobile would get
      // hijacked the instant a touch has any horizontal component at all.
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (dx <= 0 || Math.abs(dy) > Math.abs(dx)) {
        dragStateRef.current = null;
        return;
      }
      drag.active = true;
      setIsDragging(true);
      e.currentTarget.setPointerCapture(e.pointerId);
      // The few pixels of movement in the dead zone above can start a text
      // selection (mouse) before preventDefault below ever gets a chance to
      // run — clear it now that this has been claimed as a swipe, so a
      // completed reply swipe never leaves a stray highlighted word behind.
      window.getSelection()?.removeAllRanges();
    }

    e.preventDefault();
    setDragX(Math.min(dx, SWIPE_MAX_DRAG_PX));
    if (dx >= SWIPE_REPLY_THRESHOLD_PX && !thresholdCrossedRef.current) {
      thresholdCrossedRef.current = true;
      hapticSelection();
    } else if (dx < SWIPE_REPLY_THRESHOLD_PX) {
      // Dragged back below the line — re-arm so crossing it again (a
      // hesitant back-and-forth before committing) still ticks each time,
      // same as how a picker wheel ticks on every new value, not just the
      // first.
      thresholdCrossedRef.current = false;
    }
  }

  function endDrag(e: PointerEvent<HTMLDivElement>) {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (drag.active) {
      e.currentTarget.releasePointerCapture(e.pointerId);
      if (dragX >= SWIPE_REPLY_THRESHOLD_PX) onReply(message);
    }
    dragStateRef.current = null;
    setIsDragging(false);
    setDragX(0);
  }

  function toggleReaction(emoji: string) {
    startTransition(async () => {
      const result = await toggleMessageReaction(message.id, emoji);
      if (!result.error) onReacted(message.id, result.reactions);
    });
  }

  function toggleMenu() {
    if (!menuOpen) {
      const rect = menuAnchorRef.current?.getBoundingClientRect();
      if (rect) {
        const spaceRight = window.innerWidth - rect.left;
        const spaceLeft = rect.right;
        // Open toward whichever side actually has room; fall back to the
        // side with more (rather than less) space if neither fully fits,
        // so an extremely narrow viewport still clips the smaller amount.
        setMenuAlign(spaceRight >= messageMenuWidthPx() || spaceRight >= spaceLeft ? "left" : "right");
      }
    }
    setMenuOpen((v) => !v);
  }

  function openCorrection() {
    setCorrectionDraft(myCorrection?.correctedText ?? message.content);
    setCorrectionError(null);
    setCorrecting(true);
  }

  function cancelCorrection() {
    setCorrecting(false);
    setCorrectionError(null);
  }

  function saveCorrection() {
    const text = correctionDraft.trim();
    if (!text || isPending) return;
    setCorrectionError(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("correctedText", text);
      const result = await suggestCorrection(message.id, fd);
      if (result.error || !result.corrections) {
        setCorrectionError(thread.errors.correction);
        return;
      }
      onCorrected(message.id, result.corrections);
      setCorrecting(false);
    });
  }

  function handleRemoveCorrection(correctionId: string) {
    startTransition(async () => {
      const result = await removeCorrection(correctionId);
      if (!result.error && result.corrections) {
        onCorrected(message.id, result.corrections);
      }
    });
  }

  function saveEdit() {
    const text = draft.trim();
    if (!text || isPending) return;
    setEditError(null);
    if (secretActive && utf8ByteLength(text) > E2EE_MAX_PLAINTEXT_BYTES) {
      setEditError(thread.errors.editTooLong);
      return;
    }
    startTransition(async () => {
      const fd = new FormData();
      // In a secret chat the edit is encrypted here, in the browser - it is never sent as readable text.
      let wire = text;
      if (secretActive) {
        try {
          wire = await encryptForEdit(text);
        } catch {
          setEditError(thread.errors.edit);
          return;
        }
      }
      fd.set("content", wire);
      const result = await editMessage(message.id, fd);
      if (result.error || !result.message) {
        setEditError(thread.errors.edit);
        return;
      }
      onEdited(result.message as MessageData);
      setEditing(false);
    });
  }

  return (
    <div className={cn("flex items-end gap-1", mine ? "flex-row-reverse" : "flex-row")}>
      <div className="relative min-w-0">
        {dragX > 0 && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 -start-7 flex items-center text-accent"
            style={{ opacity: Math.min(dragX / SWIPE_REPLY_THRESHOLD_PX, 1) }}
          >
            <Reply size={16} className="rtl:-scale-x-100" />
          </div>
        )}
        {sender && (
          <div className="mb-0.5 px-1">
            <UserLink
              userId={sender.userId}
              name={sender.name}
              username={sender.username}
              avatarUrl={sender.avatarUrl}
              avatarSize={16}
              className="text-xs font-medium text-foreground-soft hover:text-accent"
            />
          </div>
        )}
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          // Secret chat: its photos can't be copied by press-and-hold (src/lib/link-copy-menu.ts), like forwarding.
          data-no-copy-media={secretActive || message.wasEncrypted ? "" : undefined}
          style={{
            transform: dragX ? `translateX(${dragX * swipeSign}px)` : undefined,
            transition: isDragging ? "none" : "transform 150ms ease",
            touchAction: "pan-y",
          }}
          className={cn(
            // The bubble sits alongside a fixed-width reaction/menu button
            // pair (~3.5rem, see the shrink-0 row below) inside a padded
            // scroll container — a plain 75vw cap ignores both, so a
            // near-max-width bubble (e.g. one with a reply-quote preview)
            // pushed those buttons half off the left edge of the screen on
            // narrow phones. Reserving that space in the cap keeps the
            // whole row (buttons + gap + bubble) inside the viewport.
            "max-w-[min(calc(100vw-7.5rem),26rem)] rounded-2xl px-3 py-2 text-sm transition-opacity",
            mine ? "bg-accent text-accent-ink" : "bg-surface",
            sending && "opacity-60",
            // Excludes every message bubble — text, photo, video, voice
            // note, GIF, story-reply preview, all of it — from PostHog
            // session replay (see posthog-client.ts's session_recording
            // config: blockClass: "ph-no-capture"). A secret chat's
            // decrypted plaintext only ever exists as rendered pixels right
            // here — a third-party screen recorder capturing that would
            // quietly undermine "not even our own servers can read it"
            // regardless of the encryption itself, and an ordinary
            // (non-secret) DM is still private content a viewer never
            // consented to a support/analytics tool seeing either.
            "ph-no-capture",
          )}
        >
          {message.replyTo && (
            <div
              className={cn(
                "mb-1.5 rounded-lg px-2 py-1 text-xs",
                mine ? "bg-black/10" : "bg-black/5",
              )}
            >
              <p className={cn("font-medium", mine ? "text-accent-ink/80" : "text-accent")}>
                {message.replyTo.sender.id === currentUserId ? t.you : message.replyTo.sender.name ?? messages.fallback.someone}
              </p>
              <p dir="auto" className={cn("truncate", mine ? "text-accent-ink/70" : "text-foreground-soft")}>
                {replyPreviewText(message.replyTo, t)}
              </p>
            </div>
          )}
          {deleted ? (
            <p className={cn("italic rtl:not-italic", mine ? "text-accent-ink/70" : "text-foreground-soft")}>
              {t.deleted}
            </p>
          ) : editing ? (
            <div className="space-y-1">
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    saveEdit();
                  } else if (e.key === "Escape") {
                    setEditing(false);
                    setDraft(message.content);
                    setEditError(null);
                  }
                }}
                maxLength={4000}
                // Tall enough to edit a multi-line message (a shopping list) without scrolling a two-line box.
                rows={Math.min(8, Math.max(2, draft.split("\n").length))}
                autoFocus
                aria-label={t.editLabel}
                dir="auto"
                className={cn(
                  "w-full resize-none rounded-lg bg-black/10 px-2 py-1 text-sm outline-none",
                  mine ? "text-accent-ink" : "text-foreground",
                )}
              />
              <div className="flex items-center justify-end gap-2 text-[0.6875rem]">
                {editError && <span role="alert" className="me-auto text-danger">{editError}</span>}
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => {
                    setEditing(false);
                    setDraft(message.content);
                    setEditError(null);
                  }}
                  className="rounded px-2 py-0.5 hover:bg-black/10"
                >
                  {t.cancel}
                </button>
                <button
                  type="button"
                  disabled={isPending || !draft.trim()}
                  onClick={saveEdit}
                  className="rounded bg-black/10 px-2 py-0.5 font-medium disabled:opacity-50"
                >
                  {t.save}
                </button>
              </div>
            </div>
          ) : message.moderationStatus !== "PUBLISHED" ? (
            <p className="italic rtl:not-italic">{t.underReview}</p>
          ) : (
            <>
              {message.giftSendId && giftsEnabled && <GiftChatCard giftSendId={message.giftSendId} />}
              {message.forwarded && (
                <p
                  className={cn(
                    "mb-1 flex items-center gap-1 text-[0.6875rem] italic rtl:not-italic",
                    mine ? "text-accent-ink/70" : "text-foreground-soft",
                  )}
                >
                  <Forward size={12} aria-hidden className="rtl:-scale-x-100" />
                  {t.forwarded}
                </p>
              )}
              {message.story && (
                <button
                  type="button"
                  onClick={openStory}
                  disabled={storyLoading}
                  className={cn(
                    "mb-1.5 flex w-full items-center gap-2 rounded-lg p-1.5 text-start text-xs disabled:opacity-70",
                    mine ? "bg-black/10 hover:bg-black/15" : "bg-black/5 hover:bg-black/10",
                  )}
                >
                  {/* A story's picture isn't saveable anywhere, so its preview isn't copyable either. */}
                  <div className="relative h-9 w-9 shrink-0 overflow-hidden rounded-md bg-black" data-no-copy-media>
                    {(message.story.mediaType === "IMAGE" ? message.story.mediaUrl : message.story.mediaThumbnailUrl) && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={(message.story.mediaType === "IMAGE" ? message.story.mediaUrl : message.story.mediaThumbnailUrl) ?? undefined}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover"
                      />
                    )}
                    {/* A video or embedded-video Story: a play mark, so the chip reads as a video (an embed has no still). */}
                    {message.story.mediaType !== "IMAGE" && (
                      <span aria-hidden className="absolute inset-0 flex items-center justify-center text-white">
                        <Play size={14} className="fill-white drop-shadow" />
                      </span>
                    )}
                  </div>
                  <span className={cn(mine ? "text-accent-ink/70" : "text-foreground-soft")}>
                    {storyError
                      ? t.storyGone
                      : storyLoading
                        ? t.storyOpening
                        : message.isForwardedStory
                          ? mine
                            ? t.storySharedMine
                            : t.storyShared
                          : mine
                            ? t.storyRepliedMine
                            : t.storyReplied}
                  </span>
                </button>
              )}
              {storyViewer && <PageMediaHold />}
              {storyViewer && (
                <StoryViewer
                  stories={storyViewer.stories}
                  startIndex={0}
                  authorId={storyViewer.authorId}
                  authorName={storyViewer.authorName}
                  authorAvatarUrl={storyViewer.authorAvatarUrl}
                  isOwner={storyViewer.isOwner}
                  currentUserId={currentUserId}
                  onClose={() => setStoryViewer(null)}
                />
              )}
              {message.viewOnce && (
                <ViewOnceChip message={message} mine={mine} sending={sending} onOpen={() => setViewOnceOpen(true)} />
              )}
              {message.mediaType === "AUDIO" && message.mediaSrc && <ChatAudio src={message.mediaSrc} label={t.voiceNote} />}
              {message.mediaType === "VIDEO" && message.mediaSrc && (
                <ChatVideo
                  messageId={message.id}
                  src={message.mediaSrc}
                  poster={message.posterSrc ?? undefined}
                  label={t.videoMessage}
                  downloadOffered={downloadOffered}
                  onHiddenLocked={onHiddenLocked}
                />
              )}
              {message.mediaType === "IMAGE" && message.mediaSrc && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setImageOpen(true)}
                    className="block w-full cursor-zoom-in"
                    aria-label={t.viewImage}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- R2-hosted user upload, not a local/optimizable asset */}
                    <img
                      src={message.mediaSrc}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="max-h-72 w-full rounded-lg object-contain"
                    />
                  </button>
                  {downloadOffered && (
                    <ChatMediaDownloadButton messageId={message.id} kind="photo" variant="bubble" onHiddenLocked={onHiddenLocked} />
                  )}
                </div>
              )}
              {message.mediaType === "GIF" && message.mediaSrc && (
                <button
                  type="button"
                  onClick={() => setImageOpen(true)}
                  className="block w-full cursor-zoom-in"
                  aria-label={t.viewGif}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- Giphy-hosted GIF, not a local/optimizable asset */}
                  <img
                    src={message.mediaSrc}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="max-h-72 w-full rounded-lg object-contain"
                  />
                </button>
              )}
              {imageOpen && message.mediaSrc && (
                <Lightbox
                  images={[message.mediaSrc]}
                  index={0}
                  onIndexChange={() => {}}
                  onClose={() => setImageOpen(false)}
                  alt={message.mediaType === "GIF" ? t.gifAlt : t.photoAlt}
                  // A photo saves through the server-checked Download (or not at all); a GIF keeps the viewer's own Save.
                  saveControl={
                    message.mediaType === "IMAGE"
                      ? downloadOffered
                        ? <ChatMediaDownloadButton messageId={message.id} kind="photo" variant="viewer" onHiddenLocked={onHiddenLocked} />
                        : null
                      : undefined
                  }
                />
              )}
              {message.checklist && (
                <ChecklistBubble
                  checklist={message.checklist}
                  mine={mine}
                  disabled={sending}
                  // Never new readable text in a secret chat (src/app/actions/checklists.ts refuses it too).
                  textEditable={!secretActive}
                  onChanged={(checklist) => onEdited({ ...message, checklist })}
                  onHiddenLocked={onHiddenLocked}
                  t={thread.checklist}
                />
              )}
              {message.lostInTranslationGame && (
                <LostInTranslationCard
                  card={message.lostInTranslationGame}
                  mine={mine}
                  viewerId={currentUserId}
                  conversationId={conversationId}
                  onOpen={onOpenGame}
                />
              )}
              {message.content && !message.checklist && !message.lostInTranslationGame && (
                <p
                  // What someone wrote, in whatever language they wrote it: its own direction, not the page's.
                  dir="auto"
                  className={cn(
                    "whitespace-pre-wrap break-words",
                    message.mediaType !== "NONE" && "mt-1.5",
                    bigEmoji && "text-3xl leading-none",
                  )}
                >
                  {linkifyText(translation.displayText, { addresses: true })}
                </p>
              )}
              {message.content && !message.checklist && !message.lostInTranslationGame && translation.control}
            </>
          )}
          <div
            className={cn(
              "mt-1 flex items-center justify-end gap-1 text-[0.625rem]",
              mine ? "text-accent-ink/70" : "text-foreground-soft",
            )}
          >
            {!deleted && message.editedAt && <span>{t.edited}</span>}
            {/* toLocaleTimeString depends on the runtime's timezone, which
                differs between the server (render) and the browser
                (hydration) — suppressHydrationWarning tells React that's
                expected here rather than a real mismatch to warn about;
                the browser's own local time is what should win anyway. */}
            <span suppressHydrationWarning title={formatDateTime(message.createdAt, locale)}>
              {formatTime(message.createdAt, locale)}
            </span>
            {mine && seenByNames === undefined && <ReceiptIcon message={message} />}
          </div>
          {mine && seenByNames !== undefined && (
            <p className="mt-0.5 text-end text-[0.625rem] text-accent-ink/70">
              {seenByLabel(seenByNames, thread.receipts, ui.listSeparator)}
            </p>
          )}
        </div>

        <CorrectionList
          corrections={message.corrections}
          currentUserId={currentUserId}
          mine={mine}
          onRemove={handleRemoveCorrection}
        />

        {correcting && (
          <div className="mt-1 max-w-[min(calc(100vw-7.5rem),26rem)] rounded-lg border border-line bg-surface p-2">
            <textarea
              value={correctionDraft}
              onChange={(e) => setCorrectionDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  saveCorrection();
                } else if (e.key === "Escape") {
                  cancelCorrection();
                }
              }}
              maxLength={4000}
              rows={2}
              autoFocus
              aria-label={t.correctionLabel}
              dir="auto"
              className="w-full resize-none rounded-lg border border-line bg-background px-2 py-1 text-xs outline-none focus:border-accent"
            />
            <div className="mt-1 flex items-center justify-end gap-2 text-[0.6875rem]">
              {correctionError && <span role="alert" className="me-auto text-danger">{correctionError}</span>}
              <button
                type="button"
                disabled={isPending}
                onClick={cancelCorrection}
                className="rounded px-2 py-0.5 hover:bg-line"
              >
                {t.cancel}
              </button>
              <button
                type="button"
                disabled={isPending || !correctionDraft.trim()}
                onClick={saveCorrection}
                className="rounded bg-accent px-2 py-0.5 font-medium text-accent-ink disabled:opacity-50"
              >
                {t.suggest}
              </button>
            </div>
          </div>
        )}

        <ReactionBar
          reactions={summarizeReactionRows(message.reactions, currentUserId)}
          mine={mine}
          onToggle={toggleReaction}
        />
      </div>

      {!deleted && !editing && !sending && (
        <div ref={menuAnchorRef} className="relative flex shrink-0 items-center pb-1">
          <EmojiPickerButton onSelect={toggleReaction} quickReactions={QUICK_REACTIONS} />
          <button
            type="button"
            onClick={toggleMenu}
            aria-label={t.options}
            aria-expanded={menuOpen}
            className="rounded-full p-1 text-foreground-soft hover:bg-line"
          >
            <MoreHorizontal size={14} />
          </button>
          {menuOpen && (
            <div
              className={cn(
                "absolute top-full z-20 mt-1 w-40 max-w-[calc(100vw-1rem)] overflow-hidden rounded-lg border border-line bg-surface shadow-lg",
                menuAlign === "right" ? "right-0" : "left-0",
              )}
            >
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onReply(message);
                }}
                className="block w-full px-3 py-2 text-start text-xs hover:bg-line"
              >
                {t.reply}
              </button>
              {forwardable && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onForward(message);
                  }}
                  className="block w-full px-3 py-2 text-start text-xs hover:bg-line"
                >
                  {t.forward}
                </button>
              )}
              {!mine && !secretActive && !message.wasEncrypted && !message.viewOnce && !message.giftSendId && !message.checklist && !message.lostInTranslationGame && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => {
                    setMenuOpen(false);
                    openCorrection();
                  }}
                  className="block w-full px-3 py-2 text-start text-xs hover:bg-line"
                >
                  {myCorrection ? t.editCorrection : t.suggestCorrection}
                </button>
              )}
              {!mine && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setReporting(true);
                    setReportEverOpened(true);
                  }}
                  className="block w-full px-3 py-2 text-start text-xs hover:bg-line"
                >
                  {t.report}
                </button>
              )}
              {mine && !message.viewOnce && !message.giftSendId && !message.checklist && !message.lostInTranslationGame && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => {
                    setMenuOpen(false);
                    setDraft(message.content);
                    setEditError(null);
                    setEditing(true);
                  }}
                  className="block w-full px-3 py-2 text-start text-xs hover:bg-line"
                >
                  {t.edit}
                </button>
              )}
              <button
                type="button"
                disabled={isPending}
                onClick={() => {
                  setMenuOpen(false);
                  startTransition(async () => {
                    const result = await deleteMessageForMe(message.id);
                    if (!result.error) onDeleted(message.id, "me");
                  });
                }}
                className="block w-full px-3 py-2 text-start text-xs hover:bg-line"
              >
                {t.deleteForMe}
              </button>
              {mine && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => {
                    setMenuOpen(false);
                    startTransition(async () => {
                      const result = await deleteMessageForEveryone(message.id);
                      if (!result.error) onDeleted(message.id, "everyone");
                    });
                  }}
                  className="block w-full px-3 py-2 text-start text-xs text-danger hover:bg-line"
                >
                  {t.deleteForEveryone}
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {/* Out here, not inside the bubble: that div owns the swipe-to-reply pointer handlers and a transform. */}
      {viewOnceOpen && (
        <ViewOnceViewer
          messageId={message.id}
          mediaType={message.mediaType === "VIDEO" ? "VIDEO" : "IMAGE"}
          onOpened={() => onViewOnceOpened(message.id)}
          onClose={() => setViewOnceOpen(false)}
        />
      )}
      {reportEverOpened && (
        <ReportModal
          targetType="MESSAGE"
          targetId={message.id}
          // From a secret chat the server can't read the message, so the decrypted text rides along with the report.
          evidenceText={message.wasEncrypted ? message.content : undefined}
          open={reporting}
          onClose={() => setReporting(false)}
        />
      )}
    </div>
  );
});

/**
 * A recorded voice/video message that is on its way, or failed (src/lib/chat-media-outbox.ts): the sender's own
 * bubble, with what is happening, and Retry / Discard once it has failed. Nothing on it acts on a message id: there is
 * no stored message yet.
 */
function OutboxBubble({
  item,
  t,
  onRetry,
  onDiscard,
}: {
  item: OutboxItem;
  t: ThreadText;
  onRetry: () => void;
  onDiscard: () => void;
}) {
  const failed = item.phase === "failed";
  const Icon = item.kind === "AUDIO" ? Mic : Video;
  return (
    <div className="mt-3 flex justify-end" data-outbox-id={item.id}>
      <div
        className={cn(
          "max-w-[min(calc(100vw-7.5rem),26rem)] rounded-2xl px-3 py-2 text-sm",
          failed ? "border border-danger bg-surface" : "bg-accent text-accent-ink opacity-80",
        )}
      >
        <p className="flex items-center gap-2">
          <Icon size={15} className="shrink-0" aria-hidden />
          <span>
            {t.outbox.label[item.kind]} · {formatRecordingClock(item.durationMs)}
          </span>
          {!failed && <Clock size={12} className="shrink-0 opacity-70" aria-hidden />}
        </p>
        {failed ? (
          <div role="alert" className="mt-1">
            <p className="flex items-center gap-1 text-xs text-danger">
              <AlertCircle size={12} className="shrink-0" aria-hidden />
              {t.outbox.failed} · {outboxFailureText(item.failure, t)}
            </p>
            <div className="mt-2 flex items-center gap-2">
              <button
                type="button"
                onClick={onRetry}
                className="flex items-center gap-1 rounded-full bg-accent px-3 py-1 text-xs font-medium text-accent-ink"
              >
                <RotateCcw size={12} aria-hidden /> {t.outbox.retry}
              </button>
              <button
                type="button"
                onClick={onDiscard}
                className="rounded-full border border-line px-3 py-1 text-xs font-medium text-danger"
              >
                {t.outbox.discard}
              </button>
            </div>
          </div>
        ) : (
          <p role="status" className="mt-0.5 text-xs opacity-80">
            {t.outbox.sending[item.kind]}
          </p>
        )}
      </div>
    </div>
  );
}

/** Why an outbox item wasn't sent, in the thread's existing error wording. */
function outboxFailureText(failure: OutboxFailure | null, t: ThreadText): string {
  switch (failure) {
    case "network":
      return t.errors.network;
    case "rate_limited":
      return t.errors.rateLimited;
    case "blocked":
      return t.errors.blocked;
    case "hidden_locked":
      return t.errors.hiddenLocked;
    case "frame_required":
      return t.errors.videoFrameRequired;
    case "moderation":
      return t.viewOnceErrors.moderation;
    case "mode_changed":
      return t.errors.modeChanged;
    default:
      return t.errors.send;
  }
}

export function ChatThread({
  conversationId,
  initialMessages,
  currentUserId,
  isGroup,
  conversationLabel,
  members: initialMembers,
  viewOnceAvailable = false,
  privateMediaScope = "none",
  gifts,
  lostInTranslation = false,
  draftSurvivesReload = false,
}: {
  conversationId: string;
  initialMessages: MessageData[];
  currentUserId: string;
  isGroup: boolean;
  conversationLabel: string;
  members: MemberData[];
  /** A 1:1 chat on a deployment whose private bucket is set up: the composer offers "View once" on a photo or video. */
  viewOnceAvailable?: boolean;
  /**
   * Where new photos, videos, frames and voice notes go, from the server's CHAT_MEDIA_PRIVATE switch and the private
   * chat bucket (chatMediaPrivateScope): "all" = always the private chat bucket, sent as keys; "secret" = there while
   * this chat is secret; "none" = the public bucket, sent as URLs. sendMessage decides again on every send (a mismatch
   * answers like a plaintext send into a secret chat, with the server's current answer as `privateMedia`).
   */
  privateMediaScope?: ChatMediaPrivateScope;
  /**
   * Digital gifts (src/lib/gifts.ts), from the page: `enabled` when giftsEnabledFor is on for the viewer (gift cards
   * render), `recipient` when a gift can also be sent from here (a 1:1 whose other member has gifts on too).
   */
  gifts?: { enabled: boolean; recipient: { id: string; name: string | null } | null };
  /**
   * Lost in Translation (src/lib/lost-in-translation.ts) can be started from here: a 1:1 with an accepted, unblocked,
   * verified connection (the page checks; the composer also hides it in a secret chat, and every action re-checks).
   */
  lostInTranslation?: boolean;
  /**
   * The page always shows this thread again after a reload with nothing to unlock first (not a hidden chat), so the
   * composer's own saved draft (message-draft-storage.ts) is visibly back without a tap: a "New version available"
   * reload may then go ahead over typed text (reload-draft-stash.ts, "kept"). Off by default.
   */
  draftSurvivesReload?: boolean;
}) {
  const [messages, setMessages] = useState<MessageData[]>(initialMessages);
  const [members, setMembers] = useState<MemberData[]>(initialMembers);
  // Seeded from whatever was last saved for this conversation (see the
  // persistence effect below) rather than always blank, so an unsent
  // message survives a full page reload too, not just a conversation
  // switch. Returns "" during SSR/first paint (no localStorage there) —
  // harmless for a controlled <textarea>, which React reconciles against
  // the client value on hydration without warning.
  const [content, setContent] = useState(() => getDraft(currentUserId, conversationId));
  // Recorded voice/video messages on their way (src/lib/chat-media-outbox.ts): each sends itself the moment its
  // recording stops and is drawn as its own bubble until stored. Not reset on a conversation switch: an item keeps
  // sending to the chat it was recorded in and is only drawn there.
  const [outbox, dispatchOutbox] = useReducer(
    outboxReducer as (items: OutboxItem[], action: OutboxAction) => OutboxItem[],
    [],
  );
  // Ids with an upload/send under way right now: a second start for the same recording (a double fire, a double tap
  // on Retry) is refused in the same tick, before any state update could land.
  const outboxInFlightRef = useRef<Set<string>>(new Set());
  const [pendingVideo, setPendingVideo] = useState<File | null>(null);
  const [pendingImage, setPendingImage] = useState<File | null>(null);
  // A picked Giphy GIF URL, not a File — never uploaded, so it skips
  // uploadPendingMedia's File-handling branches entirely.
  const [pendingGif, setPendingGif] = useState<string | null>(null);
  // The server's answer to a refused media send (see privateMedia below), for the secret state it was given in.
  const [privateMediaHint, setPrivateMediaHint] = useState<{ secretActive: boolean; value: boolean } | null>(null);
  // The "View once" switch on a pending photo/video. Only counts while there is one (viewOnceOn).
  const [viewOnce, setViewOnce] = useState(false);
  const viewOnceOn = viewOnce && viewOnceAvailable && Boolean(pendingImage || pendingVideo);
  const [replyTarget, setReplyTarget] = useState<MessageData | null>(null);
  // The message whose Forward sheet is open (forwardOpen), kept after closing so the sheet can animate out.
  const [forwardMessageId, setForwardMessageId] = useState<string | null>(null);
  const [forwardOpen, setForwardOpen] = useState(false);
  const [showAudioRecorder, setShowAudioRecorder] = useState(false);
  const [showVideoRecorder, setShowVideoRecorder] = useState(false);
  const [showDictation, setShowDictation] = useState(false);
  // The shopping list sheet (ShoppingListSheet). Its draft outlives closing the sheet and a failed send, and is
  // cleared once the list has been sent.
  const [shoppingListOpen, setShoppingListOpen] = useState(false);
  const [shoppingListDraft, setShoppingListDraft] = useState<ShoppingListDraft>(emptyShoppingListDraft);
  // A stale-build reload (lib/stale-build-client.ts) would drop a picked photo/video/GIF, a voice or video message
  // still in the outbox and an unsent shopping list: automatic reloads wait for them, and the "New version available"
  // banner reloads over them only once the user confirmed losing them. (Typed text is kept by message-draft-storage.)
  // A voice/video message still uploading or sending is work in flight (never reloaded over); one that failed waits
  // as unsent media, so nothing blocks a reload forever.
  useReloadHold("work", outbox.some((item) => item.phase !== "failed"));
  useReloadHold(
    "media",
    Boolean(pendingImage || pendingVideo || pendingGif) ||
      outbox.some((item) => item.phase === "failed") ||
      shoppingListDraft.title.trim() !== "" ||
      shoppingListDraft.rows.some((row) => row.text.trim() !== ""),
  );
  const [error, setError] = useState<string | null>(null);
  const { locale, t: messagesText } = useMessagesText();
  const { t: ui } = useUiText();
  const t = messagesText.thread;
  const router = useRouter();
  // The server answers "hidden_locked" once this (hidden) chat's PIN unlock has expired or been cleared. Go to the PIN
  // prompt, which returns here; the composer's text is already kept as a draft.
  const promptHiddenUnlock = useCallback(() => {
    router.replace(hiddenUnlockPath(conversationId));
  }, [router, conversationId]);
  // Lost in Translation (src/lib/lost-in-translation.ts): one game sheet for the thread, opened from a card or after a
  // game is started from the composer. The game id is kept after closing so the sheet can animate out.
  const { t: litText } = useLostInTranslationText();
  const [litGameId, setLitGameId] = useState<string | null>(null);
  const [litOpen, setLitOpen] = useState(false);
  const [litStarting, startLitTransition] = useTransition();
  const openGame = useCallback((gameId: string) => {
    setLitGameId(gameId);
    setLitOpen(true);
  }, []);
  function startGame() {
    setError(null);
    startLitTransition(async () => {
      try {
        // A new game posts its card through the ordinary message path; a pair with one open gets that one back.
        const result = await startLostInTranslation({ conversationId });
        if (result.gameId) {
          openGame(result.gameId);
          return;
        }
        if (result.error === "hidden_locked") promptHiddenUnlock();
        else if (result.error) setError(byCode(litText.errors, result.error));
      } catch {
        setError(litText.errors.other);
      }
    });
  }
  const [isPending, startTransition] = useTransition();

  // Secret chats (end-to-end encrypted text) - 1:1 only; inert for groups. See src/lib/e2ee/.
  const secret = useSecretChat({
    conversationId,
    currentUserId,
    enabled: !isGroup,
    unavailableLabel: t.bubble.unavailable,
  });
  const prepareSecret = secret.prepare;
  // Decrypt whatever ciphertext is in the list (and in reply quotes) into the hook's cache.
  useEffect(() => {
    const items: { content: string; senderId: string }[] = [];
    for (const m of messages) {
      items.push({ content: m.content, senderId: m.senderId });
      if (m.replyTo) items.push({ content: m.replyTo.content, senderId: m.replyTo.sender.id });
    }
    void prepareSecret(items);
  }, [messages, prepareSecret]);
  /** A message as it should be SHOWN: ciphertext decrypted (or a clear placeholder), everything else untouched. */
  const secretDisplay = secret.display;
  const viewOf = useCallback(
    (m: MessageData): MessageData => {
      if (!isEncryptedContent(m.content) && !(m.replyTo && isEncryptedContent(m.replyTo.content))) return m;
      return {
        ...m,
        content: secretDisplay(m.content),
        wasEncrypted: isEncryptedContent(m.content),
        replyTo: m.replyTo ? { ...m.replyTo, content: secretDisplay(m.replyTo.content) } : null,
      };
    },
    [secretDisplay],
  );
  // One shown copy per message, rebuilt only when the list or the decryption cache changes (secret.display is
  // re-created whenever that cache changes). Typing in the composer re-renders ChatThread on every keystroke; with a
  // stable `message` prop (plus the stable handlers below) the memoised MessageBubbles skip that re-render instead of
  // all (up to 200) of them reconciling per keystroke, which is what made typing lag in long threads.
  const shownMessages = useMemo(() => {
    const shown = new Map<MessageData, MessageData>();
    for (const m of messages) shown.set(m, viewOf(m));
    return shown;
  }, [messages, viewOf]);

  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const videoFileInputRef = useRef<HTMLInputElement>(null);

  // Object URL is created once per pendingImage (memoized), not inline in
  // JSX — that would leak a new blob URL on every re-render. The paired
  // effect below only handles revocation.
  const pendingImagePreviewUrl = useMemo(
    () => (pendingImage ? URL.createObjectURL(pendingImage) : null),
    [pendingImage],
  );
  useEffect(() => {
    return () => {
      if (pendingImagePreviewUrl) URL.revokeObjectURL(pendingImagePreviewUrl);
    };
  }, [pendingImagePreviewUrl]);

  // Picks up media handed off by ShareTargetGate ("Send to a friend" picked
  // this conversation from another app's Share sheet) — see
  // share-target-store.ts. Checked both on mount and via
  // subscribePendingShareMedia — the latter matters if the user was
  // already viewing this exact conversation when the share landed, same
  // "already-mounted, router.push() to the same route doesn't remount"
  // gap confirmed live on PostComposer's own copy of this effect. Only the
  // first shared image is used — pendingImage is already a
  // single-attachment slot here, same as every other path that sets it
  // (the picker/camera buttons below). Deferred a microtask, not read
  // synchronously in the effect body — see the matching comment in
  // post-composer.tsx's own copy of this effect.
  useEffect(() => {
    function applyShare() {
      Promise.resolve().then(() => {
        const shared = consumePendingShareMedia();
        if (!shared) return;
        // Through the same pickImage/pickVideoFile validation (type/size/
        // resize) as any other attach path, not straight into state — a
        // share-sheet hand-off is no more trustworthy than a raw file
        // picker/paste.
        if (shared.video) {
          pickVideoFile(shared.video);
        } else if (shared.images[0]) {
          pickImage(shared.images[0]);
        }
        if (shared.text) setContent((prev) => (prev ? `${prev} ${shared.text}` : shared.text!));
      });
    }
    applyShare();
    return subscribePendingShareMedia(applyShare);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount/subscribe-only, same as post-composer.tsx's copy: pickImage/pickVideoFile only set state and read this thread's wording, which doesn't change while it is mounted
  }, []);

  // The very first fetch of a newly-opened/switched-to thread is the real
  // "mark as read" signal (getConversationMessages marks delivered/read as
  // a side effect just by being called) — not just a bonus of however
  // refetches get triggered.
  const conversationIdRef = useRef(conversationId);
  useEffect(() => {
    conversationIdRef.current = conversationId;
  });

  // A refetch can return the exact same data as last time (e.g. the other
  // side's own read-receipt refetch bouncing this one) — without this,
  // setMessages would still hand React a brand-new array of brand-new
  // objects regardless, forcing a full re-render of every message bubble/
  // reaction/timestamp in the thread even when nothing changed. A cheap
  // content comparison skips that no-op render — real CPU/battery cost on
  // a phone during a long-open conversation.
  const lastSignatureRef = useRef<string | null>(null);

  const refetch = useCallback(async () => {
    const forId = conversationIdRef.current;
    const result = await getConversationMessages(forId);
    // Ignore a response that arrives after the user has switched threads.
    if (conversationIdRef.current !== forId) return;
    // This (hidden) chat's PIN unlock has run out: back to the PIN prompt, which returns here.
    if (result.error === "hidden_locked") return router.replace(hiddenUnlockPath(forId));
    if (result.error !== null) return;
    // The chat is on screen and was just marked read: its pushes still in the drawer / notification list go too.
    if (document.visibilityState === "visible") void clearDeliveredPushesFor(`/messages/${forId}`);

    const signature = JSON.stringify(result);
    if (signature === lastSignatureRef.current) return;
    lastSignatureRef.current = signature;

    setMessages(result.messages as MessageData[]);
    if (result.conversation) {
      setMembers(
        result.conversation.members.map((m) => ({
          userId: m.userId,
          name: m.user.name ?? messagesText.fallback.unknown,
          lastReadAt: m.lastReadAt,
        })),
      );
    }
  }, [router, messagesText.fallback.unknown]);

  // Ref indirection so the mount/conversation-switch effect below reads as
  // a plain property access to React's own static analysis — same pattern
  // use-nav-badges.ts uses for its own refetchRef, avoiding a "setState
  // synchronously within an effect" lint false-positive for what is
  // actually an async fetch-then-setState.
  const refetchRef = useRef(refetch);
  useEffect(() => {
    refetchRef.current = refetch;
  });

  // Fires immediately on mount and on every conversation switch (this is
  // the "mark as read" moment, see above) — separate from the realtime
  // subscription below, which only fires on a *new* signal from here on.
  useEffect(() => {
    refetchRef.current();
  }, [conversationId]);

  // Replaces the old 2s poll: sendMessage/editMessage/toggleMessageReaction/
  // suggestCorrection/removeCorrection/deleteMessageForEveryone, and
  // getConversationMessages itself (when it actually marks something
  // delivered/read), all publish onto this same conversationId's channel —
  // see actions/messages.ts. Also refetches once on tab-focus-regain as a
  // safety net (see useRealtimeEvent's own doc comment).
  //
  // Returning to the app keeps this thread open (lib/app-resume.ts), so the
  // return is what catches up on everything missed: the visibility resync is
  // "immediate" (no jitter: the missed messages are the first thing seen),
  // and a signal that arrives while the app is in the background (Android
  // can keep the WebView's JS running for a while) is not fetched then,
  // because getConversationMessages marks what it returns as read, and nobody
  // is reading. The resync on return fetches it, and marks it read, once the
  // thread is actually on screen.
  useRealtimeEvent(
    REALTIME_CHANNELS.conversation(conversationId),
    "changed",
    () => {
      if (document.visibilityState === "hidden") return;
      refetch();
      // Someone may have just turned secret chat on or off, or reset their keys.
      void secret.refresh();
    },
    { resync: "immediate" },
  );

  // Message ids that should ease in on this render — tracked separately
  // from messages.length because a refetch can also replace the whole array
  // (an edit or reaction landing elsewhere in the thread) without actually
  // adding anything, and that shouldn't replay the entrance animation on
  // every bubble.
  const knownMessageIdsRef = useRef<Set<string>>(new Set(initialMessages.map((m) => m.id)));
  const [justAddedIds, setJustAddedIds] = useState<Set<string>>(new Set());

  // True whenever the *next* messages update should jump straight to the
  // bottom instead of animating there — the first-ever mount, and every
  // conversation switch below. False the rest of the time, so a genuinely
  // new incoming message in an already-open thread still animates in.
  const pendingScrollJumpRef = useRef(true);

  // ChatThread is NOT remounted when navigating from one conversation to
  // another (see conversationIdRef above and refetch()'s own "ignore a
  // response that arrives after the user has switched threads" comment) —
  // React just updates this same instance's props in place. Every piece of
  // per-conversation local state below has to be reset here explicitly, or
  // it leaks from whatever conversation was open right before: a stale
  // pending attachment/reply-quote carried into the new thread (content
  // itself is swapped for the *new* thread's own saved draft, not simply
  // blanked — see message-draft-storage.ts), the
  // old thread's messages left on screen until the mount/conversation-switch
  // effect's refetch above overwrites them, every message in the new thread
  // wrongly replaying the "just added" entrance animation, and the view
  // landing wherever the old thread's scroll position happened to be
  // instead of this thread's newest message.
  const isFirstRenderRef = useRef(true);
  // Set right before setContent below, and read (then cleared) by the
  // persist effect just after this one — without it, that effect would
  // run once per conversation switch with this render's *old* conversation's
  // content (setContent's new value isn't visible until the next render),
  // briefly writing the outgoing thread's leftover text over the incoming
  // thread's own saved draft before a second pass corrects it back.
  const skipNextDraftPersistRef = useRef(false);
  useEffect(() => {
    if (isFirstRenderRef.current) {
      // The initial useState()/useRef() calls above already seeded
      // everything from this same conversationId's props — running this
      // again here would just be redundant (not incorrect), so skip it.
      isFirstRenderRef.current = false;
      return;
    }
    setMessages(initialMessages);
    setMembers(initialMembers);
    skipNextDraftPersistRef.current = true;
    setContent(getDraft(currentUserId, conversationId));
    setPendingVideo(null);
    setPendingImage(null);
    setPendingGif(null);
    setViewOnce(false);
    setReplyTarget(null);
    setError(null);
    knownMessageIdsRef.current = new Set(initialMessages.map((m) => m.id));
    setJustAddedIds(new Set());
    lastSignatureRef.current = null;
    pendingScrollJumpRef.current = true;
    // Deliberately keyed on conversationId alone, not initialMessages/
    // initialMembers too — those can get new array references on every
    // server round-trip for the *same* conversation (e.g. a revalidatePath
    // elsewhere), and re-running this on every such render would wipe out
    // an in-progress attachment for no reason (content itself is safe
    // either way, re-reading the same conversation's own unchanged draft).
    // Only an actual conversation switch should reset anything.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  // Saves the composer text on every change so it survives navigating away
  // (this component unmounting entirely, e.g. back to /messages) or an
  // outright page reload, not just an in-app conversation switch (handled
  // above by re-seeding content from the same store). Fires for the
  // programmatic clears too — handleSend blanks content the instant a send
  // starts, which this persists as "no draft" right away, and restores it
  // again through this same effect if that send goes on to fail.
  useEffect(() => {
    // The switch effect above just requested this run be skipped — content
    // here is still the *previous* conversation's leftover text (its own
    // setContent call hasn't landed yet), so persisting it now would
    // clobber the new conversation's draft. The re-render that setContent
    // triggers fires this effect again with the real value, un-skipped.
    if (skipNextDraftPersistRef.current) {
      skipNextDraftPersistRef.current = false;
      return;
    }
    setDraft(currentUserId, conversationId, content);
  }, [currentUserId, conversationId, content]);

  // Opens the conversation already scrolled to the newest message, not the
  // top of history — instant (not smooth) on the first mount and on every
  // conversation switch (pendingScrollJumpRef, set above), smooth for a new
  // message arriving in an already-open thread. useLayoutEffect so the
  // instant case happens before the browser paints — no visible flash of
  // the wrong scroll position first. This previously used
  // bottomRef.scrollIntoView({ behavior: "smooth" }) unconditionally on
  // mount, which animated the whole *page* (not just this panel) down to
  // the bottom, burying the header/Call button off-screen mid-animation
  // before the user saw it. Writing scrollTop directly on this panel's own
  // scroll container avoids that: it's instant (nothing to visually "bury"
  // anything with) and scoped to this element, so it can't propagate up to
  // page-level scroll the way scrollIntoView can.
  useLayoutEffect(() => {
    if (pendingScrollJumpRef.current) {
      pendingScrollJumpRef.current = false;
      const el = messagesContainerRef.current;
      if (el) el.scrollTop = el.scrollHeight;
      return;
    }
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    const prevIds = knownMessageIdsRef.current;
    const added = messages.filter((m) => !prevIds.has(m.id)).map((m) => m.id);
    knownMessageIdsRef.current = new Set(messages.map((m) => m.id));
    if (added.length === 0) return;
    setJustAddedIds(new Set(added));
    const timer = setTimeout(() => setJustAddedIds(new Set()), 400);
    return () => clearTimeout(timer);
  }, [messages]);

  /**
   * What a send carries for its file: a public-bucket URL as always, or, in a secret chat while the server's switch
   * covers it (privateMedia), keys of files uploaded to the private chat bucket (never a URL: there is none).
   */
  type UploadedMedia = {
    mediaUrl?: string;
    mediaThumbnailUrl?: string;
    mediaKey?: string;
    mediaThumbnailKey?: string;
  };

  /**
   * Whether this chat's new files go to the private chat bucket right now (see privateMediaScope). A send refused as a
   * mismatch carries the server's own answer for this chat's secret state (a switch changed after this page loaded):
   * it wins until the chat's secret state changes again.
   */
  const privateMedia =
    privateMediaHint && privateMediaHint.secretActive === secret.active
      ? privateMediaHint.value
      : composerUsesPrivateMedia(privateMediaScope, secret.active);
  // The attached photo/video starts uploading the moment it is picked (like the post composer), not on Send: a long
  // video's transfer overlaps the time spent writing a caption and reaching for Send. Removing or replacing it (or
  // leaving the chat) deletes that upload (discardUpload); a send takes it synchronously in handleSend before the
  // composer is cleared. Never for a view-once file: that one goes to its own bucket, only on Send.
  const eagerItems = useMemo(
    () =>
      viewOnceOn
        ? []
        : [
            ...(pendingImage ? [{ file: pendingImage, kind: privateMedia ? ("chat-image" as const) : ("message-image" as const) }] : []),
            ...(pendingVideo
              ? [{ file: pendingVideo, kind: privateMedia ? ("chat-video" as const) : ("message-video" as const), withThumb: true }]
              : []),
          ],
    [viewOnceOn, pendingImage, pendingVideo, privateMedia],
  );
  useEagerUploads(eagerItems);
  function notePrivateMediaHint(result: { privateMedia?: unknown }) {
    if (typeof result.privateMedia === "boolean") {
      setPrivateMediaHint({ secretActive: secret.active, value: result.privateMedia });
    }
  }

  async function uploadPendingMedia(): Promise<
    | { error: string }
    | { mediaType: "NONE" }
    | ({ mediaType: "VIDEO" } & UploadedMedia)
    | ({ mediaType: "IMAGE" } & UploadedMedia)
    | { mediaType: "GIF"; mediaUrl: string }
  > {
    if (pendingGif) {
      return { mediaType: "GIF", mediaUrl: pendingGif };
    }
    if (pendingImage) {
      const result = await uploadFileDirect(pendingImage, privateMedia ? "chat-image" : "message-image");
      if (!result.ok) return { error: result.error };
      return { mediaType: "IMAGE", ...(privateMedia ? { mediaKey: result.key } : { mediaUrl: result.publicUrl }) };
    }
    if (pendingVideo) {
      const result = await uploadMessageVideo(pendingVideo);
      if (!result.ok) return { error: result.error };
      return { mediaType: "VIDEO", ...result.media };
    }
    return { mediaType: "NONE" };
  }

  /** A chat video and its still frame (which sendMessage requires, for the chat image check). */
  async function uploadMessageVideo(
    file: File,
  ): Promise<{ ok: true; media: UploadedMedia } | { ok: false; error: string }> {
    // The still frame is captured from the local file and uploaded alongside the video, not after it. Picks up the upload useEagerUploads started when the video was attached (the frame's kind follows the video's:
    // thumbKindFor in upload-client.ts, chat-thumb for chat-video), or starts it now (a recording).
    const priv = privateMedia;
    const [videoResult, thumbnailResult] = await uploadVideoWithThumb(file, priv ? "chat-video" : "message-video");
    if (!videoResult.ok) return { ok: false, error: videoResult.error };
    return {
      ok: true,
      media: priv
        ? { mediaKey: videoResult.key, mediaThumbnailKey: thumbnailResult?.ok ? thumbnailResult.key : undefined }
        : {
            mediaUrl: videoResult.publicUrl,
            mediaThumbnailUrl: thumbnailResult?.ok ? thumbnailResult.publicUrl : undefined,
          },
    };
  }

  /**
   * A recording stopped (AudioRecorderModal / VideoRecorderModal with sendsOnStop): it is sent right away, with no
   * preview or extra Send. Under MIN_RECORDING_MS it is an accidental tap and is dropped. It takes the reply target
   * (if one is set) but never the typed text or a pending photo/video, which stay in the composer.
   */
  function sendRecording(kind: OutboxKind, file: File, info: RecordingInfo) {
    if (isAccidentalRecording(info.durationMs)) {
      setError(t.outbox.tooShort);
      return;
    }
    const replyTo = replyTarget;
    setReplyTarget(null);
    setError(null);
    const item = newOutboxItem({
      id: info.recordingId,
      conversationId,
      kind,
      file,
      durationMs: info.durationMs,
      replyToMessageId: replyTo?.id ?? null,
    });
    dispatchOutbox({ type: "add", item });
    void runOutboxItem(item);
  }

  /**
   * Uploads (unless an earlier attempt's upload is still usable) and sends one outbox item. Its id is sendMessage's
   * clientRequestId, so however many times this runs for one recording, it is stored once. Failures leave the item
   * on screen as "Not sent" with Retry and Discard; success puts the real message in the thread and removes it.
   */
  async function runOutboxItem(item: OutboxItem) {
    if (outboxInFlightRef.current.has(item.id)) return;
    outboxInFlightRef.current.add(item.id);
    const fail = (failure: OutboxFailure) => dispatchOutbox({ type: "failed", id: item.id, failure });
    try {
      let uploaded = item.uploaded;
      if (!uploaded) {
        try {
          if (item.kind === "AUDIO") {
            const result = await uploadFileDirect(item.file, privateMedia ? "chat-audio" : "message-audio");
            uploaded = result.ok ? (privateMedia ? { mediaKey: result.key } : { mediaUrl: result.publicUrl }) : null;
          } else {
            const result = await uploadMessageVideo(item.file);
            uploaded = result.ok ? result.media : null;
          }
        } catch {
          uploaded = null;
        }
        if (!uploaded) return fail("upload");
        dispatchOutbox({ type: "uploaded", id: item.id, uploaded });
      }
      const fd = new FormData();
      fd.set("conversationId", item.conversationId);
      fd.set("content", "");
      fd.set("mediaType", item.kind);
      if (uploaded.mediaUrl) fd.set("mediaUrl", uploaded.mediaUrl);
      if (uploaded.mediaThumbnailUrl) fd.set("mediaThumbnailUrl", uploaded.mediaThumbnailUrl);
      if (uploaded.mediaKey) fd.set("mediaKey", uploaded.mediaKey);
      if (uploaded.mediaThumbnailKey) fd.set("mediaThumbnailKey", uploaded.mediaThumbnailKey);
      if (item.replyToMessageId) fd.set("replyToMessageId", item.replyToMessageId);
      fd.set("clientRequestId", item.id);
      let result;
      try {
        result = await sendMessage(fd);
      } catch {
        return fail("network");
      }
      if (result.error) {
        const failure = outboxFailureFor(result.error);
        if (failure === "mode_changed") {
          notePrivateMediaHint(result);
          void secret.refresh();
        }
        fail(failure);
        if (failure === "hidden_locked") promptHiddenUnlock();
        return;
      }
      const message = result.message as MessageData | undefined;
      if (message) setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
      dispatchOutbox({ type: "remove", id: item.id });
      announce(t.sent);
    } finally {
      outboxInFlightRef.current.delete(item.id);
    }
  }

  function retryOutboxItem(item: OutboxItem) {
    if (item.phase !== "failed" || outboxInFlightRef.current.has(item.id)) return;
    dispatchOutbox({ type: "retry", id: item.id });
    void runOutboxItem({ ...item, phase: item.uploaded ? "sending" : "uploading", failure: null });
  }

  /** A full-shaped MessageData for the not-yet-confirmed bubble appended by handleSend below — see OPTIMISTIC_ID_PREFIX/isSendingMessage for how it's told apart from a real one. */
  function buildOptimisticMessage(params: {
    id: string;
    content: string;
    mediaType: MessageMediaType;
    mediaSrc: string | null;
    replyTo: MessageData | null;
  }): MessageData {
    return {
      id: params.id,
      senderId: currentUserId,
      content: params.content,
      mediaType: params.mediaType,
      mediaSrc: params.mediaSrc,
      posterSrc: null,
      moderationStatus: "PUBLISHED",
      deliveredAt: null,
      readAt: null,
      deletedForEveryoneAt: null,
      editedAt: null,
      createdAt: new Date(),
      reactions: [],
      corrections: [],
      story: null,
      isForwardedStory: false,
      forwarded: false,
      viewOnce: false,
      viewOnceOpenedAt: null,
      viewOnceExpiresAt: null,
      replyTo: params.replyTo
        ? {
            id: params.replyTo.id,
            content: params.replyTo.content,
            mediaType: params.replyTo.mediaType,
            deletedForEveryoneAt: params.replyTo.deletedForEveryoneAt,
            sender: {
              id: params.replyTo.senderId,
              name: members.find((m) => m.userId === params.replyTo!.senderId)?.name ?? null,
            },
          }
        : null,
    };
  }

  function toggleViewOnce() {
    if (!viewOnce && pendingVideo && pendingVideo.size > VIEW_ONCE_MAX_VIDEO_BYTES) {
      setError(t.errors.viewOnceVideoTooLarge);
      return;
    }
    setError(null);
    setViewOnce((v) => !v);
  }

  /**
   * Sends the pending photo/video as a view-once message: private upload, then sendViewOnceMessage. The bubble shown
   * meanwhile (and afterwards) is only the chip — the sender's thread never holds a preview of it. Whatever is typed
   * in the composer stays there: a view-once message carries no text.
   */
  function handleSendViewOnce() {
    const image = pendingImage;
    const video = image ? null : pendingVideo;
    const file = image ?? video;
    if (!file) return;
    if (video && video.size > VIEW_ONCE_MAX_VIDEO_BYTES) {
      setError(t.errors.viewOnceVideoTooLarge);
      return;
    }
    const replyTo = replyTarget;
    setPendingImage(null);
    setPendingVideo(null);
    setViewOnce(false);
    setReplyTarget(null);
    setError(null);

    const optimisticId = `${OPTIMISTIC_ID_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setMessages((prev) => [
      ...prev,
      {
        ...buildOptimisticMessage({
          id: optimisticId,
          content: "",
          mediaType: video ? "VIDEO" : "IMAGE",
          mediaSrc: null,
          replyTo,
        }),
        viewOnce: true,
      },
    ]);
    const dropOptimistic = () => setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
    function restore(message: string) {
      setError(message);
      setPendingImage(image);
      setPendingVideo(video);
      setViewOnce(true);
      setReplyTarget(replyTo);
      dropOptimistic();
    }

    startTransition(async () => {
      const uploaded = await uploadViewOnceMedia(file, conversationId);
      if (!uploaded.ok) {
        restore(viewOnceErrorMessage(t, uploaded.error));
        if (uploaded.error === "hidden_locked") promptHiddenUnlock();
        return;
      }
      let result;
      try {
        result = await sendViewOnceMessage({
          conversationId,
          objectKey: uploaded.objectKey,
          frameKey: uploaded.frameKey ?? undefined,
          mediaType: uploaded.mediaType,
          replyToMessageId: replyTo?.id,
        });
      } catch {
        restore(viewOnceErrorMessage(t, "network"));
        return;
      }
      if (result.error) {
        restore(viewOnceErrorMessage(t, result.error));
        if (result.error === "hidden_locked") promptHiddenUnlock();
        return;
      }
      await refetch();
      dropOptimistic();
      announce(t.sent);
    });
  }

  /**
   * Sends what is in the composer, or, with `list`, a shopping list built in ShoppingListSheet. Both go through
   * sendMessage (rate limit, membership, blocks, the hidden-chat lock, moderation, push); a list takes none of the
   * composer's own draft, attachments or reply target. For a list, a problem found before sending is returned (shown
   * in the sheet) instead of being set as the composer's error.
   *
   * Outside a secret chat a list is sent as a shared checklist (`checklist` field; the server stores its rows and
   * writes the message's one-line stand-in itself). In a secret chat the server must never hold readable items, so the
   * same list is sent as formatShoppingList's plain text instead, encrypted here like any typed message. The composer
   * and the sheet look and behave the same either way; only the sent message differs (plain lines, not tick boxes).
   */
  function handleSend(list?: { title: string; items: string[] }): string | null {
    const fromList = list !== undefined;
    if (isPending) return null;
    if (!fromList && viewOnceOn) {
      handleSendViewOnce();
      return null;
    }
    const listTitle = list ? list.title.trim() || t.composer.shoppingList.defaultTitle : "";
    const checklist = list && !secret.active ? normalizeChecklistInput({ title: listTitle, items: list.items }) : null;
    // The list as plain lines: what a secret chat gets, and what is kept as the composer's draft if the chat's PIN
    // unlock ran out (see hidden_locked below).
    const listPlainText = list ? formatShoppingList(listTitle, list.items, t.composer.shoppingList.defaultTitle) : "";
    if (fromList && !listPlainText) return t.composer.shoppingList.empty;
    const text = checklist ? checklistFallbackText(checklist.title) : fromList ? listPlainText : content.trim();
    const video = fromList ? null : pendingVideo;
    const image = fromList ? null : pendingImage;
    const gif = fromList ? null : pendingGif;
    if (!text && !video && !image && !gif) return null;
    // In a secret chat the text is encrypted before it leaves this device. If that can't happen, say so and stop -
    // never send it as readable text.
    if (text && secret.active) {
      const problem = utf8ByteLength(text) > E2EE_MAX_PLAINTEXT_BYTES ? t.errors.tooLong : !secret.canEncrypt ? t.errors.cantSendYet : null;
      if (problem) {
        if (fromList) return problem;
        setError(problem);
        return null;
      }
    }
    const replyTo = fromList ? null : replyTarget;
    // Takes the attachment's upload (already running since it was picked, see useEagerUploads above) NOW, in this tick:
    // clearing the composer below makes useEagerUploads discard any upload no send has taken, and a secret chat's text
    // is encrypted (async) before the upload would otherwise be awaited. uploadPendingMedia never rejects.
    const mediaUpload = fromList
      ? Promise.resolve({ mediaType: "NONE" } as const)
      : uploadPendingMedia().catch(() => ({ error: "upload_failed" }) as const);
    if (!fromList) {
      setContent("");
      setPendingVideo(null);
      setPendingImage(null);
      setPendingGif(null);
      setReplyTarget(null);
    }
    setError(null);
    if (fromList) setShoppingListOpen(false);

    // Puts back what this send took: the composer's text and attachments, or, for a list, nothing (its draft is only
    // cleared once it was sent, so reopening the sheet shows it again).
    function restoreDraft() {
      if (fromList) return;
      setContent(text);
      setPendingVideo(video);
      setPendingImage(image);
      setPendingGif(gif);
      setReplyTarget(replyTo);
    }

    // A fresh, independently-owned object URL for the optimistic bubble's
    // own preview — deliberately not the composer's pendingImagePreviewUrl
    // memo, which gets revoked the instant pendingImage is cleared above
    // (see that memo's paired cleanup effect); this one's lifecycle
    // belongs to this send attempt alone, revoked once the optimistic
    // bubble below is replaced or removed. Video/GIF don't get an
    // instant preview the same way (no cheap blob URL already at hand for
    // those) — that bubble briefly shows as text-only (or a bare "sending"
    // bubble for a caption-less attachment) until the real message swaps
    // in, rather than blocking the optimistic append entirely.
    const optimisticImageUrl = image ? URL.createObjectURL(image) : null;
    const optimisticId = `${OPTIMISTIC_ID_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const optimistic = buildOptimisticMessage({
      id: optimisticId,
      content: text,
      mediaType: image ? "IMAGE" : "NONE",
      mediaSrc: optimisticImageUrl,
      replyTo,
    });
    setMessages((prev) => [
      ...prev,
      checklist
        ? {
            ...optimistic,
            checklist: {
              id: optimisticId,
              title: checklist.title,
              items: checklist.items.map((itemText, i) => ({ id: `${optimisticId}-${i}`, text: itemText, checkedAt: null, checkedById: null })),
            },
          }
        : optimistic,
    ]);

    function settleOptimistic(replacement: MessageData | null) {
      setMessages((prev) =>
        replacement
          ? prev.map((m) => (m.id === optimisticId ? replacement : m))
          : prev.filter((m) => m.id !== optimisticId),
      );
      if (optimisticImageUrl) URL.revokeObjectURL(optimisticImageUrl);
    }

    startTransition(async () => {
      let wireContent = text;
      if (text && secret.active && !checklist) {
        try {
          wireContent = await secret.encrypt(text);
        } catch {
          setError(t.errors.notSent);
          restoreDraft();
          settleOptimistic(null);
          return;
        }
      }
      // A list send never takes the composer's attachments (mediaUpload is NONE for it).
      const media = await mediaUpload;
      if ("error" in media) {
        setError(t.errors.send);
        restoreDraft();
        settleOptimistic(null);
        return;
      }
      const fd = new FormData();
      fd.set("conversationId", conversationId);
      fd.set("content", wireContent);
      fd.set("mediaType", media.mediaType);
      if (media.mediaType !== "NONE") {
        if (media.mediaUrl) fd.set("mediaUrl", media.mediaUrl);
        if (media.mediaType === "VIDEO" || media.mediaType === "IMAGE") {
          if (media.mediaKey) fd.set("mediaKey", media.mediaKey);
        }
      }
      if (media.mediaType === "VIDEO") {
        if (media.mediaThumbnailUrl) fd.set("mediaThumbnailUrl", media.mediaThumbnailUrl);
        if (media.mediaThumbnailKey) fd.set("mediaThumbnailKey", media.mediaThumbnailKey);
      }
      if (replyTo) fd.set("replyToMessageId", replyTo.id);
      if (checklist) fd.set("checklist", JSON.stringify({ title: checklist.title, items: checklist.items }));
      let result;
      try {
        result = await sendMessage(fd);
      } catch {
        // A rejected server-action call (e.g. no connectivity) would
        // otherwise be an uncaught exception that crashes the whole page
        // instead of showing a normal composer error.
        setError(t.errors.network);
        restoreDraft();
        settleOptimistic(null);
        return;
      }
      if (result.error) {
        // not_supported_in_secret_chat: a checklist sent just as the chat became secret.
        const modeChanged =
          result.error === "plaintext_in_secret_chat" ||
          result.error === "not_a_secret_chat" ||
          result.error === "not_supported_in_secret_chat";
        // The other person just turned secret chat on/off: re-read the state so the next send is encrypted (or not) correctly.
        if (modeChanged) {
          notePrivateMediaHint(result);
          void secret.refresh();
        }
        setError(
          result.error === "rate_limited"
            ? t.errors.rateLimited
            : result.error === "blocked"
              ? t.errors.blocked
              : result.error === "hidden_locked"
                ? t.errors.hiddenLocked
              : result.error === "frame_required"
                ? t.errors.videoFrameRequired
              : modeChanged
                ? t.errors.modeChanged
                : t.errors.send,
        );
        restoreDraft();
        settleOptimistic(null);
        if (result.error === "hidden_locked") {
          // A list is kept as the composer's draft (when that is empty) so it survives the trip to the PIN prompt.
          if (fromList && !content.trim()) setContent(listPlainText);
          promptHiddenUnlock();
        }
        return;
      }
      settleOptimistic(result.message ? (result.message as MessageData) : null);
      if (fromList) setShoppingListDraft(emptyShoppingListDraft());
      announce(t.sent);
    });
    return null;
  }


  async function pickImage(file: File | undefined) {
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type)) {
      setError(t.errors.imageType);
      return;
    }
    // Resize before the size check — see post-composer.tsx's pickImages
    // for why (a raw phone photo routinely exceeds 25MB; the resized
    // version essentially never does).
    const resized = await resizeImageFile(file);
    if (resized.size > MAX_IMAGE_BYTES) {
      setError(t.errors.imageTooLarge);
      return;
    }
    setPendingVideo(null);
    setPendingGif(null);
    setError(null);
    setPendingImage(resized);
  }

  function pickVideoFile(file: File | undefined) {
    if (!file) return;
    if (!VIDEO_TYPES.includes(file.type)) {
      setError(ui.media.videoType);
      return;
    }
    if (file.size > MAX_VIDEO_UPLOAD_BYTES) {
      setError(ui.media.videoTooLarge);
      return;
    }
    setPendingImage(null);
    setPendingGif(null);
    setError(null);
    setPendingVideo(file);
  }

  function insertEmoji(emoji: string) {
    setContent((prev) => prev + emoji);
    textareaRef.current?.focus();
  }

  // Handles an image pasted straight from the keyboard (Gboard's own
  // suggestion strip, or a plain copy-paste) — same reasoning as
  // post-composer.tsx's own handlePaste, routed through the identical
  // pickImage() the picker/camera buttons already use.
  function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const file = e.clipboardData.files[0];
    if (!file) return;
    e.preventDefault();
    pickImage(file);
  }

  function appendDictatedText(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    setContent((prev) => (prev ? `${prev} ${trimmed}` : trimmed));
    textareaRef.current?.focus();
  }

  // Bubble callbacks: stable identities (functional updates only), so MessageBubble's memo holds across keystrokes.
  const handleDeleted = useCallback((messageId: string, mode: "me" | "everyone") => {
    setMessages((prev) =>
      mode === "me"
        ? prev.filter((m) => m.id !== messageId)
        : prev.map((m) => (m.id === messageId ? { ...m, deletedForEveryoneAt: new Date() } : m)),
    );
  }, []);

  const handleEdited = useCallback((updated: MessageData) => {
    setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
  }, []);

  const handleReacted = useCallback((messageId: string, reactions: { emoji: string; userId: string }[]) => {
    setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, reactions } : m)));
  }, []);

  const handleViewOnceOpened = useCallback((messageId: string) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === messageId && !m.viewOnceOpenedAt ? { ...m, viewOnceOpenedAt: new Date() } : m)),
    );
  }, []);

  const handleCorrected = useCallback((messageId: string, corrections: CorrectionData[]) => {
    setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, corrections } : m)));
  }, []);

  const handleForward = useCallback((message: MessageData) => {
    setForwardMessageId(message.id);
    setForwardOpen(true);
  }, []);

  const memberById = new Map(members.map((m) => [m.userId, m]));
  // "Delete for everyone" used to leave a "This message was deleted"
  // tombstone bubble in place — now it's fully invisible instead, same as
  // "delete for me" already was. The row itself stays in `messages` (the
  // server keeps a blanked-out record, and reply-quotes still point at it
  // via REPLY_TO_SELECT), it's just excluded from what actually renders.
  const visibleMessages = useMemo(() => messages.filter((m) => !m.deletedForEveryoneAt), [messages]);
  const lastMineIndex = isGroup ? visibleMessages.findLastIndex((m) => m.senderId === currentUserId) : -1;
  // Group chats: "Seen by …" under the sender's own latest message. Memoised for the same reason as shownMessages:
  // a fresh array per render would re-render that bubble on every keystroke.
  const lastMine = lastMineIndex >= 0 ? visibleMessages[lastMineIndex] : undefined;
  const lastMineSeenBy = useMemo(
    () =>
      lastMine
        ? members
            .filter((mem) => mem.userId !== currentUserId && mem.lastReadAt && mem.lastReadAt >= lastMine.createdAt)
            .map((mem) => mem.name)
        : undefined,
    [lastMine, members, currentUserId],
  );

  // Screen-reader announcement for a message that arrives while this thread
  // is open — the list itself is deliberately NOT a live region (every
  // reaction, edit, receipt tick and optimistic-send swap inside it would
  // be read out too). Only a message that genuinely ARRIVED while the
  // thread was open is spoken: its createdAt has to be later than both the
  // newest message present when this thread mounted and the last message
  // already announced.
  // "The newest incoming message's id changed" alone isn't that — it also
  // changes when the newest one is deleted for everyone (an older message
  // becomes "newest" again) and when a thread that mounted empty finishes
  // loading its history, and both used to be read out as if new.
  //
  // Written straight to the node from an effect rather than through state:
  // the mount-time floor needs the clock, which render can't read.
  const lastIncoming = visibleMessages.findLast((m) => m.senderId !== currentUserId);
  const lastIncomingId = lastIncoming?.id;
  const lastIncomingAt = lastIncoming ? new Date(lastIncoming.createdAt).getTime() : 0;
  const lastIncomingText = lastIncoming
    ? format(t.incoming, {
        name: memberById.get(lastIncoming.senderId)?.name ?? conversationLabel,
        text:
          lastIncoming.moderationStatus === "PUBLISHED"
            ? replyPreviewText(viewOf(lastIncoming), t.bubble)
            : t.newMessage,
      })
    : "";
  const newestAt = messages.reduce((max, m) => Math.max(max, new Date(m.createdAt).getTime()), 0);
  const incomingAnnouncerRef = useRef<HTMLParagraphElement>(null);
  const incomingAnnouncedRef = useRef<{ floor: number; id: string | undefined } | null>(null);
  useEffect(() => {
    const node = incomingAnnouncerRef.current;
    if (!incomingAnnouncedRef.current) {
      // First run is the mount itself — whatever is already here is history.
      // The floor is the newest message's own (server) timestamp, not this
      // device's clock: a phone running ahead of the server would otherwise
      // silence every arrival for as long as it's ahead. Only an empty
      // thread falls back to the clock, so history loaded later stays quiet.
      incomingAnnouncedRef.current = { floor: newestAt || Date.now(), id: undefined };
      return;
    }
    const announced = incomingAnnouncedRef.current;
    if (!node || !lastIncomingId) return;
    if (lastIncomingId === announced.id) {
      // Same message, different text: a secret-chat message whose
      // decryption finished after it was first announced.
      if (node.textContent !== lastIncomingText) node.textContent = lastIncomingText;
      return;
    }
    if (lastIncomingAt <= announced.floor) return;
    announced.floor = lastIncomingAt;
    announced.id = lastIncomingId;
    node.textContent = lastIncomingText;
  }, [lastIncomingId, lastIncomingAt, lastIncomingText, newestAt]);

  const viewOnceToggle = viewOnceAvailable ? (
    <button
      type="button"
      role="switch"
      aria-checked={viewOnceOn}
      onClick={toggleViewOnce}
      title={t.composer.viewOnceHint}
      className={cn(
        "flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[0.6875rem] font-medium",
        viewOnceOn ? "border-accent bg-accent text-accent-ink" : "border-line text-foreground-soft hover:bg-line",
      )}
    >
      <Eye size={13} aria-hidden />
      {t.composer.viewOnce}
    </button>
  ) : null;

  return (
    // Viewport minus the top bar and the bottom tab bar — their shared
    // height variables (globals.css) rather than a literal 8rem, because
    // those bars stop growing with the iOS text size while rem does not.
    // Identical (128px) at a 16px root.
    <div className="flex h-[calc(100dvh-var(--top-bar-height)-var(--tab-bar-height))] flex-col">
      {!isGroup && <SecretChatBar secret={secret} peerName={conversationLabel} />}
      {forwardMessageId && (
        <ForwardMessageSheet
          messageId={forwardMessageId}
          open={forwardOpen}
          onClose={() => setForwardOpen(false)}
          onHiddenLocked={promptHiddenUnlock}
        />
      )}
      {/* ph-no-capture: this is message text too, and session replay
          records the DOM, not just what's visible — see the bubble's own
          ph-no-capture comment. */}
      <p ref={incomingAnnouncerRef} role="status" className="ph-no-capture sr-only" />
      <div ref={messagesContainerRef} className="flex-1 space-y-0.5 overflow-y-auto rounded-xl border border-line bg-background p-4">
        {visibleMessages.map((m, i) => {
          const mine = m.senderId === currentUserId;
          const prev = visibleMessages[i - 1];
          const showDateSeparator =
            !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
          const grouped = Boolean(prev && prev.senderId === m.senderId && !showDateSeparator);
          const sender = isGroup && !mine && !grouped ? memberById.get(m.senderId) : undefined;
          const seenByNames = i === lastMineIndex ? lastMineSeenBy : undefined;
          return (
            <div key={m.id}>
              {showDateSeparator && (
                <div className="my-4 flex items-center justify-center">
                  <span className="rounded-full border border-line bg-surface px-3 py-1 text-[0.6875rem] font-medium text-foreground-soft">
                    {formatDaySeparator(m.createdAt, locale, ui.time)}
                  </span>
                </div>
              )}
              <div
                className={cn(
                  "flex",
                  mine ? "justify-end" : "justify-start",
                  showDateSeparator ? "mt-1" : grouped ? "mt-0.5" : "mt-3",
                  justAddedIds.has(m.id) && "animate-message-in",
                )}
              >
                <MessageBubble
                  message={shownMessages.get(m) ?? viewOf(m)}
                  secretActive={secret.active}
                  encryptForEdit={secret.encrypt}
                  mine={mine}
                  currentUserId={currentUserId}
                  sender={sender}
                  seenByNames={seenByNames}
                  onDeleted={handleDeleted}
                  onEdited={handleEdited}
                  onReacted={handleReacted}
                  onCorrected={handleCorrected}
                  onReply={setReplyTarget}
                  onForward={handleForward}
                  onViewOnceOpened={handleViewOnceOpened}
                  onHiddenLocked={promptHiddenUnlock}
                  giftsEnabled={gifts?.enabled ?? false}
                  onOpenGame={openGame}
                  conversationId={conversationId}
                />
              </div>
            </div>
          );
        })}
        {outbox
          .filter((item) => item.conversationId === conversationId)
          .map((item) => (
            <OutboxBubble
              key={item.id}
              item={item}
              t={t}
              onRetry={() => retryOutboxItem(item)}
              onDiscard={() => dispatchOutbox({ type: "remove", id: item.id })}
            />
          ))}
        {messages.length === 0 && outbox.length === 0 && (
          <p className="text-sm text-foreground-soft">
            {isGroup ? t.emptyGroup : t.empty}
          </p>
        )}
        <div ref={bottomRef} />
      </div>

      {replyTarget && (
        // relative + z-[60] keeps this above the emoji picker's portaled
        // z-50 overlay, which can open upward far enough to otherwise cover
        // this banner when the composer sits near the bottom of a short
        // viewport (e.g. with the on-screen keyboard open) — losing sight of
        // who you're replying to, or the cancel button, mid-pick.
        <div className="ph-no-capture relative z-[60] mt-3 flex items-center gap-2 rounded-lg border border-line bg-background px-3 py-2 text-xs">
          <Reply size={14} className="shrink-0 text-accent rtl:-scale-x-100" />
          <div className="min-w-0 flex-1">
            <p className="font-medium text-accent">
              {replyTarget.senderId === currentUserId
                ? t.composer.replyingToSelf
                : memberById.has(replyTarget.senderId)
                  ? format(t.composer.replyingTo, { name: memberById.get(replyTarget.senderId)!.name })
                  : t.composer.replyingToUnknown}
            </p>
            <p dir="auto" className="truncate text-foreground-soft">{replyPreviewText(replyTarget, t.bubble)}</p>
          </div>
          <button
            type="button"
            onClick={() => setReplyTarget(null)}
            aria-label={t.composer.cancelReply}
            className="p-2 -m-2 text-danger"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {pendingVideo && (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-xs">
          <Video size={14} className="shrink-0 text-foreground-soft" />
          <span className="flex-1 truncate">{viewOnceOn ? t.composer.viewOnceVideo : t.composer.videoReady}</span>
          {viewOnceToggle}
          <button
            type="button"
            onClick={() => {
              setPendingVideo(null);
              setViewOnce(false);
            }}
            aria-label={t.composer.removeVideo}
            className="p-2 -m-2 text-danger"
          >
            <X size={14} />
          </button>
        </div>
      )}
      {pendingImage && pendingImagePreviewUrl && (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-xs">
          {/* eslint-disable-next-line @next/next/no-img-element -- local blob: preview, not an optimizable remote image */}
          <img src={pendingImagePreviewUrl} alt="" className="h-8 w-8 shrink-0 rounded object-cover" />
          <span className="flex-1 truncate">{viewOnceOn ? t.composer.viewOncePhoto : t.composer.photoReady}</span>
          {viewOnceToggle}
          <button
            type="button"
            onClick={() => {
              setPendingImage(null);
              setViewOnce(false);
            }}
            aria-label={t.composer.removePhoto}
            className="p-2 -m-2 text-danger"
          >
            <X size={14} />
          </button>
        </div>
      )}
      {pendingGif && (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-xs">
          {/* eslint-disable-next-line @next/next/no-img-element -- Giphy-hosted preview, not a local/optimizable asset */}
          <img src={pendingGif} alt="" className="h-8 w-8 shrink-0 rounded object-cover" />
          <span className="flex-1 truncate">{t.composer.gifReady}</span>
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

      {/* Digital gifts (Phase A): a dismissible suggestion on the other person's occasion day only (birthday, an
          anniversary both opted in to, ...). Never in a secret chat, exactly like the gift button below. */}
      {gifts?.recipient && !secret.active && (
        <GiftOccasionChip recipientId={gifts.recipient.id} recipientName={gifts.recipient.name} conversationId={conversationId} />
      )}

      <EmojiTypeSuggestions text={content} onSelect={insertEmoji} />

      {/* Mirrors the Post composer's own shape (post-composer.tsx: a
          bordered textarea, then a plain icon row underneath split
          left/right) instead of the WhatsApp/Instagram-style rounded pill
          this replaced, so Post and Messages read as one consistent
          composer design. Every capability is kept, just regrouped into
          that shape: attach-photo/attach-video/emoji/GIF/dictate sit in
          the icon row exactly like Post's equivalents, and the single
          circular action button on the right still toggles record ↔ send
          — idle (nothing typed, nothing attached) means "record a voice
          note", anything typed or attached means "send". */}
      <div className="mt-3">
        <input
          ref={imageInputRef}
          type="file"
          accept={IMAGE_TYPES.join(",")}
          className="hidden"
          onChange={(e) => {
            markNativePickerInactive();
            pickImage(e.target.files?.[0]);
            // Without this, re-picking the exact same file (the natural
            // retry after a failed upload/send — it's right there, most
            // recent in the picker) never fires another change event, since
            // the input's value hasn't changed — the second attempt looks
            // like nothing happened at all. Same fix as avatar-upload.tsx/
            // muse-composer.tsx/story-upload-modal.tsx's own file inputs.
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
            pickImage(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <input
          ref={videoFileInputRef}
          type="file"
          accept={VIDEO_TYPES.join(",")}
          className="hidden"
          onChange={(e) => {
            markNativePickerInactive();
            pickVideoFile(e.target.files?.[0]);
            // See the imageInputRef input above — same fix, same reason:
            // retrying a failed video upload/send with the same file
            // picked again would otherwise never re-fire this handler.
            e.target.value = "";
          }}
        />
        <textarea
          ref={textareaRef}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          // Kept across a stale-build reload only when the text is all there is: a reply target isn't saved with it.
          data-reload-draft={draftSurvivesReload && !replyTarget ? RELOAD_DRAFT_KEPT : undefined}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
          onPaste={handlePaste}
          maxLength={4000}
          rows={1}
          placeholder={
            viewOnceOn
              ? t.composer.viewOncePlaceholder
              : pendingVideo || pendingImage || pendingGif
              ? t.composer.captionPlaceholder
              : format(t.composer.placeholder, { name: conversationLabel })
          }
          aria-label={
            pendingVideo || pendingImage || pendingGif
              ? t.composer.captionLabel
              : format(t.composer.label, { name: conversationLabel })
          }
          // Follows what is being typed; while empty, the placeholder (in the page's language) decides.
          dir="auto"
          className="max-h-32 w-full resize-none rounded-lg border border-line bg-background px-3 py-2 text-sm outline-none focus:border-accent"
        />
        <EmojiTypeSuggestions text={content} onSelect={insertEmoji} />
        {/* The tool group wraps (min-w-0 + flex-wrap) so that at a large
            iOS text size, where these rem-sized buttons no longer fit on
            one line, they take a second line instead of pushing the Send
            button off the right edge of the screen. */}
        <div className="mt-2 flex items-center justify-between gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <MediaPickerButton
              icon={<ImagePlus size={16} />}
              title={t.composer.addPhoto}
              options={[
                {
                  label: ui.media.uploadFromDevice,
                  icon: <Upload size={14} />,
                  onSelect: () => {
                    openFilePicker(imageInputRef.current);
                  },
                },
                {
                  label: t.composer.takePhoto,
                  icon: <Camera size={14} />,
                  onSelect: () => {
                    openFilePicker(cameraInputRef.current);
                  },
                },
              ]}
            />
            <MediaPickerButton
              icon={<Video size={16} />}
              title={ui.media.addVideo}
              options={[
                {
                  label: ui.media.uploadFromDevice,
                  icon: <Upload size={14} />,
                  onSelect: () => {
                    openFilePicker(videoFileInputRef.current);
                  },
                },
                {
                  label: ui.media.recordLive,
                  icon: <Circle size={14} className="text-danger" fill="currentColor" />,
                  onSelect: () => {
                    setShowVideoRecorder(true);
                  },
                },
              ]}
            />
            <EmojiPickerButton onSelect={insertEmoji} />
            <GifPickerButton
              onSelect={(gifUrl) => {
                setPendingVideo(null);
                setPendingImage(null);
                setPendingGif(gifUrl);
              }}
            />
            {/* Digital gifts: only where the page says gifts are on for both people, and never in a secret chat (a
                gift card is written by the server, which can't encrypt it; createGiftIntent refuses one anyway). */}
            {gifts?.recipient && !secret.active && (
              <SendGiftButton
                iconOnly
                recipientId={gifts.recipient.id}
                recipientName={gifts.recipient.name}
                place={{ context: "CHAT", conversationId }}
                className="rounded-lg p-2.5 -m-1 text-foreground-soft hover:bg-line"
              />
            )}
            {/* Lost in Translation: 1:1 chats with an eligible connection only, never in a secret chat (the server
                writes the card, which it can't encrypt; the actions refuse a secret chat too). */}
            {lostInTranslation && !secret.active && !viewOnceOn && (
              <button
                type="button"
                onClick={startGame}
                disabled={isPending || litStarting}
                title={litText.composerButton}
                aria-label={litText.composerButton}
                className="rounded-lg p-2.5 -m-1 text-foreground-soft hover:bg-line disabled:opacity-40"
              >
                <Languages size={16} />
              </button>
            )}
            {/* Shopping list: sent as one ordinary text message through handleSend, so it is the same in every chat
                (secret or not). Not offered while a view-once photo/video is pending, which can't carry text. */}
            {!viewOnceOn && (
              <button
                type="button"
                onClick={() => setShoppingListOpen(true)}
                disabled={isPending}
                title={t.composer.shoppingList.button}
                aria-label={t.composer.shoppingList.button}
                className="rounded-lg p-2.5 -m-1 text-foreground-soft hover:bg-line disabled:opacity-40"
              >
                <ShoppingCart size={16} />
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowDictation(true)}
              disabled={showDictation}
              title={ui.dictation.button}
              aria-label={ui.dictation.button}
              className="rounded-lg p-2.5 -m-1 text-foreground-soft hover:bg-line disabled:opacity-40"
            >
              <Mic size={16} />
            </button>
          </div>
          {content.trim() || pendingVideo || pendingImage || pendingGif ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() => handleSend()}
              aria-label={t.composer.send}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent text-accent-ink disabled:opacity-50"
            >
              <Send size={17} className="rtl:-scale-x-100" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowAudioRecorder(true)}
              title={t.composer.recordVoice}
              aria-label={t.composer.recordVoice}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent text-accent-ink"
            >
              <Mic size={18} />
            </button>
          )}
        </div>
      </div>
      {error && <p role="alert" className="mt-1 text-xs text-danger">{error}</p>}

      {lostInTranslation || litGameId ? (
        <LostInTranslationSheet
          conversationId={conversationId}
          viewerId={currentUserId}
          gameId={litGameId}
          open={litOpen}
          onClose={() => setLitOpen(false)}
          onGameChange={openGame}
          onHiddenLocked={promptHiddenUnlock}
        />
      ) : null}

      <ShoppingListSheet
        open={shoppingListOpen}
        onClose={() => setShoppingListOpen(false)}
        draft={shoppingListDraft}
        onDraftChange={setShoppingListDraft}
        onSend={(list) => handleSend(list)}
        sending={isPending}
        t={t.composer.shoppingList}
      />

      {showDictation && (
        <DictationRecorder
          onTranscribed={appendDictatedText}
          onError={(code) => setError(dictationErrorMessage(ui.dictation.errors, code))}
          onDone={() => setShowDictation(false)}
        />
      )}

      {/* A recording sends itself when it stops (sendRecording); Cancel or closing the sheet discards it. */}
      <AudioRecorderModal
        open={showAudioRecorder}
        maxSeconds={MAX_AUDIO_NOTE_SECONDS}
        sendsOnStop
        onClose={() => setShowAudioRecorder(false)}
        onRecorded={(file, info) => {
          setShowAudioRecorder(false);
          sendRecording("AUDIO", file, info);
        }}
      />
      <VideoRecorderModal
        open={showVideoRecorder}
        maxSeconds={MAX_VIDEO_NOTE_SECONDS}
        sendsOnStop
        onClose={() => setShowVideoRecorder(false)}
        onRecorded={(file, info) => {
          setShowVideoRecorder(false);
          sendRecording("VIDEO", file, info);
        }}
      />
    </div>
  );
}
