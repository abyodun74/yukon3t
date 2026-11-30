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

  it("a ring check that can't reach the server because the page is stale recovers instead of throwing", () => {
    const body = callbackBody(source, "checkIncoming");
    expect(body).toMatch(/fetched = await getIncomingCall\(\);/);
    expect(body).toMatch(/looksLikeStaleServerActionError\(error\)[\s\S]*recoverStaleForCall\(\{ userId: currentUserId, actionFailed: true \}\)/);
    // Other failures are rethrown, as before.
    expect(body).toMatch(/throw error;/);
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

  it("each composer that stashes its text restores it under the same key", () => {
    for (const file of ["components/post-composer.tsx", "components/comment-composer.tsx"]) {
      const source = read(file);
      expect(source, file).toContain("data-reload-draft={reloadDraftKey}");
      expect(source, file).toMatch(/useReloadDraftRestore\(reloadDraftKey,/);
    }
    expect(read("components/chat-thread.tsx")).toContain("data-reload-draft={RELOAD_DRAFT_KEPT}");
  });

  it("composers hold reloads for unsent media apart from work in flight", () => {
    const post = read("components/post-composer.tsx");
    expect(post).toMatch(/useReloadHold\("work", isPending \|\| status === "uploading" \|\| nativeVideoUploading\)/);
    expect(post).toMatch(/useReloadHold\("media", imageCount > 0 \|\| hasOtherMedia\)/);
    const comment = read("components/comment-composer.tsx");
    expect(comment).toMatch(/useReloadHold\("media", hasOtherMedia\)/);
    expect(comment).toMatch(/useReloadHold\("work", isPending\)/);
    expect(read("components/chat-thread.tsx")).toMatch(/useReloadHold\(\s*"media",\s*Boolean\(pendingImage \|\| pendingVideo \|\| pendingGif\)/);
  });

  it("sign-out clears the carried drafts and any carried Accept", () => {
    const signOut = read("lib/sign-out-client.ts");
    expect(signOut).toContain("clearReloadDrafts();");
    expect(signOut).toContain("clearCallAcceptIntent();");
  });
});
