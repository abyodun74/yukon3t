import { describe, expect, it } from "vitest";
import {
  MUSE_ADVANCE_DEDUPE_MS,
  MUSE_LOAD_WAIT_MS,
  MUSE_SCROLL_ARRIVED_PX,
  MUSE_SEEK_END_GUARD_MS,
  audioActionForOutcome,
  audioNeedsRewindOnPlay,
  loadWaitFinished,
  modalBlocksAutoAdvance,
  nextScrollVerifyStep,
  MUSE_INTERACTION_QUIET_MS,
  MUSE_MIN_ADVANCE_DURATION_SECONDS,
  MUSE_POINTER_DOWN_STALE_MS,
  MUSE_WRAP_MIN_INTERVAL_MS,
  decideMuseAutoAdvance,
  endedDurationSeconds,
  museUserIsInteracting,
  type MuseAutoAdvanceInput,
} from "./muse-auto-advance";

const ITEMS = [
  { id: "a", kind: "video" as const },
  { id: "b", kind: "video" as const },
  { id: "c", kind: "video" as const },
];

/** A plain, watched, playing card at the start of the list: the case that advances. */
function input(overrides: Partial<MuseAutoAdvanceInput> = {}): MuseAutoAdvanceInput {
  return {
    endedId: "a",
    items: ITEMS,
    hasMore: false,
    cardActive: true,
    userPaused: false,
    callHold: false,
    documentVisible: true,
    screenActive: true,
    overlayOpen: false,
    userInteracting: false,
    reducedMotion: false,
    durationSeconds: 12,
    recentAdvance: null,
    lastWrap: null,
    loadWaited: false,
    msSinceUserSeek: null,
    ...overrides,
  };
}

describe("decideMuseAutoAdvance: when it moves on", () => {
  it("advances to the next card, smoothly", () => {
    expect(decideMuseAutoAdvance(input())).toEqual({
      action: "advance",
      toIndex: 1,
      behavior: "smooth",
      wrapped: false,
    });
    expect(decideMuseAutoAdvance(input({ endedId: "b" }))).toEqual({
      action: "advance",
      toIndex: 2,
      behavior: "smooth",
      wrapped: false,
    });
  });

  it("advances without the animation under reduced motion (still advances)", () => {
    expect(decideMuseAutoAdvance(input({ reducedMotion: true }))).toEqual({
      action: "advance",
      toIndex: 1,
      behavior: "instant",
      wrapped: false,
    });
  });

  it("advances whatever the next item is (an embed is only scrolled to: the decision never plays anything)", () => {
    const items = [
      { id: "a", kind: "video" as const },
      { id: "embed-next", kind: "embed" as const },
      { id: "c", kind: "video" as const },
    ];
    expect(decideMuseAutoAdvance(input({ items }))).toMatchObject({ action: "advance", toIndex: 1 });
  });

  it("advances when the clip's length is unknown, or exactly at the minimum", () => {
    expect(decideMuseAutoAdvance(input({ durationSeconds: null })).action).toBe("advance");
    expect(decideMuseAutoAdvance(input({ durationSeconds: MUSE_MIN_ADVANCE_DURATION_SECONDS })).action).toBe("advance");
  });

  it("advances after an older advance from the same card (the viewer came back and let it end again)", () => {
    expect(decideMuseAutoAdvance(input({ recentAdvance: { fromId: "a", msAgo: MUSE_ADVANCE_DEDUPE_MS } })).action).toBe(
      "advance",
    );
  });

  it("is not stopped by a recent advance from a different card", () => {
    expect(decideMuseAutoAdvance(input({ endedId: "b", recentAdvance: { fromId: "a", msAgo: 10 } })).action).toBe(
      "advance",
    );
  });
});

describe("decideMuseAutoAdvance: the end of the list", () => {
  it("on the last loaded card with more available: waits for the load (parked), never replays or wraps yet", () => {
    expect(decideMuseAutoAdvance(input({ endedId: "c", hasMore: true }))).toEqual({ action: "wait", reason: "load_more" });
  });

  it("after the load brought new cards the ended card is no longer last: it advances to the first NEW card", () => {
    const items = [...ITEMS, { id: "d", kind: "video" as const }];
    expect(decideMuseAutoAdvance(input({ items, endedId: "c", hasMore: true, loadWaited: true }))).toEqual({
      action: "advance",
      toIndex: 3,
      behavior: "smooth",
      wrapped: false,
    });
  });

  it("after the wait ran out with a cursor still set and nothing new: replays, does not wait again", () => {
    expect(decideMuseAutoAdvance(input({ endedId: "c", hasMore: true, loadWaited: true }))).toEqual({
      action: "replay",
      reason: "end_of_feed",
    });
  });

  it("the wait is bounded", () => {
    expect(MUSE_LOAD_WAIT_MS).toBeGreaterThan(0);
    expect(MUSE_LOAD_WAIT_MS).toBeLessThanOrEqual(5000);
  });

  it("after the load finished with nothing more (cursor gone): wraps to the first card, instantly", () => {
    expect(decideMuseAutoAdvance(input({ endedId: "c", loadWaited: true }))).toEqual({
      action: "advance",
      toIndex: 0,
      behavior: "instant",
      wrapped: true,
    });
  });

  it("on the last card with load-more already exhausted: wraps to the first card, instantly", () => {
    expect(decideMuseAutoAdvance(input({ endedId: "c" }))).toEqual({
      action: "advance",
      toIndex: 0,
      behavior: "instant",
      wrapped: true,
    });
  });

  it("wraps instantly under reduced motion too", () => {
    expect(decideMuseAutoAdvance(input({ endedId: "c", reducedMotion: true }))).toMatchObject({
      action: "advance",
      toIndex: 0,
      behavior: "instant",
      wrapped: true,
    });
  });

  it("a single-video feed replays instead of wrapping onto itself", () => {
    expect(decideMuseAutoAdvance(input({ items: [{ id: "a", kind: "video" }], endedId: "a" }))).toEqual({
      action: "replay",
      reason: "single_item",
    });
  });

  it("does not wrap when the first card is not a video we play", () => {
    const items = [
      { id: "a", kind: "embed" as const },
      { id: "b", kind: "video" as const },
    ];
    expect(decideMuseAutoAdvance(input({ items, endedId: "b" }))).toEqual({ action: "replay", reason: "no_wrap_target" });
  });

  it("does not wrap again within the minimum gap since the last wrap (or since its first card really played)", () => {
    expect(decideMuseAutoAdvance(input({ endedId: "c", lastWrap: { msAgo: MUSE_WRAP_MIN_INTERVAL_MS - 1 } }))).toEqual({
      action: "replay",
      reason: "wrap_throttled",
    });
  });

  it("wraps again once the gap has passed, even if the earlier wrap's first card never played (no permanent latch)", () => {
    expect(
      decideMuseAutoAdvance(input({ endedId: "c", lastWrap: { msAgo: MUSE_WRAP_MIN_INTERVAL_MS } })),
    ).toMatchObject({ action: "advance", toIndex: 0, wrapped: true });
  });

  it("does not wait or wrap in the middle of the list", () => {
    expect(decideMuseAutoAdvance(input({ hasMore: true }))).toMatchObject({ action: "advance", toIndex: 1, wrapped: false });
  });

  it("never wraps when something else blocks the advance (paused, overlay, scrolling, hidden tab, seek)", () => {
    for (const blocker of [
      { userPaused: true },
      { overlayOpen: true },
      { userInteracting: true },
      { documentVisible: false },
      { msSinceUserSeek: 10 },
    ]) {
      expect(decideMuseAutoAdvance(input({ endedId: "c", ...blocker })).action, JSON.stringify(blocker)).not.toBe("advance");
    }
  });

  it("a duplicate ended right after a wrap does not wrap twice", () => {
    expect(decideMuseAutoAdvance(input({ endedId: "c", recentAdvance: { fromId: "c", msAgo: 20 } })).action).toBe("ignore");
  });
});

describe("decideMuseAutoAdvance: a hidden tab and a seek", () => {
  it("defers (parks the video, decides again when the tab is visible) instead of replaying or advancing", () => {
    expect(decideMuseAutoAdvance(input({ documentVisible: false }))).toEqual({ action: "defer", reason: "tab_hidden" });
  });

  it("the retry when visible again advances like a normal end", () => {
    expect(decideMuseAutoAdvance(input({ documentVisible: true }))).toMatchObject({ action: "advance", toIndex: 1 });
  });

  it("a card that is no longer the watched one, or was paused meanwhile, is ignored on the retry", () => {
    expect(decideMuseAutoAdvance(input({ cardActive: false })).action).toBe("ignore");
    expect(decideMuseAutoAdvance(input({ userPaused: true })).action).toBe("ignore");
  });

  it("an ended right after the viewer's own seek replays instead of advancing", () => {
    expect(decideMuseAutoAdvance(input({ msSinceUserSeek: 0 }))).toEqual({ action: "replay", reason: "after_seek" });
    expect(decideMuseAutoAdvance(input({ msSinceUserSeek: MUSE_SEEK_END_GUARD_MS - 1 })).action).toBe("replay");
  });

  it("a natural end, a seek long before the end, or no seek at all still advances", () => {
    expect(decideMuseAutoAdvance(input({ msSinceUserSeek: null })).action).toBe("advance");
    expect(decideMuseAutoAdvance(input({ msSinceUserSeek: MUSE_SEEK_END_GUARD_MS })).action).toBe("advance");
    expect(decideMuseAutoAdvance(input({ msSinceUserSeek: 20_000 })).action).toBe("advance");
  });

  it("ignores a clock that ran backwards for the seek", () => {
    expect(decideMuseAutoAdvance(input({ msSinceUserSeek: -5 })).action).toBe("advance");
  });
});

describe("decideMuseAutoAdvance: never advances when it would be wrong", () => {
  it("ignores an ended card that is not in the list", () => {
    expect(decideMuseAutoAdvance(input({ endedId: "gone" }))).toEqual({ action: "ignore", reason: "unknown_item" });
  });

  it("ignores a card that is not the watched one (the viewer scrolled away)", () => {
    expect(decideMuseAutoAdvance(input({ cardActive: false }))).toEqual({ action: "ignore", reason: "not_active" });
  });

  it("ignores when the viewer paused / holds / scrubs it, or a call holds the media", () => {
    expect(decideMuseAutoAdvance(input({ userPaused: true }))).toEqual({ action: "ignore", reason: "held" });
    expect(decideMuseAutoAdvance(input({ callHold: true }))).toEqual({ action: "ignore", reason: "held" });
  });

  it("ignores when the feed is not the rendered Muse screen", () => {
    expect(decideMuseAutoAdvance(input({ screenActive: false }))).toEqual({ action: "ignore", reason: "screen_inactive" });
  });

  it("replays, not advances, with comments / a share sheet / any modal open", () => {
    expect(decideMuseAutoAdvance(input({ overlayOpen: true }))).toEqual({ action: "replay", reason: "overlay_open" });
  });

  it("replays while the viewer's own finger, wheel or scroll is moving the feed", () => {
    expect(decideMuseAutoAdvance(input({ userInteracting: true }))).toEqual({
      action: "replay",
      reason: "user_interacting",
    });
  });

  it("replays a clip too short to be real, so a broken file cannot race through the list", () => {
    expect(decideMuseAutoAdvance(input({ durationSeconds: 0 })).action).toBe("replay");
    expect(decideMuseAutoAdvance(input({ durationSeconds: MUSE_MIN_ADVANCE_DURATION_SECONDS - 0.01 }))).toMatchObject({
      action: "replay",
      reason: "too_short",
    });
  });

  it("ignores a duplicate `ended` for the card that just advanced", () => {
    expect(decideMuseAutoAdvance(input({ recentAdvance: { fromId: "a", msAgo: 0 } }))).toEqual({
      action: "ignore",
      reason: "duplicate",
    });
    expect(
      decideMuseAutoAdvance(input({ recentAdvance: { fromId: "a", msAgo: MUSE_ADVANCE_DEDUPE_MS - 1 } })).action,
    ).toBe("ignore");
  });

  it("checks being watched before anything that would replay (an unwatched card is never replayed)", () => {
    expect(
      decideMuseAutoAdvance(input({ cardActive: false, overlayOpen: true, documentVisible: false })).action,
    ).toBe("ignore");
  });

  it("a held card is ignored even at the end of the list (no replay of a paused video)", () => {
    expect(decideMuseAutoAdvance(input({ endedId: "c", userPaused: true })).action).toBe("ignore");
  });

  it("every blocking input on its own stops an advance", () => {
    const blockers: Partial<MuseAutoAdvanceInput>[] = [
      { cardActive: false },
      { userPaused: true },
      { callHold: true },
      { documentVisible: false },
      { screenActive: false },
      { overlayOpen: true },
      { userInteracting: true },
      { durationSeconds: 0.1 },
      { recentAdvance: { fromId: "a", msAgo: 5 } },
      { endedId: "c", hasMore: true },
      { msSinceUserSeek: 5 },
    ];
    for (const blocker of blockers) {
      expect(decideMuseAutoAdvance(input(blocker)).action, JSON.stringify(blocker)).not.toBe("advance");
    }
  });

  it("two ended events in a row advance exactly once when the second is fed the first's record", () => {
    expect(decideMuseAutoAdvance(input()).action).toBe("advance");
    expect(decideMuseAutoAdvance(input({ recentAdvance: { fromId: "a", msAgo: 30 } })).action).toBe("ignore");
  });
});

describe("museUserIsInteracting", () => {
  it("is false with no touch, wheel or scroll on record", () => {
    expect(museUserIsInteracting({ pointerDownMsAgo: null, wheelMsAgo: null, scrollMsAgo: null })).toBe(false);
  });

  it("is true while a pointer is down", () => {
    expect(museUserIsInteracting({ pointerDownMsAgo: 0, wheelMsAgo: null, scrollMsAgo: null })).toBe(true);
    expect(museUserIsInteracting({ pointerDownMsAgo: 2000, wheelMsAgo: null, scrollMsAgo: null })).toBe(true);
  });

  it("treats a pointer 'down' for ages as a lost pointerup, not a held finger", () => {
    expect(
      museUserIsInteracting({ pointerDownMsAgo: MUSE_POINTER_DOWN_STALE_MS, wheelMsAgo: null, scrollMsAgo: null }),
    ).toBe(false);
  });

  it("is true for a moment after a wheel turn or a scroll event, then false", () => {
    expect(museUserIsInteracting({ pointerDownMsAgo: null, wheelMsAgo: 10, scrollMsAgo: null })).toBe(true);
    expect(museUserIsInteracting({ pointerDownMsAgo: null, wheelMsAgo: null, scrollMsAgo: 10 })).toBe(true);
    expect(
      museUserIsInteracting({
        pointerDownMsAgo: null,
        wheelMsAgo: MUSE_INTERACTION_QUIET_MS,
        scrollMsAgo: MUSE_INTERACTION_QUIET_MS,
      }),
    ).toBe(false);
  });

  it("ignores a clock that ran backwards", () => {
    expect(museUserIsInteracting({ pointerDownMsAgo: -5, wheelMsAgo: -5, scrollMsAgo: -5 })).toBe(false);
  });
});

describe("endedDurationSeconds", () => {
  it("passes a finite non-negative length", () => {
    expect(endedDurationSeconds(12.5)).toBe(12.5);
    expect(endedDurationSeconds(0)).toBe(0);
  });

  it("is null for NaN (no metadata), Infinity (a recording), negatives, null and undefined", () => {
    expect(endedDurationSeconds(Number.NaN)).toBeNull();
    expect(endedDurationSeconds(Number.POSITIVE_INFINITY)).toBeNull();
    expect(endedDurationSeconds(-1)).toBeNull();
    expect(endedDurationSeconds(null)).toBeNull();
    expect(endedDurationSeconds(undefined)).toBeNull();
  });
});

// --- The sequences the feed and card run, as the same pure steps they call -----------------------------------------------

describe("the wait for more cards", () => {
  const wait = { startLength: 3, startCursor: "c1" };

  it("is finished by new cards, or by the cursor going away, not by an unrelated update", () => {
    expect(loadWaitFinished({ ...wait, length: 3, cursor: "c1" })).toBe(false);
    expect(loadWaitFinished({ ...wait, length: 5, cursor: "c2" })).toBe(true);
    expect(loadWaitFinished({ ...wait, length: 3, cursor: null })).toBe(true);
    expect(loadWaitFinished({ ...wait, length: 4, cursor: "c1" })).toBe(true);
  });

  it("wait, then new cards arrive: the retry advances to the first NEW card", () => {
    const before = [...ITEMS];
    expect(decideMuseAutoAdvance(input({ items: before, endedId: "c", hasMore: true }))).toEqual({
      action: "wait",
      reason: "load_more",
    });
    const after = [...before, { id: "d", kind: "video" as const }, { id: "e", kind: "video" as const }];
    expect(loadWaitFinished({ startLength: 3, startCursor: "c1", length: after.length, cursor: "c2" })).toBe(true);
    expect(decideMuseAutoAdvance(input({ items: after, endedId: "c", hasMore: true, loadWaited: true }))).toMatchObject({
      action: "advance",
      toIndex: 3,
      wrapped: false,
    });
  });

  it("wait, then the timeout with nothing new: the retry replays once instead of waiting again", () => {
    expect(decideMuseAutoAdvance(input({ endedId: "c", hasMore: true }))).toMatchObject({ action: "wait" });
    expect(decideMuseAutoAdvance(input({ endedId: "c", hasMore: true, loadWaited: true }))).toEqual({
      action: "replay",
      reason: "end_of_feed",
    });
  });

  it("wait, then a failed load (cursor unchanged, nothing new): the retry replays, the wait is not endless", () => {
    expect(decideMuseAutoAdvance(input({ endedId: "c", hasMore: true, loadWaited: true })).action).toBe("replay");
  });

  it("wait, then the last page was empty and the cursor went: the retry wraps", () => {
    expect(decideMuseAutoAdvance(input({ endedId: "c", hasMore: false, loadWaited: true }))).toMatchObject({
      action: "advance",
      toIndex: 0,
      wrapped: true,
    });
  });
});

describe("a hidden tab then visible again", () => {
  it("defers while hidden and advances on the retry when visible", () => {
    expect(decideMuseAutoAdvance(input({ documentVisible: false })).action).toBe("defer");
    expect(decideMuseAutoAdvance(input({ documentVisible: true }))).toMatchObject({ action: "advance", toIndex: 1 });
  });

  it("the retry does nothing if the viewer paused the card or moved to another meanwhile", () => {
    expect(decideMuseAutoAdvance(input({ userPaused: true })).action).toBe("ignore");
    expect(decideMuseAutoAdvance(input({ cardActive: false })).action).toBe("ignore");
  });
});

describe("seeking near the end", () => {
  it("replays right after a seek, advances on the natural end of the replay later", () => {
    expect(decideMuseAutoAdvance(input({ msSinceUserSeek: 120 }))).toEqual({ action: "replay", reason: "after_seek" });
    // The replay then plays out: no seek for many seconds before its end.
    expect(decideMuseAutoAdvance(input({ msSinceUserSeek: 14_000 })).action).toBe("advance");
  });
});

describe("nextScrollVerifyStep: the scroll after an advance did or did not happen", () => {
  const base = { startTop: 0, targetTop: 800, userInteracting: false };

  it("is done once the feed arrived, or is clearly moving toward the target", () => {
    expect(nextScrollVerifyStep({ ...base, attempt: 0, currentTop: 800 })).toBe("done");
    expect(nextScrollVerifyStep({ ...base, attempt: 0, currentTop: 800 - MUSE_SCROLL_ARRIVED_PX })).toBe("done");
    expect(nextScrollVerifyStep({ ...base, attempt: 0, currentTop: 400 })).toBe("done");
  });

  it("not moved: one instant retry, and if that did not move either, replay", () => {
    expect(nextScrollVerifyStep({ ...base, attempt: 0, currentTop: 0 })).toBe("retry_instant");
    expect(nextScrollVerifyStep({ ...base, attempt: 1, currentTop: 0 })).toBe("replay");
  });

  it("any move away from where it started is left alone: the viewer landed on another card than the target", () => {
    expect(nextScrollVerifyStep({ ...base, startTop: 400, attempt: 0, currentTop: 100 })).toBe("done");
    expect(nextScrollVerifyStep({ ...base, startTop: 800, targetTop: 1600, attempt: 0, currentTop: 0 })).toBe("done");
    expect(nextScrollVerifyStep({ ...base, startTop: 0, targetTop: 1600, attempt: 1, currentTop: 800 })).toBe("done");
  });

  it("flicked away and back to exactly the start: done while the viewer is interacting, else still stuck (retry)", () => {
    expect(nextScrollVerifyStep({ ...base, attempt: 0, currentTop: 0, userInteracting: true })).toBe("done");
    expect(nextScrollVerifyStep({ ...base, attempt: 0, currentTop: 0, userInteracting: false })).toBe("retry_instant");
  });

  it("stuck exactly at the start: retry, then replay", () => {
    expect(nextScrollVerifyStep({ ...base, startTop: 1600, targetTop: 2400, attempt: 0, currentTop: 1600 })).toBe(
      "retry_instant",
    );
    expect(nextScrollVerifyStep({ ...base, startTop: 1600, targetTop: 2400, attempt: 1, currentTop: 1600 })).toBe("replay");
    // A pixel or two of rounding is still "at the start".
    expect(nextScrollVerifyStep({ ...base, attempt: 0, currentTop: MUSE_SCROLL_ARRIVED_PX })).toBe("retry_instant");
  });

  it("the viewer's own scrolling ends the check (never fights them, never replays under them)", () => {
    expect(nextScrollVerifyStep({ ...base, attempt: 0, currentTop: 0, userInteracting: true })).toBe("done");
    expect(nextScrollVerifyStep({ ...base, attempt: 1, currentTop: 0, userInteracting: true })).toBe("done");
  });

  it("a wrap upward is judged the same way", () => {
    const wrap = { startTop: 1600, targetTop: 0, userInteracting: false };
    expect(nextScrollVerifyStep({ ...wrap, attempt: 0, currentTop: 0 })).toBe("done");
    expect(nextScrollVerifyStep({ ...wrap, attempt: 0, currentTop: 1600 })).toBe("retry_instant");
    expect(nextScrollVerifyStep({ ...wrap, attempt: 1, currentTop: 1600 })).toBe("replay");
  });

  it("the whole sequence: smooth scroll dropped, retry dropped, then replay", () => {
    const steps = [
      nextScrollVerifyStep({ ...base, attempt: 0, currentTop: 0 }),
      nextScrollVerifyStep({ ...base, attempt: 1, currentTop: 0 }),
    ];
    expect(steps).toEqual(["retry_instant", "replay"]);
  });
});

describe("the separate sound track", () => {
  it("is paused for every outcome that leaves the video parked or moves away, and restarted only for a replay", () => {
    expect(audioActionForOutcome("wait")).toBe("pause");
    expect(audioActionForOutcome("defer")).toBe("pause");
    expect(audioActionForOutcome("ignore")).toBe("pause");
    expect(audioActionForOutcome("advance")).toBe("pause");
    expect(audioActionForOutcome("replay")).toBe("restart");
  });

  it("is rewound when an ended video plays again (a tap, scrolling back, the retry), not when a running one starts", () => {
    expect(audioNeedsRewindOnPlay({ videoEnded: true, hasAudio: true })).toBe(true);
    expect(audioNeedsRewindOnPlay({ videoEnded: false, hasAudio: true })).toBe(false);
    expect(audioNeedsRewindOnPlay({ videoEnded: true, hasAudio: false })).toBe(false);
  });

  it("parked then resumed: a wait that ends in a replay pauses the track first and restarts it with the video", () => {
    const first = decideMuseAutoAdvance(input({ endedId: "c", hasMore: true }));
    expect(first.action).toBe("wait");
    expect(audioActionForOutcome(first.action)).toBe("pause");
    const second = decideMuseAutoAdvance(input({ endedId: "c", hasMore: true, loadWaited: true }));
    expect(audioActionForOutcome(second.action)).toBe("restart");
  });
});

describe("modalBlocksAutoAdvance: only a modal really open over the feed counts", () => {
  const open = { hiddenByAncestor: false, rectCount: 1, width: 320, height: 480, visibility: "visible", display: "block" };

  it("a real sheet, comments or dialog blocks", () => {
    expect(modalBlocksAutoAdvance(open)).toBe(true);
  });

  it("a hidden, collapsed or invisible stray one never does", () => {
    expect(modalBlocksAutoAdvance({ ...open, hiddenByAncestor: true })).toBe(false);
    expect(modalBlocksAutoAdvance({ ...open, display: "none", rectCount: 0 })).toBe(false);
    expect(modalBlocksAutoAdvance({ ...open, visibility: "hidden" })).toBe(false);
    expect(modalBlocksAutoAdvance({ ...open, rectCount: 0 })).toBe(false);
    expect(modalBlocksAutoAdvance({ ...open, width: 0 })).toBe(false);
    expect(modalBlocksAutoAdvance({ ...open, height: 0 })).toBe(false);
  });
});
