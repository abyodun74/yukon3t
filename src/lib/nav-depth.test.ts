import { describe, expect, it } from "vitest";
import { NAV_DEPTH_KEY, NAV_PREV_KEY, currentNavDepth, installNavDepthTracking, previousNavPath } from "./nav-depth";

/** A minimal session history with the same push/replace/back semantics as a browser's (forward entries truncated on push). */
function fakeHistory() {
  const entries: Array<{ state: unknown; url: string }> = [{ state: null, url: "/home" }];
  let index = 0;
  const history = {
    get state() {
      return entries[index].state;
    },
    pushState(data: unknown, _unused: string, url?: string | URL | null) {
      entries.splice(index + 1);
      entries.push({ state: data, url: String(url ?? entries[index].url) });
      index++;
    },
    replaceState(data: unknown, _unused: string, url?: string | URL | null) {
      entries[index] = { state: data, url: String(url ?? entries[index].url) };
    },
    back() {
      if (index > 0) index--;
    },
    get url() {
      return entries[index].url;
    },
  };
  return history as unknown as History & { back(): void; readonly url: string };
}

/** How Next's app router writes entries: a fresh object with only its own keys. */
const nextState = () => ({ __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: {} });

describe("nav depth", () => {
  it("counts pushes, keeps depth on replace, restores it on back", () => {
    const h = fakeHistory();
    const uninstall = installNavDepthTracking(h);
    // Next's first write on load (a replace).
    h.replaceState(nextState(), "", "/messages/abc");
    expect(currentNavDepth(h)).toBe(0);

    h.pushState(nextState(), "", "/u/x");
    expect(currentNavDepth(h)).toBe(1);
    h.pushState(nextState(), "", "/post/p");
    expect(currentNavDepth(h)).toBe(2);

    // router.replace / router.refresh: same entry, same depth.
    h.replaceState(nextState(), "", "/post/p?x=1");
    expect(currentNavDepth(h)).toBe(2);

    h.back();
    expect(currentNavDepth(h)).toBe(1);
    // Push after going back truncates the forward entry: depth follows the entry, not history.length.
    h.pushState(nextState(), "", "/circles/c");
    expect(currentNavDepth(h)).toBe(2);
    h.back();
    h.back();
    expect(currentNavDepth(h)).toBe(0);
    uninstall();
  });

  it("a cold landing that is replaced (push tap, hidden-chat PIN) has nothing behind it", () => {
    const h = fakeHistory();
    const uninstall = installNavDepthTracking(h);
    h.replaceState(nextState(), "", "/home");
    h.replaceState(nextState(), "", "/messages/hidden?next=x");
    expect(currentNavDepth(h)).toBe(0);
    uninstall();
  });

  it("leaves null states untouched (Next ignores those on popstate; an object without __NA would reload)", () => {
    const h = fakeHistory();
    const uninstall = installNavDepthTracking(h);
    h.pushState(null, "", "/a");
    expect(h.state).toBeNull();
    expect(currentNavDepth(h)).toBe(0);
    uninstall();
  });

  it("keeps the caller's keys (overlay markers) and adds only its own", () => {
    const h = fakeHistory();
    const uninstall = installNavDepthTracking(h);
    h.replaceState(nextState(), "", "/home");
    h.pushState({ ...nextState(), ykViewer: "k1" }, "", "/home");
    expect(h.state).toMatchObject({ __NA: true, ykViewer: "k1", [NAV_DEPTH_KEY]: 1 });
    uninstall();
  });

  it("installs once per history object and uninstalls cleanly", () => {
    const h = fakeHistory();
    const originalPush = h.pushState;
    const uninstall = installNavDepthTracking(h);
    const wrapped = h.pushState;
    installNavDepthTracking(h);
    expect(h.pushState).toBe(wrapped);
    uninstall();
    expect(h.pushState).toBe(originalPush);
  });

  it("ignores a malformed stored depth", () => {
    expect(currentNavDepth({ state: { [NAV_DEPTH_KEY]: -3 } } as History)).toBe(0);
    expect(currentNavDepth({ state: { [NAV_DEPTH_KEY]: "2" } } as unknown as History)).toBe(0);
    expect(currentNavDepth({ state: { [NAV_DEPTH_KEY]: 1.5 } } as History)).toBe(0);
    expect(currentNavDepth(undefined)).toBe(0);
  });

  it("records the page each entry was pushed from, keeps it across replaces and restores it on back", () => {
    const h = fakeHistory();
    const uninstall = installNavDepthTracking(h, () => h.url);
    h.replaceState(nextState(), "", "/circles/main");
    expect(previousNavPath(h)).toBeNull();

    // Main Circle -> "New sub-circle" form.
    h.pushState(nextState(), "", "/circles/new?parent=main");
    expect(previousNavPath(h)).toBe("/circles/main");
    // ?error= return (replace) and a reload (state kept) still know where the form came from.
    h.replaceState(nextState(), "", "/circles/new?parent=main&error=invalid");
    expect(previousNavPath(h)).toBe("/circles/main");
    expect(currentNavDepth(h)).toBe(1);

    h.pushState(nextState(), "", "/circles/other");
    expect(previousNavPath(h)).toBe("/circles/new?parent=main&error=invalid");
    h.back();
    expect(previousNavPath(h)).toBe("/circles/main");
    h.back();
    expect(previousNavPath(h)).toBeNull();
    uninstall();
  });

  it("never carries a copied entry's origin into a new one", () => {
    const h = fakeHistory();
    const uninstall = installNavDepthTracking(h, () => null);
    h.replaceState({ ...nextState(), [NAV_PREV_KEY]: "/stale" }, "", "/home");
    expect(previousNavPath(h)).toBeNull();
    h.pushState({ ...nextState(), [NAV_PREV_KEY]: "/stale" }, "", "/home");
    expect(previousNavPath(h)).toBeNull();
    uninstall();
  });

  it("a throwing location read still pushes, with no origin", () => {
    const h = fakeHistory();
    const uninstall = installNavDepthTracking(h, () => {
      throw new Error("no location");
    });
    h.pushState(nextState(), "", "/a");
    expect(currentNavDepth(h)).toBe(1);
    expect(previousNavPath(h)).toBeNull();
    uninstall();
  });

  it("ignores a malformed stored origin", () => {
    expect(previousNavPath({ state: { [NAV_PREV_KEY]: "https://evil.example/x" } } as History)).toBeNull();
    expect(previousNavPath({ state: { [NAV_PREV_KEY]: 5 } } as History)).toBeNull();
    expect(previousNavPath(undefined)).toBeNull();
  });
});
