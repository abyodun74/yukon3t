import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Source guards for the stale-build (Server Action skew) recovery wiring: the rules themselves are tested in
// src/lib/stale-build*.test.ts, reload-draft-stash.test.ts and stale-call-accept.test.ts; these check that the
// components actually route through them.

const src = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(src, file), "utf8");

/** The body of `const name = useCallback(async (...) => { ... }` up to the matching `}, [`. */
function callbackBody(source: string, name: string): string {
  const start = source.indexOf(`const ${name} = useCallback(`);
  expect(start, name).toBeGreaterThanOrEqual(0);
  const end = source.indexOf("\n  }, [", start);
  expect(end, name).toBeGreaterThan(start);
  return source.slice(start, end);
}

describe("swallowed pollers report a stale page", () => {
  it("the presence heartbeat passes its failure to noteStaleActionError instead of dropping it", () => {
    const source = read("components/presence-heartbeat.tsx");
    expect(source).toContain("pingPresence(deviceTimeZone()).catch(noteStaleActionError)");
    expect(source).not.toMatch(/pingPresence\([^)]*\)\)?\.catch\(\(\) => \{\}\)/);
  });

  it("the Home live list and the host's live heartbeat do too", () => {
    expect(read("lib/use-active-live-streams.ts")).toMatch(/\.catch\(\(error: unknown\) => \{\s*noteStaleActionError\(error\);/);
    expect(read("components/live-stream-room.tsx")).toContain("recordLiveStreamHeartbeat(liveStreamId).catch(noteStaleActionError)");
  });
});

describe("incoming calls on a stale page", () => {
  const source = read("components/incoming-call-listener.tsx");

  it("an Accept whose respondToCall fails as stale recovers with the accept carried, instead of retrying", () => {
    const body = callbackBody(source, "acceptCall");
    expect(body).toMatch(/staleAnswer = looksLikeStaleServerActionError\(error\)/);
    expect(body).toMatch(/recoverStaleForCall\(\{ userId: currentUserId, acceptCallId: callId, actionFailed: true \}\)/);
    expect(body).toMatch(/if \(recovery === "reloading"\) return;/);
    expect(body).toMatch(/outcome = "stale"/);
    // The answer counts as work in flight (the banner can't reload over it) only until it settles, so the recovery
    // that follows doesn't block on its own hold.
    expect(body).toMatch(/const releaseInFlight = holdReload\("work"\);/);
    expect(body.indexOf("releaseInFlight();")).toBeLessThan(body.indexOf("recoverStaleForCall"));
    // The recovery decision comes before the retry scheduling.
    expect(body.indexOf("recoverStaleForCall")).toBeLessThan(body.indexOf("followUp === \"retry\""));
  });

  it("a ring check that can't reach the server uses only the strict automatic reload (no ring or Accept is known)", () => {
    const body = callbackBody(source, "checkIncoming");
    expect(body).toMatch(/fetched = await getIncomingCall\(\);/);
    expect(body).toMatch(/if \(noteStaleActionError\(error, \{ callsAffected: true \}\)\) return;/);
    expect(body).not.toContain("recoverStaleForCall");
    // Other failures are rethrown, as before.
    expect(body).toMatch(/throw error;/);
  });

  it("an Android call launch URL is acted on once per app session, and a tap while running always", () => {
    expect(source).toMatch(/if \(fromLaunch && !claimCallLaunchUrl\(url\)\) return;/);
    expect(source).toContain("handleUrl(launch?.url, true)");
    expect(source).toContain("handleUrl(event.url, false)");
    // The claim comes before any answer or decline.
    const handle = source.slice(source.indexOf("function handleUrl("), source.indexOf("(async () => {", source.indexOf("function handleUrl(")));
    expect(handle.indexOf("claimCallLaunchUrl")).toBeLessThan(handle.indexOf("answeredOutOfApp(callId)"));
  });

  it("a carried Accept is read once, in a layout effect, before the mount ring check, and only as an out-of-app answer", () => {
    expect(source).toMatch(
      /useLayoutEffect\(\(\) => \{\s*const carried = takeCallAcceptIntent\(currentUserId\);\s*if \(carried\?\.action === "accept"\) answers\.noteOutOfAppAnswer\(carried\.callId, carried\.at\);/,
    );
    // A carried Decline is sent (never an accept) and its ring is hidden.
    expect(source).toMatch(/carried\?\.action === "decline" && answers\.noteOutOfAppDecline\(carried\.callId\)/);
    expect(source).toMatch(/void respondToCall\(callId, false, currentCallDevice\(\)\)\.catch\(\(\) => null\);/);
    expect(source.match(/takeCallAcceptIntent\(/g)).toHaveLength(1);
    // Nothing but acceptCall's recovery ever writes one.
    expect(source).not.toContain("saveCallAcceptIntent");
  });

  it("primes the build check while a call rings, without waiting on it", () => {
    expect(source).toMatch(/if \(cardCallId\) primeBuildCheckForCall\(\);/);
  });

  it("a decline that fails as stale still stops the ring here", () => {
    const body = callbackBody(source, "declineCall");
    expect(body).toMatch(/if \(!looksLikeStaleServerActionError\(error\)\) throw error;/);
    expect(body).toMatch(/callKitRing\.declinedHere\(callId\)/);
    expect(body).toMatch(/carryAction: "decline"/);
  });
});

describe("the banner and the drafts it carries", () => {
  it("is mounted once in the root layout with the signed-in member's id", () => {
    const layout = read("app/layout.tsx");
    expect(layout.match(/<StaleUpdateBanner /g)).toHaveLength(1);
    expect(layout).toContain("<StaleUpdateBanner userId={member?.id ?? null} />");
  });

  it("sits on the floating layer, under the top bar: below sheets, calls and the session-switch prompt", () => {
    const banner = read("components/stale-update-banner.tsx");
    expect(banner).toContain("z-[var(--z-floating)]");
    expect(banner).toContain("top-[calc(var(--top-bar-height)+max(env(safe-area-inset-top)");
    expect(banner).not.toMatch(/z-\[var\(--z-(call|call-controls|incoming-call|session-switch|toast|system)\)\]/);
  });

  it("a composer marks its text keepable only while everything entered will visibly come back", () => {
    const post = read("components/post-composer.tsx");
    expect(post).toContain("data-reload-draft={draftKeptOnReload ? reloadDraftKey : undefined}");
    expect(post).toMatch(/useReloadDraftRestore\(reloadDraftKey,/);
    for (const part of ["background === null", "music === null", "!isEvent", "!audienceChanged", "!deviceChallenge", "imageCount === 0", "!hasOtherMedia"]) {
      expect(post.slice(post.indexOf("const draftKeptOnReload ="), post.indexOf("const draftKeptOnReload =") + 400), part).toContain(part);
    }
    expect(post).toMatch(/onChange=\{\(e\) => setAudienceChanged\(e\.target\.value !== defaultVisibility\)\}/);

    const comment = read("components/comment-composer.tsx");
    expect(comment).toContain("data-reload-draft={keepDraftOnReload && !hasOtherMedia ? reloadDraftKey : undefined}");
    expect(comment).toMatch(/keepDraftOnReload = false/);
    // Only the post page's own, always-open comment box keeps its text; the inline ones under a card don't.
    expect(read("app/post/[id]/page.tsx")).toContain("<CommentComposer postId={id} keepDraftOnReload />");
    for (const file of ["components/post-card.tsx", "components/comment-card.tsx"]) {
      expect(read(file), file).not.toContain("keepDraftOnReload");
    }

    const chat = read("components/chat-thread.tsx");
    expect(chat).toContain("data-reload-draft={draftSurvivesReload && !replyTarget ? RELOAD_DRAFT_KEPT : undefined}");
    expect(chat).toMatch(/draftSurvivesReload = false/);
    // A hidden chat reloads onto the PIN prompt: its draft is not visibly back.
    expect(read("app/messages/[id]/page.tsx")).toContain("draftSurvivesReload={!hidden}");
  });

  it("composers hold reloads for unsent media apart from work in flight", () => {
    const post = read("components/post-composer.tsx");
    expect(post).toMatch(/useReloadHold\("work", isPending \|\| status === "uploading" \|\| nativeVideoUploading\)/);
    expect(post).toMatch(/useReloadHold\("media", imageCount > 0 \|\| hasOtherMedia\)/);
    const comment = read("components/comment-composer.tsx");
    expect(comment).toMatch(/useReloadHold\("media", hasOtherMedia\)/);
    expect(comment).toMatch(/useReloadHold\("work", isPending\)/);
    const chat = read("components/chat-thread.tsx");
    expect(chat).toMatch(/useReloadHold\(\s*"media",\s*Boolean\(pendingImage \|\| pendingVideo \|\| pendingGif\)/);
    // A voice/video message actively uploading or sending is work in flight; a failed one is unsent media.
    expect(chat).toContain('useReloadHold("work", outbox.some((item) => item.phase !== "failed"));');
    expect(chat).toContain('outbox.some((item) => item.phase === "failed") ||');
    expect(chat).not.toMatch(/outbox\.length > 0/);
  });

  it("sign-out clears the carried drafts and any carried Accept", () => {
    const signOut = read("lib/sign-out-client.ts");
    expect(signOut).toContain("clearReloadDrafts();");
    expect(signOut).toContain("clearCallAcceptIntent();");
  });
});
