"use client";

import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type MouseEvent as ReactMouseEvent,
  type UIEvent,
} from "react";
import Link from "next/link";
import { inAppPathFor } from "@/lib/app-links";
import { Calendar, ChevronDown, ChevronUp, ExternalLink, Heart, Lock, Maximize2, MapPin, MessageSquare, Music2, Pause, Play, Repeat2, Share2, Users, Volume2, VolumeX } from "lucide-react";
import { Lightbox } from "@/components/lightbox";
import { LikersModal } from "@/components/likers-modal";
import { ShareModal } from "@/components/share-modal";
import { toggleLike, togglePostReaction } from "@/app/actions/likes";
import { announceLikeGroup, useLikeGroupSync } from "@/lib/like-group-sync";
import { HeartBurstLayer } from "@/components/heart-burst-layer";
import { useHeartBurst } from "@/lib/use-heart-burst";
import {
  armSecondTapGuard,
  createDoubleTapDetector,
  createVideoTapToggle,
  doubleTapNeedsLike,
  DOUBLE_TAP_MS,
  hasActiveTextSelection,
  isDoubleTapIgnoredTarget,
} from "@/lib/heart-burst";
import { useGuestPreview } from "@/components/guest-preview";
import { editPost } from "@/app/actions/posts";
import { EventRsvpButtons, useEventRsvp, useRsvpCountsLine } from "@/components/event-rsvp";
import type { RsvpStatus } from "@/lib/rsvp";
import { eventTitle } from "@/lib/circle-events";
import { CircleEventDetails } from "@/components/circle-event-details";
import type { CircleEventChange } from "@/components/circle-event-panel";
import { repost } from "@/app/actions/reposts";
import { getPostComments } from "@/app/actions/comments";
import { cn, markImageLoadedIfComplete } from "@/lib/utils";
import { usePinchZoom } from "@/lib/use-pinch-zoom";
import { isEmojiOnly } from "@/lib/emoji";
import { PostOptionsMenu } from "@/components/post-options-menu";
import { TrustBadge } from "@/components/trust-badge";
import { UserLink } from "@/components/user-link";
import { SubscribeButton } from "@/components/subscribe-button";
import { PostConnectPopover } from "@/components/post-connect-popover";
import { TruncatedText } from "@/components/truncated-text";
import { StyledPostText } from "@/components/styled-post-text";
import { PostBackgroundPicker } from "@/components/post-background-picker";
import {
  STYLED_POST_MAX_CHARS,
  isPostBackgroundKey,
  postBackgroundStyle,
  type PostBackgroundKey,
} from "@/lib/post-backgrounds";
import { musicReplacesVideoSound, postMusicKey, type PostMusicKey } from "@/lib/post-music";
import { unlockPostMusic, useVideoMusic } from "@/lib/post-music-player";
import { PostMusicChip } from "@/components/post-music-chip";
import { PostMusicPicker } from "@/components/post-music-picker";
import { VideoFrame, useVideoRatio } from "@/components/video-frame";
import { EmojiPickerButton } from "@/components/emoji-picker-button";
import { EmojiTypeSuggestions } from "@/components/emoji-type-suggestions";
import { ReactionBar } from "@/components/reaction-bar";
import type { ReactionSummary } from "@/lib/reactions";
import { CommentComposer } from "@/components/comment-composer";
import { CommentList } from "@/components/comment-list";
import { LinkSafetyModal } from "@/components/link-safety-modal";
import { embedPublicUrl, embedSrc, type EmbedProvider } from "@/lib/video-embed";
import { QUICK_REACTIONS } from "@/lib/emoji";
import { formatDateTime } from "@/lib/format-date";
import { useUiText, useShellText } from "@/components/ui-text";
import { useAutoplayOnView } from "@/lib/use-autoplay-on-view";
import { useNetworkQuality } from "@/lib/network-quality-client";
import { useStopEmbedOnScrollOut } from "@/lib/use-stop-embed-on-scroll-out";
import { useFeedVideoMuted } from "@/lib/feed-video-mute";
import type { FlatComment } from "@/lib/comment-tree";
import { useFeedText } from "@/components/feed-text";
import { useContentTranslation } from "@/components/content-translation";
import { format, plural, aroundPlaceholder, intlLocale } from "@/lib/i18n/locales";
import type { ConnectionStatus } from "@/lib/engagement-status";
import { opensInMuse, type MuseSeedPost } from "@/lib/muse-from-feed";
import type { PostMediaType as MediaType } from "@/generated/prisma/enums";

/**
 * Every other provider here (YouTube/Vimeo/Dailymotion) is a landscape
 * player that's happy in a 16:9 box, but TikTok and Instagram Reels are
 * natively portrait, a Facebook Reel is exactly as portrait as those two,
 * and an Instagram feed post is closer to square — forcing any of those
 * into aspect-video squeezed their embed page's own responsive layout into
 * the wrong shape, which is what made them appear to "slide"/scroll inside
 * the card instead of sitting still (confirmed live — see the sandbox
 * comment on the iframe below re: Instagram's embed.js already fighting
 * the container). Matching the container to the embed's actual native
 * aspect ratio is what actually fixes that, not any scroll/touch CSS on
 * the iframe itself.
 *
 * REAL BUG, confirmed live (2026-09-28): Facebook was left out of the
 * portrait special-case even though video-embed.ts's own FACEBOOK_ID
 * already recognizes `reel/<id>` as a distinct URL shape — a Facebook
 * Reel squeezed into a 16:9 box doesn't just look wrong, the mismatch
 * between Facebook's own internal layout (sized for its real 9:16 content)
 * and this container's reported (wrong) dimensions put its actual
 * play/next-video hit targets somewhere other than where they visually
 * appeared, so a tap aimed at "play" could land on a different control
 * entirely — reported as "jumps to other video when tap to play." Same
 * root cause as the "not displaying content properly/fully" complaint,
 * not two separate bugs.
 */
function embedContainerClass(provider: EmbedProvider, id: string): string {
  if (provider === "TIKTOK") return "aspect-[9/16] max-h-[70vh] mx-auto";
  if (provider === "INSTAGRAM") {
    return id.startsWith("reel/") ? "aspect-[9/16] max-h-[70vh] mx-auto" : "aspect-square max-w-md mx-auto";
  }
  if (provider === "FACEBOOK" && id.startsWith("reel/")) {
    return "aspect-[9/16] max-h-[70vh] mx-auto";
  }
  return "aspect-video";
}

type EmbeddedPost = {
  id: string;
  content: string;
  mediaType: MediaType;
  mediaUrls: string[];
  // A multi-photo post's siblings (own id + single mediaUrl each, in
  // carousel order — see attachViewerState in post-card-data.ts), present
  // only on this post's own top-level engagement target. Left undefined
  // (never populated) on a repost/share's embedded original — that nested
  // object is passed through unenriched, so it degrades to showing just its
  // own lead photo, no carousel, rather than a stale/wrong one; every
  // MediaBlock read of this is written to tolerate that.
  albumPhotos?: { id: string; url: string }[];
  videoUrl: string | null;
  videoThumbnailUrl: string | null;
  videoDurationSeconds: number | null;
  embedProvider: EmbedProvider | null;
  embedId: string | null;
  linkUrl: string | null;
  /** A colored-background text post's or video frame's preset key (src/lib/post-backgrounds.ts); null/absent if none. */
  backgroundStyle?: string | null;
  /** Optional built-in music (src/lib/post-music.ts); null/absent (or a key no longer in the catalogue) = none. */
  musicTrack?: string | null;
  eventAt: Date | null;
  eventLocation: string | null;
  // A Circle post's Circle (an event there gets "Event details"), and an organizer's cancel / reschedule of an event
  // (actions/circle-events.ts). Optional: absent on rows that predate them, read as "none".
  circleId?: string | null;
  eventCancelledAt?: Date | null;
  eventCancelReason?: string | null;
  eventRescheduledAt?: Date | null;
  eventRescheduleReason?: string | null;
  eventPreviousAt?: Date | null;
  createdAt: Date;
  editedAt: Date | null;
  author: {
    id: string;
    name: string | null;
    username: string | null;
    avatarUrl: string | null;
    trustBand: string;
    openToIntents: string[];
  };
};

export type PostCardData = EmbeddedPost & {
  // Everyone/Friends only/Private, as chosen in the composer — always
  // PUBLIC for a Circle post (membership is that post's real boundary).
  visibility: "PUBLIC" | "CONNECTIONS_ONLY" | "PRIVATE";
  // True for a PRIVATE Circle's (or a private channel's) post — members-only, so it can't be reposted or shared out.
  // A PUBLIC Circle's post is general/public and stays shareable.
  membersOnly?: boolean;
  /** Set when this post shares one like count with the same video on Muse (src/lib/like-groups.ts). */
  likeGroupId?: string | null;
  /** False on an album photo other than the lead: the album's one track can only be changed on the lead. */
  musicEditable?: boolean;
  likeCount: number;
  commentCount: number;
  repostCount: number;
  shareCount: number;
  rsvpCount: number;
  maybeCount: number;
  reactions: ReactionSummary[];
  likedByMe: boolean;
  repostedByMe: boolean;
  /** The viewer's own reply to this event: Going, Maybe or none. */
  myRsvp: RsvpStatus | null;
  repostOf: EmbeddedPost | null;
  sharedPost: EmbeddedPost | null;
  connectionStatus: ConnectionStatus;
  connectionIsRequester: boolean;
  conversationId: string | null;
  subscribedByMe: boolean;
};

// Only rendered for a non-default audience — PUBLIC (the common case) shows
// nothing, same as most apps only badging the restricted options.
function PostVisibilityBadge({ visibility }: { visibility: PostCardData["visibility"] }) {
  const { t } = useFeedText();
  if (visibility === "CONNECTIONS_ONLY") {
    return (
      <span title={t.post.friendsOnly} role="img" aria-label={t.post.friendsOnly} className="text-foreground-soft">
        <Users size={13} />
      </span>
    );
  }
  if (visibility === "PRIVATE") {
    return (
      <span title={t.post.private} role="img" aria-label={t.post.private} className="text-foreground-soft">
        <Lock size={13} />
      </span>
    );
  }
  return null;
}

/** An event's start and any cancel / reschedule, as the card shows them (kept in state so a change made here shows). */
type EventInfo = {
  eventAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  rescheduledAt: Date | null;
  rescheduleReason: string | null;
  previousAt: Date | null;
};

function eventInfoOf(post: EmbeddedPost): EventInfo {
  return {
    eventAt: post.eventAt,
    cancelledAt: post.eventCancelledAt ?? null,
    cancelReason: post.eventCancelReason ?? null,
    rescheduledAt: post.eventRescheduledAt ?? null,
    rescheduleReason: post.eventRescheduleReason ?? null,
    previousAt: post.eventPreviousAt ?? null,
  };
}

function applyEventChange(info: EventInfo, change: CircleEventChange): EventInfo {
  if (change.kind === "cancelled") return { ...info, cancelledAt: change.at, cancelReason: change.reason };
  return {
    ...info,
    eventAt: change.eventAt,
    rescheduledAt: change.at,
    rescheduleReason: change.reason,
    previousAt: change.from,
  };
}

const EVENT_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
};

function EventBlock({
  post,
  info,
  rsvp,
  detailsOpen,
  onToggleDetails,
}: {
  post: EmbeddedPost;
  info: EventInfo;
  rsvp: ReturnType<typeof useEventRsvp>;
  /** Undefined when the card offers no "Event details" (not a Circle event, or the panel is already on the page). */
  detailsOpen?: boolean;
  onToggleDetails?: () => void;
}) {
  const { locale } = useFeedText();
  const { t: ui } = useUiText();
  const ev = ui.events;
  const countsLine = useRsvpCountsLine(rsvp.counts);
  if (!info.eventAt) return null;
  const replied = rsvp.counts.going + rsvp.counts.maybe > 0;
  const cancelled = !!info.cancelledAt;
  return (
    <div className="mt-2 rounded-lg border border-line bg-background px-3 py-2">
      {cancelled ? (
        <div className="mb-1.5">
          <span className="inline-block rounded-full bg-danger px-2 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wide text-white rtl:tracking-normal">
            {ev.cancelledBadge}
          </span>
          <p className="mt-1 text-xs font-medium text-danger">{ev.cancelledNote}</p>
          {info.cancelReason && (
            <p dir="auto" className="mt-0.5 whitespace-pre-wrap break-words text-xs text-foreground-soft">
              {format(ev.reasonQuote, { reason: info.cancelReason })}
            </p>
          )}
        </div>
      ) : (
        info.rescheduledAt && (
          <div className="mb-1.5">
            <span className="inline-block rounded-full bg-accent/15 px-2 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wide text-accent rtl:tracking-normal">
              {ev.rescheduledBadge}
            </span>
            {info.previousAt && (
              <p className="mt-1 text-xs text-foreground-soft" suppressHydrationWarning>
                {format(ev.movedFrom, { when: info.previousAt.toLocaleString(intlLocale(locale) ?? [], EVENT_TIME_FORMAT) })}
              </p>
            )}
            {info.rescheduleReason && (
              <p dir="auto" className="mt-0.5 whitespace-pre-wrap break-words text-xs text-foreground-soft">
                {format(ev.reasonQuote, { reason: info.rescheduleReason })}
              </p>
            )}
          </div>
        )
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
      <div className={cn("min-w-0 text-xs text-foreground-soft", cancelled && "line-through")}>
        <div className="flex items-center gap-1.5">
          <Calendar size={13} />
          {/* toLocaleString depends on the runtime's timezone, which differs
              between the server (render) and the browser (hydration) —
              suppressHydrationWarning tells React that's expected here
              rather than a real mismatch; the viewer's own local time
              (post-hydration) is what should win anyway. */}
          <span suppressHydrationWarning>
            {info.eventAt.toLocaleString(intlLocale(locale) ?? [], EVENT_TIME_FORMAT)}
          </span>
        </div>
        {post.eventLocation && (
          <div className="mt-0.5 flex items-center gap-1.5">
            <MapPin size={13} className="shrink-0" />
            <span dir="auto" className="break-words">{post.eventLocation}</span>
          </div>
        )}
      </div>
      {!cancelled && (
        <EventRsvpButtons
          status={rsvp.status}
          isPending={rsvp.isPending}
          onChoose={rsvp.choose}
          title={eventTitle(post.content) || ev.untitled}
        />
      )}
      </div>
      {replied && (
        <p className="mt-1 text-xs text-foreground-soft" aria-live="polite">
          {countsLine}
        </p>
      )}
      {rsvp.error && (
        <p role="alert" className="mt-1 text-xs text-danger">
          {rsvp.error}
        </p>
      )}
      {onToggleDetails && (
        <button
          type="button"
          onClick={onToggleDetails}
          aria-expanded={detailsOpen}
          className="mt-1.5 flex items-center gap-1 text-xs font-medium text-accent hover:underline"
        >
          {detailsOpen ? <ChevronUp size={13} aria-hidden /> : <ChevronDown size={13} aria-hidden />}
          {detailsOpen ? ev.hideDetails : ev.detailsLong}
        </button>
      )}
    </div>
  );
}

/**
 * A multi-photo post's own carousel — one photo at a time, native
 * touch-swipe via scroll-snap (no library/JS drag handling needed), a dot
 * per photo. Each photo is a real `<Link>` to *its own* /post/[id], not a
 * zoom modal like a single-image post's tap-to-open (Lightbox, in
 * MediaBlock below): every photo in the set is its own fully independent
 * post — its own like/comment/repost/share — so opening one means
 * navigating to it, not just viewing it bigger in place. The dots track
 * scroll position (onScroll), not clicks, so they stay correct if the
 * viewer swipes past them directly.
 */
// Smaller ceiling than the full Lightbox (8x) — this is a quick in-place
// preview layered on a carousel photo that still has to double as a tap
// target for navigating to that photo's own post, not the primary zoom
// surface (opening the Lightbox from a single-image post still gets the
// full zoom range).
const ALBUM_PHOTO_MAX_SCALE = 4;
const ALBUM_PHOTO_DOUBLE_TAP_SCALE = 2.5;

/**
 * Wraps one AlbumCarousel photo with the same pinch/pan/double-tap gesture
 * ZoomableImage's Lightbox uses (usePinchZoom), without disturbing the
 * carousel's own native horizontal scroll-snap swipe-between-photos or the
 * surrounding <Link>'s tap-to-open-this-photo's-own-post behavior — pinching
 * zooms this photo in place; a plain tap (not zoomed, no pinch/pan just
 * happened) still navigates exactly as before.
 *
 * touch-action flips between "pan-x pan-y" (not zoomed: let the browser's
 * native scroll-snap handle single-finger swipes between photos, same as an
 * unwrapped <img> would) and "none" (zoomed: claim the gesture exclusively,
 * so dragging around a zoomed-in photo doesn't also scroll the carousel to
 * the next one) — a pinch itself is always available either way, since
 * neither value claims two-finger input.
 *
 * REAL BUG, confirmed live on a real device (2026-09-26): this used to be
 * plain "pan-x" — which doesn't just prefer horizontal panning, it actively
 * *disallows* the browser from ever treating this touch as vertical page
 * scroll at all, including bubbling to the page. Since an album photo is
 * large and visually dominant in a feed card, a completely ordinary
 * vertical scroll swipe that happens to start on top of one was silently
 * swallowed with nowhere to go — reported as "the Home feed doesn't scroll"
 * (it wasn't the feed itself; only touches starting on an album photo were
 * affected, but that's most of a card's visible area). "pan-x pan-y" tells
 * the browser both axes are fair game and lets its normal per-gesture
 * direction heuristic decide, exactly like an unwrapped <img> would with no
 * touch-action override at all — this is the value that was actually meant
 * here, not a relaxation of the fix's original intent.
 */
function ZoomableAlbumPhoto({
  src,
  alt,
  onNaturalRatio,
}: {
  src: string;
  alt: string;
  onNaturalRatio: (ratio: number) => void;
}) {
  const { containerRef, imgRef, scale, translate, isGesturing, resetIfZoomed, wasZoomGesture, movedPastTapThreshold, bind } =
    usePinchZoom({ maxScale: ALBUM_PHOTO_MAX_SCALE, doubleTapScale: ALBUM_PHOTO_DOUBLE_TAP_SCALE });

  function reportRatio(el: HTMLImageElement) {
    if (el.naturalWidth > 0 && el.naturalHeight > 0) onNaturalRatio(el.naturalWidth / el.naturalHeight);
  }

  return (
    <div
      ref={containerRef}
      className="h-full w-full overflow-hidden"
      style={{ touchAction: scale > 1 ? "none" : "pan-x pan-y" }}
      onClick={(e) => {
        // Suppress the parent <Link>'s navigation when this tap is actually
        // the tail end of a pinch/pan, or a tap-to-reset while zoomed —
        // neither should open this photo's own post page.
        if (wasZoomGesture() || movedPastTapThreshold(e.clientX, e.clientY)) {
          e.preventDefault();
          e.stopPropagation();
          resetIfZoomed();
        }
      }}
      {...bind}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={(el) => {
          imgRef.current = el;
          markImageLoadedIfComplete(el);
          // Covers the cached-image case the same way
          // markImageLoadedIfComplete does for opacity: if the browser
          // already had this image cached, .complete (and naturalWidth/
          // Height) are available the instant the element mounts, before
          // React ever gets to attach onLoad.
          if (el?.complete) reportRatio(el);
        }}
        src={src}
        alt={alt}
        draggable={false}
        loading="lazy"
        decoding="async"
        // h-full/w-full, not a fixed aspect box: the carousel wrapper
        // (AlbumCarousel) now sizes itself to *this specific photo's* own
        // ratio and resizes as you swipe, so each photo fills that
        // perfectly-fitted box edge to edge. object-contain stays only as a
        // safety net for the rare case the wrapper's own max-height cap
        // kicks in (an extreme-portrait photo) — see AlbumCarousel.
        className="img-fade-in h-full w-full select-none rounded-lg bg-line/40 object-contain"
        onLoad={(e) => {
          e.currentTarget.classList.add("img-loaded");
          reportRatio(e.currentTarget);
        }}
        style={{
          transform: `translate(${translate.x}px, ${translate.y}px) scale(${scale})`,
          transition: isGesturing ? "none" : "transform 150ms ease-out",
        }}
      />
    </div>
  );
}

// Width/height ratio reserved for an album's currently-visible slide before
// its own natural dimensions are known (first paint, or a lazy-loaded photo
// not yet decoded) — the existing 4:5 "feed" convention, so the box doesn't
// collapse to 0 height or jump dramatically once the real ratio arrives.
const ALBUM_FALLBACK_RATIO = 4 / 5;

function AlbumCarousel({ photos, alt }: { photos: { id: string; url: string }[]; alt: string }) {
  const { t } = useFeedText();
  const [index, setIndex] = useState(0);
  // Each photo in the album can be a completely different shape (a square,
  // a landscape screenshot, a tall portrait) — keyed per index as each
  // loads, so the wrapper below can size itself to whichever one is
  // actually scrolled into view right now instead of forcing every photo
  // into one shared frame.
  const [ratios, setRatios] = useState<Record<number, number>>({});

  function handleScroll(e: UIEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    if (el.clientWidth === 0) return;
    const i = Math.round(el.scrollLeft / el.clientWidth);
    if (i !== index) setIndex(i);
  }

  return (
    <div className="mt-3">
      <div
        onScroll={handleScroll}
        // The wrapper's own aspect-ratio is set to the *active* slide's real
        // photo ratio (falling back to the 4:5 convention until it's known),
        // so that photo fills this box edge to edge with no crop and no
        // letterboxing — and reflows to the next photo's own ratio as you
        // swipe. max-height caps only the rare extreme-portrait case.
        className="flex max-h-[32rem] snap-x snap-mandatory overflow-x-auto rounded-lg [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={{ aspectRatio: ratios[index] ?? ALBUM_FALLBACK_RATIO }}
      >
        {photos.map((photo, i) => (
          <Link
            key={photo.id}
            href={`/post/${photo.id}`}
            // Without this the link's name is the photo's alt — the whole
            // post caption, repeated once per photo — and nothing says which
            // photo of the set it is.
            aria-label={format(t.post.openPhoto, { index: i + 1, total: photos.length })}
            className="block h-full w-full shrink-0 snap-center cursor-pointer"
          >
            {/* Not a plain <img> here — ZoomableAlbumPhoto layers pinch/pan
                zoom on top while still avoiding next/image (see
                SECURITY.md's reasoning against routing user-uploaded
                content through Next's bundled sharp) for the underlying
                <img> itself. */}
            <ZoomableAlbumPhoto
              src={photo.url}
              alt={alt}
              onNaturalRatio={(ratio) => setRatios((prev) => (prev[i] === ratio ? prev : { ...prev, [i]: ratio }))}
            />
          </Link>
        ))}
      </div>
      {photos.length > 1 && (
        <div className="mt-1.5 flex items-center justify-center gap-1.5" aria-hidden>
          {photos.map((photo, i) => (
            <span
              key={photo.id}
              className={cn("h-1.5 w-1.5 rounded-full transition-colors", i === index ? "bg-accent" : "bg-line")}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function MediaBlock({
  post,
  onOpenImage,
  onCloseImage,
  onOpenVideo,
  onOpenInMuse,
  onDoubleTapLike,
  editing,
  fullText,
}: {
  post: EmbeddedPost;
  onOpenImage: (index: number) => void;
  /** Closes the photo viewer onOpenImage opened (a double tap's second tap landed on it). */
  onCloseImage?: () => void;
  onOpenVideo: () => void;
  onOpenInMuse?: (post: EmbeddedPost) => void;
  /**
   * Double tap / double click on the photo, GIF, video or the post's text (PostCard decides like vs. heart only).
   * Not on an album carousel photo (its double tap zooms) or inside an embedded player (its taps never reach us).
   */
  onDoubleTapLike?: () => void;
  editing?: {
    draft: string;
    onDraftChange: (value: string) => void;
    onSave: () => void;
    onCancel: () => void;
    error: string | null;
    isPending: boolean;
    /** A text-only post's colored background or a video's frame, changeable while editing (absent where it can't). */
    background?: { value: PostBackgroundKey | null; onChange: (next: PostBackgroundKey | null) => void };
    /** The post's optional music, changeable while editing (absent where a post can't have any). */
    music?: { value: PostMusicKey | null; onChange: (next: PostMusicKey | null) => void };
  };
  /** The post's own page: a colored-background post shows all its text instead of a clamp with "Show more". */
  fullText?: boolean;
}) {
  const { t } = useFeedText();
  const { t: shell } = useShellText();
  // On a slow connection or with Data saver on, a feed video waits for a tap
  // (play button below) and downloads nothing before it — its poster frame
  // is all that loads while scrolling past.
  const lowData = useNetworkQuality() === "slow";
  const videoRef = useAutoplayOnView<HTMLVideoElement>({ autoplay: !lowData });
  // Computed unconditionally (not inside the {mediaType === "EMBED" && ...}
  // JSX branch below) because hooks can't be called conditionally — an
  // empty string when there's no embed just makes useStopEmbedOnScrollOut
  // observe a null ref, a no-op.
  const embedIframeSrc =
    post.mediaType === "EMBED" && post.embedProvider && post.embedId
      ? embedSrc({ provider: post.embedProvider, id: post.embedId })
      : "";
  const embedRef = useStopEmbedOnScrollOut<HTMLIFrameElement>(embedIframeSrc);
  const embedPageUrl =
    post.mediaType === "EMBED" && post.embedProvider && post.embedId
      ? embedPublicUrl({ provider: post.embedProvider, id: post.embedId })
      : null;
  const [embedLinkOpen, setEmbedLinkOpen] = useState(false);
  // Double tap to like (src/lib/heart-burst.ts). Keyboard activation (detail 0) always acts at once and never counts
  // as a tap. Nothing waits on a tap except opening the Muse viewer from Home (it adds a history entry, so it can't be
  // closed again cleanly mid-open): that one still waits DOUBLE_TAP_MS so a second tap can cancel it.
  const doubleTapLikes = !!onDoubleTapLike && !editing;
  // Photo / GIF: the viewer opens on the first tap; the second tap of a double tap lands on the viewer and is caught
  // there by armSecondTapGuard (window capture phase), which closes the viewer again and likes.
  const disarmOpenGuard = useRef<(() => void) | null>(null);
  // Muse open from Home (deferred, see above).
  const museTap = useRef(createDoubleTapDetector());
  const pendingMuseOpen = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Video play/pause: immediate; a double tap restores the state from before its first tap.
  const videoTap = useRef(createVideoTapToggle());
  // The post's text (all post types): a double tap likes, except on links/buttons or with text selected.
  const textTap = useRef(createDoubleTapDetector());
  useEffect(
    () => () => {
      disarmOpenGuard.current?.();
      if (pendingMuseOpen.current) clearTimeout(pendingMuseOpen.current);
    },
    [],
  );
  function openImageTap(e: ReactMouseEvent<HTMLElement>) {
    disarmOpenGuard.current?.();
    disarmOpenGuard.current = null;
    onOpenImage(0);
    if (!doubleTapLikes || e.detail === 0 || typeof window === "undefined") return;
    disarmOpenGuard.current = armSecondTapGuard({
      target: window,
      first: { t: Date.now(), x: e.clientX, y: e.clientY },
      now: Date.now,
      ignore: e.nativeEvent,
      onDoubleTap: () => {
        disarmOpenGuard.current = null;
        onCloseImage?.();
        onDoubleTapLike?.();
      },
    });
  }
  function museOpenTap(e: ReactMouseEvent<HTMLElement>, open: () => void) {
    if (!doubleTapLikes || e.detail === 0) {
      open();
      return;
    }
    if (pendingMuseOpen.current) {
      clearTimeout(pendingMuseOpen.current);
      pendingMuseOpen.current = null;
    }
    if (museTap.current.tap(Date.now(), e.clientX, e.clientY)) {
      onDoubleTapLike?.();
      return;
    }
    pendingMuseOpen.current = setTimeout(() => {
      pendingMuseOpen.current = null;
      open();
    }, DOUBLE_TAP_MS);
  }
  function videoPlaybackTap(e: ReactMouseEvent<HTMLVideoElement>) {
    const el = e.currentTarget;
    if (!doubleTapLikes || e.detail === 0) {
      if (el.paused) el.play().catch(() => {});
      else el.pause();
      return;
    }
    if (videoTap.current.tap(Date.now(), e.clientX, e.clientY, el) === "double") onDoubleTapLike?.();
  }
  function textDoubleTap(e: ReactMouseEvent<HTMLDivElement>) {
    if (!doubleTapLikes || e.detail === 0) return;
    if (
      isDoubleTapIgnoredTarget(e.target, e.currentTarget) ||
      hasActiveTextSelection(typeof window === "undefined" ? null : window.getSelection())
    ) {
      textTap.current.reset();
      return;
    }
    if (textTap.current.tap(Date.now(), e.clientX, e.clientY)) onDoubleTapLike?.();
  }
  const [muted, setMuted] = useFeedVideoMuted();
  // Mirrors the element's real state (onPlay/onPause below) rather than
  // tracking taps, since autoplay-on-view starts/stops it too.
  const [playing, setPlaying] = useState(false);
  // "Translate" under the post's text when it's in another language than the reader's (not while editing it).
  const translation = useContentTranslation({ kind: "post", id: post.id, text: post.content, enabled: !editing });
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const linkInAppPath = post.mediaType === "LINK" && post.linkUrl ? inAppPathFor(post.linkUrl) : null;
  // The `muted` JSX prop only reliably applies at mount — once a WebView
  // video is already playing, toggling it doesn't flip the element's live
  // audio output (the icon/UI updates, but sound never actually changes).
  // Setting the DOM property directly is the correct, standard fix.
  // Optional music (src/lib/post-music.ts). On a video it replaces the video's own sound: the video is always muted and
  // the music follows it (play, pause, buffering, seeks, loops) while the feed's sound setting is on.
  const musicKey = postMusicKey(post.musicTrack);
  const videoMusic = post.mediaType === "VIDEO" && musicKey ? musicKey : null;
  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = muted || videoMusic !== null;
  }, [muted, videoRef, videoMusic]);
  // On Home, tapping a short video opens it in the Muse viewer instead of pausing it (see opensInMuse).
  const openInMuse = onOpenInMuse && !editing && opensInMuse(post) ? () => onOpenInMuse(post) : null;
  // A colored-background text post (src/lib/post-backgrounds.ts); an unknown key shows as ordinary text.
  const styled = post.mediaType === "NONE" && postBackgroundStyle(post.backgroundStyle) !== null;
  const editBackground = editing?.background?.value ?? null;
  // A video's colored frame: while editing, the frame being picked (a live preview); otherwise the post's own.
  const frameKey = post.mediaType === "VIDEO" ? (editing?.background ? editBackground : (post.backgroundStyle ?? null)) : null;
  const framed = isPostBackgroundKey(frameKey);
  const { ratio: videoRatio, fromVideo: ratioFromVideo } = useVideoRatio(post.videoThumbnailUrl, framed);
  // Framed and unframed videos sit in different wrappers, so toggling the frame (while editing) replaces the element.
  useVideoMusic(videoRef, videoMusic, muted, framed);
  // A tap that may make the music audible (sound on, play): lets iOS start it later, outside the tap.
  const unlockMusic = videoMusic ? unlockPostMusic : () => {};
  const videoName = format(t.post.videoBy, { name: post.author.name ?? t.post.someone });
  const videoElement = post.videoUrl ? (
    <video
      ref={videoRef}
      // With music the video is always muted: the music replaces its own sound.
      muted={muted || videoMusic !== null}
      loop
      playsInline
      preload={lowData ? "none" : "metadata"}
      poster={post.videoThumbnailUrl ?? undefined}
      aria-label={
        videoMusic ? `${videoName}. ${format(t.post.musicLabel, { name: t.composer.music.names[videoMusic] })}` : videoName
      }
      onPlay={() => setPlaying(true)}
      onPause={() => setPlaying(false)}
      onLoadedMetadata={framed ? (e) => ratioFromVideo(e.currentTarget) : undefined}
      // Edge-to-edge and tall (Instagram feed video convention), not
      // capped/boxed — native browser `controls` (a scrubber/volume
      // slider) are deliberately omitted in favor of just the sound
      // toggle below, matching that same reference. Tapping the video
      // itself toggles play/pause since there's no scrubber to do it,
      // or opens it in Muse where that's offered (the play button below
      // still pauses it in place). In a colored frame it is the whole
      // video instead (object-contain, in the frame's picture area).
      className={
        framed
          ? "h-full w-full cursor-pointer touch-manipulation object-contain"
          : "aspect-[4/5] w-full cursor-pointer touch-manipulation bg-black object-cover"
      }
      onClick={(e) => {
        const el = e.currentTarget;
        unlockMusic();
        if (openInMuse) {
          museOpenTap(e, () => {
            el.pause();
            openInMuse();
          });
        } else videoPlaybackTap(e);
      }}
    >
      <source src={post.videoUrl} />
    </video>
  ) : null;
  const videoControls = (
    <>
      {videoMusic && (
        // Says the sound is the post's music (the sound button below turns that music on and off).
        <span
          aria-hidden
          className="pointer-events-none absolute start-2 top-2 inline-flex max-w-[65%] items-center gap-1 rounded-full bg-black/50 px-2 py-1 text-[0.6875rem] font-medium text-white/90"
        >
          <Music2 size={12} className="shrink-0" />
          <span dir="auto" className="truncate">
            {t.composer.music.names[videoMusic]}
          </span>
        </span>
      )}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          unlockMusic();
          setMuted(!muted);
        }}
        title={muted ? t.post.unmute : t.post.mute}
        aria-label={muted ? t.post.unmute : t.post.mute}
        className="absolute bottom-2 end-2 rounded-full bg-black/50 p-1.5 text-white/90 hover:text-white"
      >
        {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
      </button>
      {/* Tapping the video itself is still what most people use, but a
          bare <video> with no native controls isn't an operable element
          to VoiceOver or Voice Control — this is the same toggle as a
          real, named button. Seeking lives in the full-screen viewer,
          which does use native controls. */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          const el = videoRef.current;
          if (!el) return;
          unlockMusic();
          if (el.paused) el.play().catch(() => {});
          else el.pause();
        }}
        title={playing ? t.post.pause : t.post.play}
        aria-label={playing ? t.post.pauseVideo : t.post.playVideo}
        className="absolute bottom-2 start-2 rounded-full bg-black/50 p-1.5 text-white/90 hover:text-white"
      >
        {playing ? <Pause size={16} /> : <Play size={16} />}
      </button>
      <button
        type="button"
        onClick={() => {
          unlockMusic();
          onOpenVideo();
        }}
        title={t.post.fullScreen}
        aria-label={t.post.fullScreen}
        className="absolute end-2 top-2 rounded-full bg-black/50 p-1.5 text-white/90 hover:text-white"
      >
        <Maximize2 size={14} />
      </button>
    </>
  );
  return (
    <>
      {editing ? (
        <div className="mt-2">
          <textarea
            value={editing.draft}
            onChange={(e) => editing.onDraftChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                editing.onSave();
              } else if (e.key === "Escape") {
                editing.onCancel();
              }
            }}
            maxLength={editBackground && post.mediaType === "NONE" ? STYLED_POST_MAX_CHARS : 50000}
            rows={3}
            autoFocus
            aria-label={t.post.editPost}
            className="w-full resize-none rounded-lg border border-line bg-background px-2 py-1.5 text-sm outline-none focus:border-accent"
          />
          {editBackground && post.mediaType === "NONE" && (
            <p
              className={cn(
                "text-end text-xs",
                editing.draft.trim().length > STYLED_POST_MAX_CHARS ? "text-danger" : "text-foreground-soft",
              )}
            >
              <span aria-hidden>
                {editing.draft.trim().length}/{STYLED_POST_MAX_CHARS}
              </span>
              <span className="sr-only">
                {format(t.composer.background.count, { count: editing.draft.trim().length, max: STYLED_POST_MAX_CHARS })}
              </span>
            </p>
          )}
          <EmojiTypeSuggestions
            text={editing.draft}
            onSelect={(emoji) => editing.onDraftChange(editing.draft + emoji)}
          />
          {editing.background && (
            <PostBackgroundPicker
              value={editing.background.value}
              onChange={editing.background.onChange}
              forVideo={post.mediaType === "VIDEO"}
            />
          )}
          {editing.music && (
            <PostMusicPicker
              value={editing.music.value}
              onChange={editing.music.onChange}
              replacesVideoSound={post.mediaType === "VIDEO"}
            />
          )}
          <div className="mt-1 flex items-center justify-end gap-2 text-xs">
            {editing.error && <span role="alert" className="me-auto text-danger">{editing.error}</span>}
            <EmojiPickerButton onSelect={(emoji) => editing.onDraftChange(editing.draft + emoji)} />
            <button
              type="button"
              disabled={editing.isPending}
              onClick={editing.onCancel}
              className="rounded-md px-2 py-1 text-foreground-soft hover:bg-line"
            >
              {shell.common.cancel}
            </button>
            <button
              type="button"
              disabled={editing.isPending || !editing.draft.trim()}
              onClick={editing.onSave}
              className="rounded-md bg-accent px-2 py-1 font-medium text-accent-ink disabled:opacity-50"
            >
              {shell.common.save}
            </button>
          </div>
        </div>
      ) : styled && post.content ? (
        <>
          {/* Double tap on the colored box likes, like on a photo (textDoubleTap ignores links, "Show more" and selected
              text, so those stay tappable and selectable). */}
          <StyledPostText
            text={translation.displayText}
            backgroundKey={post.backgroundStyle}
            clamp={!fullText}
            onClick={textDoubleTap}
          />
          {translation.control}
        </>
      ) : (
        post.content && (
          <>
            {/* Double tap on the text likes (textDoubleTap ignores links, buttons and selected text). No iOS tap
                highlight: the click listener alone would make WebKit flash the whole text block on every tap. The
                property inherits, so links and buttons inside get WebKit's default (rgba 0,0,0,0.4) back. */}
            <div
              onClick={textDoubleTap}
              className="[-webkit-tap-highlight-color:transparent] [&_a]:[-webkit-tap-highlight-color:rgba(0,0,0,0.4)] [&_button]:[-webkit-tap-highlight-color:rgba(0,0,0,0.4)]"
            >
              <TruncatedText
                text={translation.displayText}
                maxLength={fullText ? Number.POSITIVE_INFINITY : undefined}
                className={cn("mt-2 whitespace-pre-wrap text-sm", isEmojiOnly(post.content) && "text-4xl leading-tight")}
              />
            </div>
            {translation.control}
          </>
        )
      )}

      {post.mediaType === "IMAGE" && post.albumPhotos && post.albumPhotos.length > 1 ? (
        <AlbumCarousel
          photos={post.albumPhotos}
          alt={post.content || format(t.post.photoBy, { name: post.author.name ?? t.post.someone })}
        />
      ) : (
        // Every Post row holds at most one photo (a multi-photo post is an
        // album of one-photo rows, rendered by AlbumCarousel above). This is
        // a single photo, or an album's lead on its own (a repost/share's
        // embedded original, which carries no albumPhotos).
        post.mediaType === "IMAGE" &&
        post.mediaUrls[0] && (
          <button
            type="button"
            onClick={openImageTap}
            className="mt-3 block w-full cursor-zoom-in touch-manipulation"
          >
            {/* Plain <img>, not next/image: avoids routing user-uploaded
                content through Next's bundled sharp (see SECURITY.md). */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={post.mediaUrls[0]}
              alt={post.content || format(t.post.photoBy, { name: post.author.name ?? t.post.someone })}
              // Intrinsic size, not a fixed 4/5 box. object-contain inside a
              // forced aspect-[4/5] box (the previous fix for the sides-cropped
              // bug) traded cropping for the opposite problem — confirmed live
              // that a wide graphic (a sports-score card) rendered with large
              // empty letterbox bars above/below instead of filling the frame.
              // Dropping the fixed box lets the image's own width/height ratio
              // size the box directly — a photo reasonably close to the feed's
              // width fills it edge to edge with no crop and no letterboxing.
              // max-h caps only the rare extreme-portrait image that would
              // otherwise tower over the feed; object-contain there just means
              // that one capped case still shows the whole photo (letterboxed)
              // instead of cropping it.
              className="img-fade-in max-h-[32rem] w-full rounded-lg bg-line/40 object-contain"
              loading="lazy"
              decoding="async"
              ref={markImageLoadedIfComplete}
              onLoad={(e) => e.currentTarget.classList.add("img-loaded")}
            />
          </button>
        )
      )}

      {post.mediaType === "GIF" && post.mediaUrls.length > 0 && (
        <button
          type="button"
          onClick={openImageTap}
          className="mt-3 block w-full cursor-zoom-in touch-manipulation"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- Giphy-hosted GIF, not a local/optimizable asset */}
          <img
            src={post.mediaUrls[0]}
            alt={post.content || format(t.post.gifBy, { name: post.author.name ?? t.post.someone })}
            className="max-h-96 w-full rounded-lg object-cover"
            loading="lazy"
            decoding="async"
          />
        </button>
      )}

      {/* A photo or text post's music: played only from this tap (a video's music follows the video instead). */}
      {musicKey && post.mediaType !== "VIDEO" && !editing && <PostMusicChip trackKey={musicKey} />}

      {post.mediaType === "VIDEO" &&
        post.videoUrl &&
        (framed && frameKey ? (
          // A colored frame (src/lib/post-backgrounds.ts): the whole video, uncropped, inset on the background.
          <VideoFrame backgroundKey={frameKey} ratio={videoRatio}>
            {videoElement}
            {videoControls}
          </VideoFrame>
        ) : (
          <div className="relative mt-3">
            {videoElement}
            {videoControls}
          </div>
        ))}

      {post.mediaType === "EMBED" && post.embedProvider && post.embedId && (
        <div
          className={cn(
            "mt-3 overflow-hidden rounded-lg bg-black",
            embedContainerClass(post.embedProvider, post.embedId),
          )}
        >
          <iframe
            ref={embedRef}
            src={embedIframeSrc}
            title={format(t.post.embedBy, { provider: `${post.embedProvider.charAt(0)}${post.embedProvider.slice(1).toLowerCase()}`, name: post.author.name ?? t.post.someone })}
            // Lets video-playback-guard.ts find and freeze exactly this
            // kind of iframe (clearing/restoring src) during a call,
            // without ever touching an unrelated iframe elsewhere on the
            // page — the active call's own Daily Prebuilt iframe in
            // particular must never be selected by that guard.
            data-video-embed-pause="true"
            // A provider's player is a page of its own (scripts, a poster,
            // often the first seconds of video): don't fetch it for a card
            // the virtualizer's overscan renders below the fold.
            loading="lazy"
            scrolling="no"
            className="h-full w-full"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            // allow-top-navigation-by-user-activation (not the unrestricted
            // allow-top-navigation) lets Instagram's embed script navigate
            // the top-level window when the viewer actually taps something
            // inside it (its embed.js repeatedly attempts this on load —
            // confirmed live via device console logs, "Unsafe attempt to
            // initiate navigation ... sandboxed" — without this, that
            // attempt is silently blocked, which is fine for a passive
            // video but can leave Instagram's embed stuck since it expects
            // to be able to redirect on real interaction). No other current
            // provider (YouTube/Vimeo/TikTok/Dailymotion) needs this, but a
            // user-gesture-gated navigation is safe to allow for all of them.
            sandbox="allow-scripts allow-same-origin allow-popups allow-presentation allow-top-navigation-by-user-activation"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />
        </div>
      )}
      {embedPageUrl && (
        <>
          {/* The video's own page on its provider. Touches inside the player's cross-origin frame never reach the
              app, so this line is where press-and-hold "Copy link" copies the original external link (never the
              yukon3t post URL); a tap opens it through the same safety sheet as a LINK post. */}
          <button
            type="button"
            onClick={() => setEmbedLinkOpen(true)}
            data-copy-url={embedPageUrl}
            className="mt-1.5 flex max-w-full items-center gap-1.5 text-xs text-foreground-soft hover:text-accent"
          >
            <ExternalLink size={12} className="shrink-0" aria-hidden />
            <span dir="ltr" className="truncate">
              {embedPageUrl.replace(/^https:\/\/(www\.)?/, "")}
            </span>
          </button>
          <LinkSafetyModal url={embedPageUrl} open={embedLinkOpen} onClose={() => setEmbedLinkOpen(false)} />
        </>
      )}

      {linkInAppPath && (
        // A link to a YuKon3t page opens that page in place (in the app: never Safari/Chrome), no safety sheet.
        <Link
          href={linkInAppPath}
          prefetch={false}
          className="mt-3 flex w-full items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm text-accent hover:bg-line/40"
        >
          <ExternalLink size={14} className="shrink-0" />
          <span className="truncate">{post.linkUrl}</span>
        </Link>
      )}
      {post.mediaType === "LINK" && post.linkUrl && !linkInAppPath && (
        <>
          <button
            type="button"
            onClick={() => setLinkModalOpen(true)}
            // Press-and-hold "Copy link" copies this link itself (src/lib/link-copy-menu.ts), not the post's URL.
            data-copy-url={post.linkUrl}
            className="mt-3 flex w-full items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm text-accent hover:bg-line/40"
          >
            <ExternalLink size={14} className="shrink-0" />
            <span className="truncate">{post.linkUrl}</span>
          </button>
          <LinkSafetyModal url={post.linkUrl} open={linkModalOpen} onClose={() => setLinkModalOpen(false)} />
        </>
      )}
    </>
  );
}

export function PostCard({
  post,
  viewerId,
  viewerIsAdmin = false,
  hideEventDetails = false,
  onOpenVideoInMuse,
  fullText = false,
}: {
  post: PostCardData;
  viewerId: string;
  viewerIsAdmin?: boolean;
  /** /post/[id]: a colored-background post shows all of its text (no clamp). */
  fullText?: boolean;
  /** Home only: a tap on a short video opens it in the Muse viewer. */
  onOpenVideoInMuse?: (post: MuseSeedPost) => void;
  /** /post/[id] already renders the event panel under the card, so the card doesn't offer "Event details" there. */
  hideEventDetails?: boolean;
}) {
  const { t, locale } = useFeedText();
  const { t: shell } = useShellText();
  const displayPost = post.sharedPost ?? post.repostOf ?? post;
  const interactionTargetId = post.sharedPost?.id ?? post.repostOf?.id ?? post.id;

  const [liked, setLiked] = useState(post.likedByMe);
  const [likeCount, setLikeCount] = useState(post.likeCount);
  // The author's own copy of this video on Muse (same like group: a Muse viewer open over Home, another card of it):
  // one like, kept in step both ways. Someone else's copy has another group (or none) and never syncs with this card.
  const [likeSyncSource] = useState(() => Symbol("post-card-like"));
  useLikeGroupSync(post.likeGroupId ?? null, likeSyncSource, (change) => {
    setLiked(change.liked);
    setLikeCount(change.likeCount);
  });
  const [reactions, setReactions] = useState(post.reactions);
  const [reposted, setReposted] = useState(post.repostedByMe);
  const [repostCount, setRepostCount] = useState(post.repostCount);
  const [shareCount, setShareCount] = useState(post.shareCount);
  const rsvp = useEventRsvp(interactionTargetId, {
    status: post.myRsvp,
    counts: { going: post.rsvpCount, maybe: post.maybeCount },
  });
  const [commentCount, setCommentCount] = useState(post.commentCount);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [lightboxVideo, setLightboxVideo] = useState(false);
  const [likersOpen, setLikersOpen] = useState(false);
  // Sticky "has this ever been opened" flag — LikersModal now needs to
  // stay mounted through its own close animation (see that file and its
  // call site below), so this gates a cheap one-time mount instead of
  // `likersOpen` itself, which would otherwise also hide it while the
  // Sheet's own exit animation is still playing. Adjusted during render
  // (React's documented pattern for this, same as this file's own
  // lastPathname-style checks elsewhere in the app) rather than a ref
  // mutation, which this project's lint config disallows during render.
  const [likersEverOpened, setLikersEverOpened] = useState(false);
  if (likersOpen && !likersEverOpened) setLikersEverOpened(true);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [isLikePending, startLikeTransition] = useTransition();
  const heart = useHeartBurst();
  const { isGuest, promptSignUp } = useGuestPreview();
  const [, startReactionTransition] = useTransition();
  const [isRepostPending, startRepostTransition] = useTransition();
  // The event's time and cancel / reschedule state: from the post, replaced by a fresh one (router.refresh), and
  // updated in place by a change made in "Event details" below.
  const [eventInfo, setEventInfo] = useState(() => eventInfoOf(displayPost));
  const [eventInfoSource, setEventInfoSource] = useState(displayPost);
  if (eventInfoSource !== displayPost) {
    setEventInfoSource(displayPost);
    setEventInfo(eventInfoOf(displayPost));
  }
  const [eventDetailsOpen, setEventDetailsOpen] = useState(false);
  const showEventDetails = !hideEventDetails && !!displayPost.eventAt && !!displayPost.circleId;
  // "Coming up" on a Circle page shows the same event with its own reply buttons: useEventRsvp keeps the two in step.

  // Inline comments — expanding these fetches on demand (not server-
  // rendered as part of Home/Circles' own page data) so commenting or
  // reading replies never requires navigating away to /post/[id]. `comments
  // === null` means "not fetched yet", distinct from an empty published
  // list, so re-expanding after a collapse doesn't refetch unnecessarily.
  const [commentsOpen, setCommentsOpen] = useState(false);
  // The comment section is in the reader's language (see ui-text.tsx); the card around it is English.
  const uiText = useUiText();
  const [comments, setComments] = useState<FlatComment[] | null>(null);
  const [commentsError, setCommentsError] = useState(false);
  const [commentsCanModerate, setCommentsCanModerate] = useState(false);
  const [isCommentsPending, startCommentsTransition] = useTransition();

  function loadComments() {
    setCommentsError(false);
    startCommentsTransition(async () => {
      const result = await getPostComments(interactionTargetId);
      if (result.error) {
        setCommentsError(true);
        return;
      }
      setComments(result.comments);
      setCommentsCanModerate(result.canModerate);
    });
  }

  function toggleComments() {
    const opening = !commentsOpen;
    setCommentsOpen(opening);
    if (opening && comments === null) loadComments();
  }

  // Shared by the top-level composer (always +1) and anything deeper in the
  // tree (CommentList threads this through as onCommentCountChange — +1 for
  // a reply, a negative delta for a delete/hide) so the action row's badge
  // and the actual list stay in sync no matter where in the tree a change
  // happened, without leaving Home to see it reflected.
  function handleCommentCountChange(delta: number) {
    setCommentCount((c) => c + delta);
    loadComments();
  }

  // post.content/editedAt (this row's own text — the repost caption when
  // it's a repost, otherwise the post body) shadowed in local state so an
  // edit updates in place without a full server round-trip re-render.
  const [content, setContent] = useState(post.content);
  // This row's own colored background (a text-only post's, or a video's frame; src/lib/post-backgrounds.ts) and its
  // optional music (src/lib/post-music.ts), both changeable in the edit.
  const [background, setBackground] = useState(post.backgroundStyle ?? null);
  const [editBackground, setEditBackground] = useState<PostBackgroundKey | null>(null);
  const [music, setMusic] = useState(post.musicTrack ?? null);
  const [editMusic, setEditMusic] = useState<PostMusicKey | null>(null);
  const [editedAt, setEditedAt] = useState(post.editedAt);
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(post.content);
  const [editError, setEditError] = useState<string | null>(null);
  const [isEditPending, startEditTransition] = useTransition();
  const canEdit = viewerId === post.author.id;

  function startEditing() {
    setEditDraft(content);
    setEditBackground(isPostBackgroundKey(background) ? background : null);
    setEditMusic(postMusicKey(music));
    setEditError(null);
    setEditing(true);
  }

  function cancelEdit() {
    setEditing(false);
    setEditDraft(content);
    setEditError(null);
  }

  function editErrorText(error: string | null | undefined): string {
    if (error === "under_review") return t.post.editUnderReview;
    if (error === "background_too_long") {
      return format(t.composer.errors.background_too_long, { max: STYLED_POST_MAX_CHARS });
    }
    if (error === "background_not_allowed") return t.composer.errors.background_not_allowed;
    if (error === "music_not_allowed") return t.composer.errors.music_not_allowed;
    return t.post.editFailed;
  }

  function insertEditEmoji(emoji: string) {
    setEditDraft((d) => d + emoji);
  }

  function saveEdit() {
    const text = editDraft.trim();
    if (!text || isEditPending) return;
    if (canStyleOnEdit && editBackground && post.mediaType === "NONE" && text.length > STYLED_POST_MAX_CHARS) {
      setEditError(editErrorText("background_too_long"));
      return;
    }
    setEditError(null);
    startEditTransition(async () => {
      const fd = new FormData();
      fd.set("content", text);
      if (canStyleOnEdit) fd.set("backgroundStyle", editBackground ?? "");
      if (canMusicOnEdit) fd.set("musicTrack", editMusic ?? "");
      const result = await editPost(post.id, fd);
      if (result.error || !result.post) {
        setEditError(editErrorText(result.error));
        return;
      }
      setContent(result.post.content);
      setBackground(result.post.backgroundStyle);
      setMusic(result.post.musicTrack);
      setEditedAt(result.post.editedAt);
      setEditing(false);
    });
  }

  // The hearts rise over the media on a photo / GIF / video / embed post, and over the whole card otherwise (a text or
  // link post's text alone is often a single line, too short for them). The host's height is read once per burst and
  // becomes the layer's --hb-h (rise distance, see globals.css).
  // Only the author's own text-only post or uploaded video (not a repost/share caption, not an event) can take a
  // background; music goes on their own video, photo(s) or text post (src/lib/post-music.ts).
  const quotesAnother = Boolean(post.repostOf || post.sharedPost);
  const canStyleOnEdit = !quotesAnother && (post.mediaType === "NONE" || post.mediaType === "VIDEO") && !post.eventAt;
  const canMusicOnEdit =
    !quotesAnother &&
    (post.mediaType === "NONE" || post.mediaType === "IMAGE" || post.mediaType === "VIDEO") &&
    !post.eventAt &&
    post.musicEditable !== false;
  const shownBackground = quotesAnother ? displayPost.backgroundStyle : background;
  // The music of what this card shows: a repost/share plays its original's.
  const shownMusic = quotesAnother ? (displayPost.musicTrack ?? null) : music;
  const shownVideoMusic = musicReplacesVideoSound({ mediaType: displayPost.mediaType, musicTrack: shownMusic })
    ? postMusicKey(shownMusic)
    : null;
  const heartOnMedia =
    HEART_ON_MEDIA_TYPES.has(displayPost.mediaType) ||
    (displayPost.mediaType === "NONE" && postBackgroundStyle(shownBackground) !== null);
  const cardRef = useRef<HTMLDivElement>(null);
  const mediaHostRef = useRef<HTMLDivElement>(null);
  function showHeart() {
    heart.show((heartOnMedia ? mediaHostRef : cardRef).current?.clientHeight);
  }

  function handleLike() {
    const nextLiked = !liked;
    setLiked(nextLiked);
    setLikeCount((c) => c + (nextLiked ? 1 : -1));
    if (nextLiked) showHeart();
    startLikeTransition(async () => {
      const result = await toggleLike(interactionTargetId);
      if (result.error || typeof result.liked !== "boolean" || typeof result.likeCount !== "number") {
        if (nextLiked) heart.cancel();
        setLiked(!nextLiked);
        setLikeCount((c) => c + (nextLiked ? -1 : 1));
        return;
      }
      // The server's own answer: for a post sharing its likes with Muse the count can move by more than one.
      const change = { liked: result.liked, likeCount: result.likeCount };
      setLiked(change.liked);
      setLikeCount(change.likeCount);
      if (post.likeGroupId) announceLikeGroup({ likeGroupId: post.likeGroupId, ...change, source: likeSyncSource });
    });
  }

  // Double tap on the media: like it if it isn't liked yet, otherwise just show the heart again (never unlikes).
  function handleDoubleTapLike() {
    if (isGuest) {
      promptSignUp();
      return;
    }
    if (doubleTapNeedsLike(liked)) {
      if (!isLikePending) handleLike();
    } else showHeart();
  }

  function toggleReaction(emoji: string) {
    // One reaction per viewer per post (see togglePostReaction) — re-picking
    // the same emoji removes it, picking a different one replaces it.
    // Mirrors handleLike's optimistic-then-reconcile shape: flip the local
    // summary immediately, then trust the server's actual aggregate once it
    // resolves (or roll back to what was there before on error). Reactions
    // are pre-aggregated counts now (see src/lib/reactions.ts), not raw
    // per-reactor rows, so "flip" means bump/decrement the matching emoji's
    // count rather than filtering/pushing a row.
    const previous = reactions;
    const mine = reactions.find((r) => r.reactedByMe);
    let next = reactions
      .map((r) => (r.emoji === mine?.emoji ? { ...r, count: r.count - 1, reactedByMe: false } : r))
      .filter((r) => r.count > 0);
    if (mine?.emoji !== emoji) {
      const existing = next.find((r) => r.emoji === emoji);
      next = existing
        ? next.map((r) => (r.emoji === emoji ? { ...r, count: r.count + 1, reactedByMe: true } : r))
        : [...next, { emoji, count: 1, reactedByMe: true }];
    }
    setReactions(next);
    startReactionTransition(async () => {
      const result = await togglePostReaction(interactionTargetId, emoji);
      if (result.error) {
        setReactions(previous);
      } else {
        setReactions(result.reactions);
      }
    });
  }

  function handleRepost() {
    const nextReposted = !reposted;
    setReposted(nextReposted);
    setRepostCount((c) => c + (nextReposted ? 1 : -1));
    startRepostTransition(async () => {
      const fd = new FormData();
      fd.set("postId", interactionTargetId);
      const result = await repost(fd);
      if (result.error) {
        setReposted(!nextReposted);
        setRepostCount((c) => c + (nextReposted ? -1 : 1));
      }
    });
  }

  const isQuoting = Boolean(post.repostOf || post.sharedPost);
  // The reposter's own caption is its own text, translated separately from the original below it.
  const captionTranslation = useContentTranslation({ kind: "post", id: post.id, text: content, enabled: isQuoting && !editing });
  // Content-adaptive density: a plain text update carries far less visual
  // weight than a photo/video/event, so it gets a tighter card instead of
  // the same padding a media post needs to breathe. Reposts/shares keep
  // the full treatment regardless — the "Reposted by" line already makes
  // those cards busier than a plain text post, adaptive density on top of
  // that would just look inconsistent.
  const isCompact = !isQuoting && displayPost.mediaType === "NONE" && !displayPost.eventAt;

  return (
    <div
      ref={cardRef}
      className={cn(
        "relative animate-rise-in rounded-xl border border-line bg-surface shadow-[var(--shadow-sm)]",
        isCompact ? "p-3" : "p-4",
      )}
    >
      {(post.repostOf || post.sharedPost) && (
        <Link
          href={`/u/${post.author.id}`}
          className="mb-2 flex items-center gap-1.5 text-xs text-foreground-soft hover:text-accent"
        >
          {post.repostOf ? <Repeat2 size={14} /> : <Share2 size={14} />}
          {aroundPlaceholder(post.repostOf ? t.post.repostedBy : t.post.sharedBy, "name")[0]}
          <span className="font-medium">{post.author.name}</span>
          {aroundPlaceholder(post.repostOf ? t.post.repostedBy : t.post.sharedBy, "name")[1]}
        </Link>
      )}

      {/* flex-wrap (+ ml-auto on the right group below) rather than the
          old shrink-0-on-both-sides layout: on a very narrow viewport (a
          folded Galaxy Z Fold's ~344-374px cover screen is the confirmed
          real-world case — see screenshot), justify-between with a
          non-shrinking right side left almost no width for the name,
          which then wrapped to 1-2 characters per line even with
          break-words. Letting the right group (timestamp/menu — the part
          that's fine to drop to its own line) wrap below the name instead
          keeps the name itself readable at any width.
          min-w-[7rem] on the name+badge group, not min-w-0: min-w-0 lets a
          flex child shrink all the way to zero width, which means the
          browser can *always* satisfy both children on one line by
          squeezing this one arbitrarily thin — exactly what produced the
          1-2-char-per-line name — so flex-wrap alone never actually
          triggered. A real (non-zero) minimum gives the browser a floor
          it can't shrink past, which is what makes it wrap the right
          group down instead once space runs out. */}
      <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
        <div className="flex min-w-[7rem] items-start gap-1.5">
          <UserLink
            userId={displayPost.author.id}
            name={displayPost.author.name}
            username={displayPost.author.username}
            avatarUrl={displayPost.author.avatarUrl}
            className="text-sm font-semibold"
            wrap
          />
          <TrustBadge band={displayPost.author.trustBand} />
        </div>
        <div className="ms-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-2">
          {/* toLocaleString depends on the runtime's timezone, which
              differs between the server (render) and the browser
              (hydration) — suppressHydrationWarning tells React that's
              expected here rather than a real mismatch to warn about. */}
          {editedAt && <span className="text-xs text-foreground-soft">{t.post.edited}</span>}
          <PostVisibilityBadge visibility={post.visibility} />
          <span className="text-xs text-foreground-soft" suppressHydrationWarning>
            {formatDateTime(displayPost.createdAt)}
          </span>
          <PostOptionsMenu
            postId={post.id}
            canEdit={canEdit}
            canDelete={viewerId === post.author.id || viewerIsAdmin}
            canReport={viewerId !== displayPost.author.id}
            reportTargetId={interactionTargetId}
            onEdit={startEditing}
          />
        </div>
      </div>

      {isQuoting && (editing || content) && (
        editing ? (
          <div className="mt-2">
            <textarea
              value={editDraft}
              onChange={(e) => setEditDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  saveEdit();
                } else if (e.key === "Escape") {
                  cancelEdit();
                }
              }}
              maxLength={50000}
              rows={2}
              autoFocus
              aria-label={t.post.editCaption}
              className="w-full resize-none rounded-lg border border-line bg-background px-2 py-1.5 text-sm italic outline-none focus:border-accent"
            />
            <EmojiTypeSuggestions text={editDraft} onSelect={insertEditEmoji} />
            <div className="mt-1 flex items-center justify-end gap-2 text-xs">
              {editError && <span role="alert" className="me-auto text-danger">{editError}</span>}
              <EmojiPickerButton onSelect={insertEditEmoji} />
              <button
                type="button"
                disabled={isEditPending}
                onClick={cancelEdit}
                className="rounded-md px-2 py-1 text-foreground-soft hover:bg-line"
              >
                {shell.common.cancel}
              </button>
              <button
                type="button"
                disabled={isEditPending || !editDraft.trim()}
                onClick={saveEdit}
                className="rounded-md bg-accent px-2 py-1 font-medium text-accent-ink disabled:opacity-50"
              >
                {shell.common.save}
              </button>
            </div>
          </div>
        ) : (
          <>
            <TruncatedText
              text={captionTranslation.displayText}
              className="mt-2 whitespace-pre-wrap text-sm italic text-foreground-soft"
            />
            {captionTranslation.control}
          </>
        )
      )}

      <EventBlock
        post={displayPost}
        info={eventInfo}
        rsvp={rsvp}
        detailsOpen={showEventDetails ? eventDetailsOpen : undefined}
        onToggleDetails={showEventDetails ? () => setEventDetailsOpen((open) => !open) : undefined}
      />
      {showEventDetails && eventDetailsOpen && (
        <CircleEventDetails
          postId={interactionTargetId}
          onEventChange={(change) => setEventInfo((info) => applyEventChange(info, change))}
        />
      )}

      <div ref={mediaHostRef} className="relative" data-post-music-scope>
      <MediaBlock
        post={isQuoting ? displayPost : { ...displayPost, content, backgroundStyle: background, musicTrack: music }}
        fullText={fullText}
        onOpenImage={(index) => setLightboxIndex(index)}
        onCloseImage={() => setLightboxIndex(null)}
        onOpenVideo={() => setLightboxVideo(true)}
        onOpenInMuse={onOpenVideoInMuse}
        onDoubleTapLike={handleDoubleTapLike}
        editing={
          !isQuoting && editing
            ? {
                draft: editDraft,
                onDraftChange: setEditDraft,
                onSave: saveEdit,
                onCancel: cancelEdit,
                error: editError,
                isPending: isEditPending,
                background: canStyleOnEdit ? { value: editBackground, onChange: setEditBackground } : undefined,
                music: canMusicOnEdit ? { value: editMusic, onChange: setEditMusic } : undefined,
              }
            : undefined
        }
      />
      {heartOnMedia && <HeartBurstLayer burst={heart} />}
      </div>

      <div
        className={cn(
          // flex-wrap: at a large text size the rem-based gaps alone no
          // longer fit one line, and the last actions (share, subscribe)
          // would otherwise be clipped off the card's right edge.
          "flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-foreground-soft",
          isCompact ? "mt-2 pt-1" : "mt-3 border-t border-line pt-2",
        )}
      >
        <span className={cn("flex items-center gap-1.5", liked && "text-danger")}>
          <button data-guest-block
            type="button"
            disabled={isLikePending}
            onClick={handleLike}
            // One stable name plus pressed state ("Like, 12 likes,
            // selected") rather than flipping between Like/Unlike — the
            // name is what Voice Control users say, so it shouldn't change
            // under them.
            aria-label={likeCount > 0 ? format(t.post.likeCount, { likes: plural(locale, t.post.likes, likeCount) }) : t.post.like}
            aria-pressed={liked}
            className="flex items-center p-2 -m-2 hover:text-danger"
          >
            <Heart size={16} fill={liked ? "currentColor" : "none"} />
          </button>
          {likeCount > 0 && (
            <button
              type="button"
              onClick={() => setLikersOpen(true)}
              aria-label={format(t.post.seeLikers, { likes: plural(locale, t.post.likes, likeCount) })}
              className="hover:text-danger hover:underline"
            >
              {likeCount}
            </button>
          )}
        </span>

        <span data-guest-block className="contents">
          <EmojiPickerButton onSelect={toggleReaction} quickReactions={QUICK_REACTIONS} />
        </span>

        <button
          type="button"
          onClick={toggleComments}
          aria-expanded={commentsOpen}
          aria-label={commentCount > 0 ? format(t.post.commentsCount, { count: commentCount }) : t.post.comments}
          className={cn("flex items-center gap-1.5 p-2 -m-2 hover:text-accent", commentsOpen && "text-accent")}
        >
          <MessageSquare size={16} />
          {commentCount > 0 && commentCount}
        </button>

        {/* Reposting/sharing republishes the full post to a wider audience
            than the author necessarily approved (see the not_shareable
            guard in reposts.ts/shares.ts) — hidden rather than left to fail
            silently for anything but Everyone. A repost/share wrapper's own
            `visibility` is always PUBLIC (schema default, never set
            otherwise) and only ever exists because its root already passed
            that same check at creation time, so this reads correctly for a
            plain post and a repost/share card alike. A Circle post is stored
            PUBLIC but is members-only, so it is never reposted/shared out. */}
        {post.visibility === "PUBLIC" && !post.membersOnly && (
          <button data-guest-block
            type="button"
            disabled={isRepostPending}
            onClick={handleRepost}
            aria-label={repostCount > 0 ? format(t.post.repostCount, { count: repostCount }) : t.post.repost}
            aria-pressed={reposted}
            className={cn(
              "flex items-center gap-1.5 p-2 -m-2 hover:text-success",
              reposted && "text-success",
            )}
          >
            <Repeat2 size={16} />
            {repostCount > 0 && repostCount}
          </button>
        )}

        {post.visibility === "PUBLIC" && !post.membersOnly && (
          <button data-guest-block
            type="button"
            onClick={() => setShareModalOpen(true)}
            aria-label={shareCount > 0 ? format(t.post.shareCount, { count: shareCount }) : t.post.share}
            className="flex items-center gap-1.5 p-2 -m-2 hover:text-accent"
          >
            <Share2 size={16} />
            {shareCount > 0 && shareCount}
          </button>
        )}

        {viewerId !== displayPost.author.id && (
          <>
            <PostConnectPopover
              targetId={displayPost.author.id}
              openToIntents={displayPost.author.openToIntents}
              status={post.connectionStatus}
              isRequester={post.connectionIsRequester}
              conversationId={post.conversationId}
            />
            <SubscribeButton
              targetId={displayPost.author.id}
              initiallySubscribed={post.subscribedByMe}
              variant="icon"
            />
          </>
        )}
      </div>

      <ReactionBar reactions={reactions} onToggle={toggleReaction} />

      {commentsOpen && (
        <div className="mt-3 border-t border-line pt-3">
          <CommentComposer
            postId={interactionTargetId}
            // Closes the whole expanded section after posting, same as
            // Muse/Story's comment sheet auto-closing — not just
            // handleCommentCountChange(1) alone (that stays shared with
            // CommentList's onCommentCountChange below, which also covers
            // a reply/delete/hide deeper in the tree and must never
            // collapse the thread for those).
            onDone={() => {
              handleCommentCountChange(1);
              setCommentsOpen(false);
            }}
          />
          {isCommentsPending && comments === null && (
            <p role="status" lang={uiText.locale} dir={uiText.dir} className="mt-3 animate-loading-pulse text-xs text-foreground-soft">{uiText.t.comments.loading}</p>
          )}
          {commentsError && (
            <p role="alert" lang={uiText.locale} dir={uiText.dir} className="mt-3 text-xs text-danger">{uiText.t.comments.loadFailed}</p>
          )}
          {comments && (
            <CommentList
              comments={comments}
              postId={interactionTargetId}
              postAuthorId={displayPost.author.id}
              viewerId={viewerId}
              viewerIsAdmin={viewerIsAdmin}
              canModerate={commentsCanModerate}
              onCommentCountChange={handleCommentCountChange}
            />
          )}
        </div>
      )}

      {lightboxIndex !== null && (
        <Lightbox
          images={displayPost.mediaUrls}
          index={lightboxIndex}
          onIndexChange={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
          alt={displayPost.content || format(t.post.photoBy, { name: displayPost.author.name ?? t.post.someone })}
        />
      )}
      {lightboxVideo && displayPost.videoUrl && (
        <Lightbox
          video={displayPost.videoUrl}
          // A video whose sound is its music: the viewer plays the music, never the file's own sound, and has no Save.
          videoMusic={shownVideoMusic ?? undefined}
          // Save is offered only when the server says this isn't a copy of a Muse's video (POST /api/video-save).
          videoSave={{ kind: "post", id: displayPost.id }}
          onClose={() => setLightboxVideo(false)}
          alt={format(t.post.videoBy, { name: displayPost.author.name ?? t.post.someone })}
        />
      )}
      {/* Rendered once likersOpen has ever been true, not gated on it
          directly — Sheet's AnimatePresence needs this mounted through its
          own exit animation, which an `{open && <X/>}` parent would tear
          down instantly instead of letting play. */}
      {likersEverOpened && (
        <LikersModal postId={interactionTargetId} open={likersOpen} onClose={() => setLikersOpen(false)} />
      )}
      <ShareModal
        postId={interactionTargetId}
        content={displayPost.content}
        mediaType={displayPost.mediaType}
        mediaUrls={displayPost.mediaUrls}
        videoUrl={displayPost.videoUrl}
        videoDurationSeconds={displayPost.videoDurationSeconds}
        musicTrack={shownMusic}
        open={shareModalOpen}
        onClose={() => setShareModalOpen(false)}
        onShareCountChange={setShareCount}
      />
      {!heartOnMedia && (
        <HeartBurstLayer burst={heart} className="rounded-[inherit]" />
      )}
    </div>
  );
}

/** Post types whose hearts rise over the media; every other post's hearts rise over the whole card. */
const HEART_ON_MEDIA_TYPES: ReadonlySet<MediaType> = new Set<MediaType>(["IMAGE", "GIF", "VIDEO", "EMBED"]);
