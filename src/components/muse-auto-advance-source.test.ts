import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Source guards for "play the next Muse when this one ends" (rules and unit tests: src/lib/muse-auto-advance.ts).
// They read the component so the wiring that cannot be exercised in node stays as designed.

const feed = readFileSync(join(__dirname, "muse-feed.tsx"), "utf8");
const cardSource = feed.slice(feed.indexOf("function MuseCard("));
const feedSource = feed.slice(feed.indexOf("export function MuseFeed("), feed.indexOf("function MuseCard("));
const videoStart = cardSource.search(/<video\s+ref=/);
// Without the // comments inside the tag (one of them explains why there is no loop).
const videoTag = cardSource
  .slice(videoStart, cardSource.indexOf("/>", videoStart))
  .replace(/^\s*\/\/.*$/gm, "");
const audioStart = cardSource.indexOf("<audio");
const audioTag = cardSource.slice(audioStart, cardSource.indexOf("/>", audioStart));
const handler = feedSource.slice(feedSource.indexOf("function handleVideoEnded("), feedSource.indexOf("if (items.length === 0)"));

describe("Muse auto-advance wiring", () => {
  it("the Muse <video> does not loop (a looping video never fires ended) and listens for ended", () => {
    expect(videoStart).toBeGreaterThan(-1);
    expect(videoTag).not.toMatch(/\bloop\b/);
    expect(videoTag).toMatch(/onEnded=\{\(\) => handleVideoEnded\("end"\)\}/);
    expect(videoTag).toMatch(/onSeeking=\{handleSeeking\}/);
  });

  it("a separate sound track keeps looping on its own, and is restarted with a replayed video", () => {
    expect(audioTag).toMatch(/\bloop\b/);
    expect(cardSource).toMatch(/for \(const el of \[videoRef\.current, audioRef\.current\]\)/);
  });

  it("the card reports what it knows and replays only when the feed says so", () => {
    expect(cardSource).toMatch(/onVideoEnded\(\s*\{\s*active: isVisibleRef\.current,/);
    expect(cardSource).toMatch(/if \(outcome === "replay"\) replayFromStart\(\);/);
    // The visible flag is kept in a ref, set from the observer itself (the state can lag the event).
    expect(cardSource).toMatch(/isVisibleRef\.current = visible;/);
  });

  it("the feed decides with the pure rules, with every guard input wired", () => {
    expect(handler).toMatch(/decideMuseAutoAdvance\(\{/);
    for (const field of [
      "cardActive:",
      "userPaused:",
      "callHold:",
      'documentVisible: document.visibilityState === "visible"',
      "screenActive:",
      "overlayOpen:",
      "userInteracting:",
      "reducedMotion,",
      "recentAdvance:",
      "lastWrap:",
      "loadWaited:",
      "msSinceUserSeek:",
    ]) {
      expect(handler, field).toContain(field);
    }
    // Comments, the share sheet and any other aria-modal that does not contain the feed (the overlay viewer does).
    expect(handler).toMatch(/commentsOpenForId !== null \|\| shareMuseId !== null \|\| modalOpenOutside\(feed\)/);
    expect(feed).toMatch(/if \(el\.contains\(feed\)\) return false;/);
    expect(feed).toMatch(/modalBlocksAutoAdvance\(\{/);
  });

  it("an advance only scrolls the feed's own container: no history entry, no router, no scrollIntoView", () => {
    expect(handler).toMatch(/feed\.scrollTo\(\{ top: target\.offsetTop, behavior: decision\.behavior \}\)/);
    expect(handler).not.toMatch(/history\.|router\.|scrollIntoView|window\.scroll/);
    // Never throws into the media element's event dispatch.
    expect(handler).toMatch(/try \{[\s\S]*\} catch \{\s*return "replay";/);
    // The end of the list: the existing load-more, started by the wait.
    expect(handler).toMatch(/void loadMore\(\)\.catch/);
    // The wrap is the same scroll to the first card: no history, and its play is confirmed from the video's own event.
    expect(handler).toMatch(/if \(decision\.wrapped\) lastWrapRef\.current = /);
    expect(feedSource).toMatch(/items\[0\]\?\.id === museId\) \{/);
    expect(videoTag).toMatch(/onPlaying=\{onVideoPlaying\}/);
  });

  it("the feed notes the viewer's own touch, wheel and scroll without taking over any of them", () => {
    expect(feedSource).toMatch(/onPointerDown=\{/);
    expect(feedSource).toMatch(/onWheel=\{/);
    expect(feedSource).toMatch(/onScroll=\{/);
  });

  it("the only timer is the bounded load wait, cleared when it finishes and on unmount", () => {
    expect((handler.match(/setTimeout/g) ?? []).length).toBe(1);
    expect(handler).toMatch(/window\.setTimeout\(finishWait, MUSE_LOAD_WAIT_MS\)/);
    expect(feedSource).toMatch(/window\.clearTimeout\(wait\.timer\)/);
    expect(feedSource).toMatch(/\(\) => \{\s*if \(waitRef\.current\) window\.clearTimeout\(waitRef\.current\.timer\);/);
    expect(handler).not.toMatch(/setInterval|addEventListener|IntersectionObserver/);
  });

  it("an advance or wrap un-pauses the card it moves to, and the card starts it through the muted fallback", () => {
    expect(handler).toMatch(/setResumeToken\(\{ id: targetId/);
    expect(cardSource).toMatch(/if \(resumeToken\?\.id === item\.id\) setPaused\(false\);/);
    // The play effect and a replay share one start that retries muted and shows the "Tap for sound" pill.
    expect(cardSource).toMatch(/async function startMedia\(el: HTMLMediaElement\)/);
    expect(cardSource).toMatch(/if \(shouldPlay\) void startMedia\(video\)/);
    expect(cardSource).toMatch(/void startMedia\(el\);/);
  });

  it("a wrap re-anchors its interval at the first card's real play, and nothing latches a wrap off for good", () => {
    expect(feedSource).toMatch(/wrap\.playConfirmed = true;\s*wrap\.at = clockMs\(\);/);
    expect(feed).not.toMatch(/playConfirmed: lastWrapRef/);
  });

  it("a hidden tab parks the video and retries when visible again; the listener lives only while parked", () => {
    expect(cardSource).toMatch(/if \(outcome === "defer"\) \{\s*setAwaitingVisible\(true\);/);
    expect(cardSource).toMatch(/if \(!awaitingVisible\) return;/);
    expect(cardSource).toMatch(/document\.addEventListener\("visibilitychange", onChange\);\s*return \(\) => document\.removeEventListener\("visibilitychange", onChange\);/);
    // A retry only runs while the video still sits at its end.
    expect(cardSource).toMatch(/if \(source !== "end" && !\(video \? video\.ended : embedEndedRef\.current\)\) return;/);
  });

  it("a separate sound track is paused whenever the video is parked, and rewound with an ended video that plays again", () => {
    expect(cardSource).toMatch(/if \(audioActionForOutcome\(outcome\) === "pause"\) audioRef\.current\?\.pause\(\);/);
    expect(cardSource).toMatch(/audioNeedsRewindOnPlay\(\{ videoEnded: Boolean\(video\?\.ended\), hasAudio: true \}\)/);
  });

  it("an advance's scroll is verified by one bounded timer: instant retry, then replay; cleared on unmount", () => {
    expect(feed).toMatch(/function armScrollVerify\(/);
    expect((feed.slice(feed.indexOf("function armScrollVerify("), feed.indexOf("/** Where a press")).match(/setTimeout/g) ?? []).length).toBe(1);
    expect(feed).toMatch(/if \(slot\.current\) window\.clearTimeout\(slot\.current\.timer\);/);
    expect(feed).toMatch(/feed\.scrollTo\(\{ top: check\.targetTop, behavior: "instant" \}\);/);
    expect(feed).toMatch(/else if \(step === "replay"\) \{\s*check\.replay\(\);/);
    expect(handler).toMatch(/armScrollVerify\(\s*verifyRef,/);
    expect(feedSource).toMatch(/if \(verifyRef\.current\) window\.clearTimeout\(verifyRef\.current\.timer\);/);
    // The check only ever scrolls the feed itself.
    const armed = feed.slice(feed.indexOf("function armScrollVerify("), feed.indexOf("/** Where a press"));
    expect(armed).not.toMatch(/history\.|router\.|scrollIntoView/);
  });

  it("the viewer taking over the feed cancels the scroll check (touch, pointer, wheel, a scroll that is not ours)", () => {
    expect(feed).toMatch(/function cancelScrollVerify\(slot: ScrollVerify\)/);
    expect(feedSource).toMatch(/onPointerDown=\{\(e\) => \{\s*cancelScrollVerify\(verifyRef\);/);
    expect(feedSource).toMatch(/onTouchStart=\{\(\) => cancelScrollVerify\(verifyRef\)\}/);
    expect(feedSource).toMatch(/onWheel=\{\(\) => \{\s*cancelScrollVerify\(verifyRef\);/);
    expect(feedSource).toMatch(
      /onScroll=\{\(\) => \{[^}]*if \(verifyRef\.current && clockMs\(\) > verifyRef\.current\.ownUntil\) cancelScrollVerify\(verifyRef\);/,
    );
    expect(feed).toMatch(/slot\.current = \{ timer, ownUntil: clockMs\(\) \+ delay \};/);
  });

  it("a failing load-more is reported to Sentry once per feed, not on every last-card ending", () => {
    expect(feedSource).toMatch(
      /if \(!loadFailureReportedRef\.current\) \{\s*loadFailureReportedRef\.current = true;\s*void captureError\(error, \{ component: "muse-feed", flow: "loadMore" \}\);/,
    );
    // The wait still ends at once and the flag is still released.
    expect(feedSource).toMatch(/finishWait\(\);\s*\} finally \{\s*loadingMoreRef\.current = false;/);
  });

  it("a play refused even muted marks the card paused (Play button and tap work), once", () => {
    const start = cardSource.slice(cardSource.indexOf("async function startMedia("), cardSource.indexOf("const userSeekAtRef"));
    expect(start).toMatch(/if \(el === videoRef\.current\) setPaused\(true\);/);
    expect(start).not.toMatch(/setTimeout|setInterval|while \(|for \(/);
  });

  it("a failed load-more releases its flag, reports the error and ends the wait", () => {
    const load = feedSource.slice(feedSource.indexOf("const loadMore = useCallback"), feedSource.indexOf("// The load finished (new cards"));
    expect(feedSource).toMatch(/\} catch \(error\) \{\s*if \(!loadFailureReportedRef\.current\) \{/);
    expect(feedSource).toMatch(/\} finally \{\s*loadingMoreRef\.current = false;/);
    expect(load).toContain("finishWait();");
  });

  it("the viewer's seeks are tracked apart from our own rewind", () => {
    expect(cardSource).toMatch(/programmaticSeekAtRef\.current = clockMs\(\);/);
    expect(cardSource).toMatch(/if \(now - programmaticSeekAtRef\.current < 300\) return;/);
    expect(cardSource).toMatch(/userSeekAtRef\.current = now;/);
  });
});
