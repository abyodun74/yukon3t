import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const offline = vi.hoisted(() => ({ value: false }));
vi.mock("@/lib/post-outbox-client", () => ({ isDeviceOffline: () => offline.value }));

import { pushUnlessOffline, refreshUnlessOffline, replaceUnlessOffline } from "@/lib/offline-safe-router";

function fakeRouter() {
  return { refresh: vi.fn(), push: vi.fn(), replace: vi.fn() };
}

describe("offline-safe router calls (behaviour)", () => {
  beforeEach(() => {
    offline.value = false;
  });

  it("online: each one makes the plain router call and says so", () => {
    const r = fakeRouter();
    expect(refreshUnlessOffline(r)).toBe(true);
    expect(pushUnlessOffline(r, "/muse")).toBe(true);
    expect(replaceUnlessOffline(r, "/collab")).toBe(true);
    expect(r.refresh).toHaveBeenCalledTimes(1);
    expect(r.push).toHaveBeenCalledWith("/muse");
    expect(r.replace).toHaveBeenCalledWith("/collab");
  });

  it("offline (isDeviceOffline, the composers' own notion): nothing reaches the router", () => {
    offline.value = true;
    const r = fakeRouter();
    expect(refreshUnlessOffline(r)).toBe(false);
    expect(pushUnlessOffline(r, "/home")).toBe(false);
    expect(replaceUnlessOffline(r, "/collab")).toBe(false);
    expect(r.refresh).not.toHaveBeenCalled();
    expect(r.push).not.toHaveBeenCalled();
    expect(r.replace).not.toHaveBeenCalled();
  });

  it("the offline check is made at call time, not at import", () => {
    const r = fakeRouter();
    offline.value = true;
    refreshUnlessOffline(r);
    offline.value = false;
    refreshUnlessOffline(r);
    expect(r.refresh).toHaveBeenCalledTimes(1);
  });

  it("an explicit predicate wins over the default", () => {
    offline.value = false;
    const r = fakeRouter();
    expect(refreshUnlessOffline(r, () => true)).toBe(false);
    expect(pushUnlessOffline(r, "/x", () => true)).toBe(false);
    expect(replaceUnlessOffline(r, "/x", () => true)).toBe(false);
    expect(r.refresh).not.toHaveBeenCalled();
  });
});

// Source guards: a post saved to the outbox while offline must never trigger router.refresh/push/replace, because the
// failed RSC fetch makes Next fall back to a hard navigation (the service worker's offline page), which kills the page
// and the native hand-off with it (seen on a real phone, 2026-12-13: Story Share offline).
const read = (p: string) => readFileSync(path.join(process.cwd(), "src", p), "utf8");
const between = (s: string, start: string, end: string) => {
  const a = s.indexOf(start);
  const b = s.indexOf(end, a + start.length);
  expect(a, start).toBeGreaterThan(-1);
  expect(b, end).toBeGreaterThan(a);
  return s.slice(a, b);
};

describe("no composer completion path refreshes or navigates while offline (source guard)", () => {
  it("no bare router.refresh() in any composer or the outbox tray", () => {
    for (const f of [
      "components/story-upload-modal.tsx",
      "components/muse-composer.tsx",
      "components/post-composer.tsx",
      "components/collab-create-form.tsx",
      "components/share-target-gate.tsx",
      "components/post-outbox-tray.tsx",
    ]) {
      expect(read(f), f).not.toMatch(/router\.refresh\(/);
    }
  });

  it("Story modal: both Share paths refresh only through refreshUnlessOffline", () => {
    const s = read("components/story-upload-modal.tsx");
    expect(s.match(/refreshUnlessOffline\(router\)/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
  });

  it("Muse: saving for later does not navigate", () => {
    const body = between(read("components/muse-composer.tsx"), "async function saveForLater(", "if (isDeviceOffline())");
    expect(body).not.toMatch(/router\.(push|replace|refresh)\(/);
    expect(body).toContain("refreshUnlessOffline(router)");
  });

  it("Post composer: the reset after a saved post refreshes only when online", () => {
    const body = between(read("components/post-composer.tsx"), "function resetAfterPost(", "function buildOptimisticPreview(");
    expect(body).not.toMatch(/router\.(push|replace|refresh)\(/);
    expect(body).toContain("refreshUnlessOffline(router)");
  });

  it("Collab: saving for later replaces the page only when online", () => {
    const body = between(read("components/collab-create-form.tsx"), "const saveForLater = async", "if (isDeviceOffline())");
    expect(body).not.toMatch(/router\.(push|replace|refresh)\(/);
    expect(body).toContain('replaceUnlessOffline(router, "/collab")');
  });

  it("share-in: what is saved for later never navigates offline", () => {
    const s = read("components/share-target-gate.tsx");
    const finish = between(s, "async function finishSavedForLater(", "function publishToFeed(");
    expect(finish).not.toMatch(/router\.(push|replace|refresh)\(/);
    const feedOffline = between(s, "function publishToFeed(", "const localId = newRequestId()");
    expect(feedOffline).not.toMatch(/router\.(push|replace|refresh)\(/);
  });
});
