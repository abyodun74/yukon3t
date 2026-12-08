/**
 * Muse "play the next video when this one ends": the pure decision (no DOM, no React, unit-tested in node).
 * The component half is MuseFeed / MuseCard in src/components/muse-feed.tsx.
 *
 * When the active card's <video> fires `ended`, the card asks the feed what to do:
 * - `advance`: scroll the feed to the next card (smoothly, or instantly under reduced motion). On the last card, once
 *   nothing more can be loaded, it wraps: an instant jump back to the first card (owner decision 2026-12-08). The next card's own
 *   visibility observer then starts it, with the viewer's existing sound state (the shared `muted` choice, or the
 *   muted-autoplay fallback with the "Tap for sound" pill when the browser refuses sound). Nothing here plays anything,
 *   so a next item that is not a video (an embed) is only scrolled to.
 * - `replay`: the video plays again from the start. This is what `loop` used to do on every Muse video: a looping
 *   video never fires `ended`, so the attribute is gone and every case that does not advance replays instead, which
 *   keeps the old behaviour wherever advancing would be wrong (last item, comments open, ...).
 * - `defer`: the tab is hidden: leave the video parked on its last frame and decide again when the tab is visible.
 * - `wait`: the last loaded card and a cursor says more can be loaded: leave the video parked, let the load finish (the
 *   feed bounds the wait by MUSE_LOAD_WAIT_MS), then decide again with `loadWaited` set.
 * - `ignore`: do nothing (the card is not the one being watched, or the viewer or a call is holding it).
 *
 * Never an advance: the card is not the mostly-visible one (the viewer scrolled away), the viewer paused / held /
 * scrubbed it or a call holds the page's media, the page is not the visible Muse screen, the tab is hidden, any modal
 * or sheet is open over the feed, the viewer's finger / wheel / scroll is moving the feed right now, the clip is
 * shorter than MUSE_MIN_ADVANCE_DURATION_SECONDS (a broken file must not race through the list), or this card already
 * advanced a moment ago (duplicate `ended` events), or the viewer sought within MUSE_SEEK_END_GUARD_MS before it ended
 * (a seek to the end is not the video playing out: it replays).
 *
 * The end of the list: while a cursor says more can be loaded the video waits (parked) for that load, then advances to
 * the first new card, or, with nothing new, wraps. With nothing more to load the feed wraps to the first card (always
 * instant: a smooth scroll across the whole list would run every card in between through the visibility observers,
 * counting views and starting videos). The wrap is held back (the last video replays instead) when the list has one
 * card, when the first card is not a video we play, or when the previous wrap is less than MUSE_WRAP_MIN_INTERVAL_MS
 * old (the feed restarts that clock when the first card really starts playing, so a slow-loading first card cannot
 * make the next wrap immediate; a first card that never plays only holds wraps for the interval, never for good).
 */

/** A second `ended` for the card that just advanced, within this long, is the same ending. */
export const MUSE_ADVANCE_DEDUPE_MS = 1500;
/** A known clip shorter than this never advances (it replays): a 0-length or broken file must not chain through the list. */
export const MUSE_MIN_ADVANCE_DURATION_SECONDS = 0.5;
/** Two wraps to the top are at least this far apart (a list watched through in less than this replays its last video). */
export const MUSE_WRAP_MIN_INTERVAL_MS = 10_000;
/** The longest the last video stays parked waiting for the load of more cards. */
export const MUSE_LOAD_WAIT_MS = 4000;
/** An `ended` this soon after the viewer's own seek is the seek's doing, not the video playing out. */
export const MUSE_SEEK_END_GUARD_MS = 1000;
/** A touch, wheel turn or scroll event this recent means the viewer is moving the feed themselves. */
export const MUSE_INTERACTION_QUIET_MS = 200;
/** A pointer reported down for longer than this is treated as a lost pointerup, not a held finger. */
export const MUSE_POINTER_DOWN_STALE_MS = 5000;

/** How the feed gets to the next card. */
export type MuseAdvanceBehavior = "smooth" | "instant";

export type MuseAutoAdvanceInput = {
  /** The card whose video ended. */
  endedId: string;
  /** The feed's cards, in order (an embed card is listed too: it is scrolled to, never played by us). */
  items: ReadonlyArray<{ id: string; kind: "video" | "embed" }>;
  /** More cards can be loaded (a cursor exists). */
  hasMore: boolean;
  /** This card is the mostly-visible one (the card's own visibility observer). */
  cardActive: boolean;
  /** The viewer paused it, is holding it, or is scrubbing its bar. */
  userPaused: boolean;
  /** A call is ringing or under way (useCallMediaHold). */
  callHold: boolean;
  /** `document.visibilityState === "visible"`. */
  documentVisible: boolean;
  /** The feed is attached and rendered (a kept-alive, hidden page is not the active Muse screen). */
  screenActive: boolean;
  /** Comments, the share sheet or any other modal is open over the feed. */
  overlayOpen: boolean;
  /** The viewer is touching, wheeling or scrolling the feed right now. */
  userInteracting: boolean;
  reducedMotion: boolean;
  /** The element's duration when known and finite, else null (unknown never blocks an advance). */
  durationSeconds: number | null;
  /** The last advance this feed made, and how long ago. */
  recentAdvance: { fromId: string; msAgo: number } | null;
  /** The last wrap to the top: how long ago (from the first card really playing, else from the wrap itself). */
  lastWrap: { msAgo: number } | null;
  /** The feed already waited for the load of more cards for this ending (or its wait ran out). */
  loadWaited: boolean;
  /** How long ago the viewer last sought in this video (the bar, the keyboard), or null if never. */
  msSinceUserSeek: number | null;
};

export type MuseAutoAdvanceDecision =
  | { action: "advance"; toIndex: number; behavior: MuseAdvanceBehavior; wrapped: boolean }
  | { action: "replay"; reason: MuseReplayReason }
  | { action: "defer"; reason: "tab_hidden" }
  | { action: "wait"; reason: "load_more" }
  | { action: "ignore"; reason: MuseIgnoreReason };

export type MuseReplayReason =
  | "overlay_open"
  | "user_interacting"
  | "too_short"
  | "after_seek"
  | "end_of_feed"
  | "single_item"
  | "no_wrap_target"
  | "wrap_throttled";
export type MuseIgnoreReason = "unknown_item" | "not_active" | "screen_inactive" | "held" | "duplicate";

export function decideMuseAutoAdvance(input: MuseAutoAdvanceInput): MuseAutoAdvanceDecision {
  const index = input.items.findIndex((item) => item.id === input.endedId);
  if (index === -1) return { action: "ignore", reason: "unknown_item" };
  if (!input.screenActive) return { action: "ignore", reason: "screen_inactive" };
  if (!input.cardActive) return { action: "ignore", reason: "not_active" };
  if (input.userPaused || input.callHold) return { action: "ignore", reason: "held" };
  const recent = input.recentAdvance;
  if (recent && recent.fromId === input.endedId && recent.msAgo >= 0 && recent.msAgo < MUSE_ADVANCE_DEDUPE_MS) {
    return { action: "ignore", reason: "duplicate" };
  }
  if (!input.documentVisible) return { action: "defer", reason: "tab_hidden" };
  if (input.overlayOpen) return { action: "replay", reason: "overlay_open" };
  if (input.userInteracting) return { action: "replay", reason: "user_interacting" };
  const sought = input.msSinceUserSeek;
  if (sought !== null && sought >= 0 && sought < MUSE_SEEK_END_GUARD_MS) return { action: "replay", reason: "after_seek" };
  if (input.durationSeconds !== null && input.durationSeconds < MUSE_MIN_ADVANCE_DURATION_SECONDS) {
    return { action: "replay", reason: "too_short" };
  }
  if (index >= input.items.length - 1) {
    // The last loaded card: wait (bounded, by the feed) for the load of more, which then advances to the first new card.
    if (input.hasMore) {
      return input.loadWaited ? { action: "replay", reason: "end_of_feed" } : { action: "wait", reason: "load_more" };
    }
    if (input.items.length < 2) return { action: "replay", reason: "single_item" };
    if (input.items[0]?.kind !== "video") return { action: "replay", reason: "no_wrap_target" };
    const wrap = input.lastWrap;
    if (wrap && wrap.msAgo < MUSE_WRAP_MIN_INTERVAL_MS) return { action: "replay", reason: "wrap_throttled" };
    // Instant whatever the motion setting: see above.
    return { action: "advance", toIndex: 0, behavior: "instant", wrapped: true };
  }
  return {
    action: "advance",
    toIndex: index + 1,
    behavior: input.reducedMotion ? "instant" : "smooth",
    wrapped: false,
  };
}

/** Whether the viewer's own touch, wheel or scroll is moving the feed (so a programmatic scroll would fight it). */
export function museUserIsInteracting(input: {
  /** ms since the pointer went down, or null when no pointer is down. */
  pointerDownMsAgo: number | null;
  /** ms since the last wheel turn, or null if none yet. */
  wheelMsAgo: number | null;
  /** ms since the last scroll event of the feed, or null if none yet. */
  scrollMsAgo: number | null;
}): boolean {
  const { pointerDownMsAgo, wheelMsAgo, scrollMsAgo } = input;
  if (pointerDownMsAgo !== null && pointerDownMsAgo >= 0 && pointerDownMsAgo < MUSE_POINTER_DOWN_STALE_MS) return true;
  if (wheelMsAgo !== null && wheelMsAgo >= 0 && wheelMsAgo < MUSE_INTERACTION_QUIET_MS) return true;
  if (scrollMsAgo !== null && scrollMsAgo >= 0 && scrollMsAgo < MUSE_INTERACTION_QUIET_MS) return true;
  return false;
}

/** A duration the decision may use: finite and non-negative, else null (iPhone recordings report Infinity, NaN before metadata). */
export function endedDurationSeconds(duration: number | null | undefined): number | null {
  return typeof duration === "number" && Number.isFinite(duration) && duration >= 0 ? duration : null;
}

// --- After an advance: did the scroll happen? -----------------------------------------------------------------------

/** How long after an advance's scroll the feed's position is checked (a smooth scroll across one card takes well under this). */
export const MUSE_SCROLL_VERIFY_MS = 900;
/** The same check after the instant retry. */
export const MUSE_SCROLL_RETRY_VERIFY_MS = 400;
/** Within this many pixels of the target counts as arrived. */
export const MUSE_SCROLL_ARRIVED_PX = 2;

export type MuseScrollVerifyStep = "done" | "retry_instant" | "replay";

/**
 * What to do when the check after an advance's scroll runs. A WebView can drop a smooth scrollTo under mandatory
 * scroll-snap, which would leave the ended card on screen and silent: moved toward the target (or arrived) is fine
 * (the next card's own observer takes over), and so is any move away from the start (a viewer-driven scroll must
 * never be yanked back); a feed still exactly where it started is retried once with an instant scroll, and if that did not
 * move either, the ended video plays again. The viewer's own scrolling during the wait ends the check.
 */
export function nextScrollVerifyStep(input: {
  /** 0 after the first scroll, 1 after the instant retry. */
  attempt: 0 | 1;
  startTop: number;
  targetTop: number;
  currentTop: number;
  userInteracting: boolean;
}): MuseScrollVerifyStep {
  if (input.userInteracting) return "done";
  const left = Math.abs(input.targetTop - input.currentTop);
  if (left <= MUSE_SCROLL_ARRIVED_PX) return "done";
  // Moved away from where it started at all (toward the target or not): the feed is not stuck, so whatever moved it
  // (a smooth scroll, a snap, the viewer) is left alone. Only a feed still exactly where it started is stuck.
  if (Math.abs(input.currentTop - input.startTop) > MUSE_SCROLL_ARRIVED_PX) return "done";
  return input.attempt === 0 ? "retry_instant" : "replay";
}

// --- Waiting for more cards ------------------------------------------------------------------------------------------

/** The load the last video waited for finished: the list grew or the cursor changed (it went null: nothing more). */
export function loadWaitFinished(input: {
  startLength: number;
  startCursor: string | null;
  length: number;
  cursor: string | null;
}): boolean {
  return input.length !== input.startLength || input.cursor !== input.startCursor;
}

// --- The separate sound track ------------------------------------------------------------------------------------------

export type MuseAudioAction = "restart" | "pause";

/**
 * What a card's separate sound track does with the outcome of its video's end. It loops on its own, so it must be
 * stopped whenever the video is left parked on its last frame (waiting for a load, a hidden tab, held, or advanced
 * away), and only a replay puts it back at the start together with the video.
 */
export function audioActionForOutcome(outcome: "advance" | "replay" | "ignore" | "wait" | "defer"): MuseAudioAction {
  return outcome === "replay" ? "restart" : "pause";
}

/** Playing an ended video starts it over, so its separate sound track starts over with it. */
export function audioNeedsRewindOnPlay(input: { videoEnded: boolean; hasAudio: boolean }): boolean {
  return input.videoEnded && input.hasAudio;
}

// --- Which modals count -----------------------------------------------------------------------------------------------

/**
 * Whether an `aria-modal` element found outside the feed is really open over it: a hidden, collapsed or invisible one
 * (display none, aria-hidden / hidden / inert ancestor, no size, visibility hidden) must never switch the auto-advance
 * off for good.
 */
export function modalBlocksAutoAdvance(el: {
  hiddenByAncestor: boolean;
  rectCount: number;
  width: number;
  height: number;
  visibility: string;
  display: string;
}): boolean {
  if (el.hiddenByAncestor) return false;
  if (el.display === "none" || el.visibility === "hidden" || el.visibility === "collapse") return false;
  if (el.rectCount === 0) return false;
  return el.width > 0 && el.height > 0;
}
