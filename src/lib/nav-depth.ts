/**
 * Counts this tab's in-app history entries, so a Back control knows whether "back" stays inside YuKon3t
 * (src/lib/back-navigation.ts has the rule). Every history entry the app creates carries `__ykDepth` in its state:
 * a push gets the current entry's depth + 1, a replace keeps the depth of the entry it replaces. The first entry of a
 * document load has none (depth 0); a reload keeps the entry's state, so it keeps its depth.
 *
 * Done by wrapping `history.pushState` / `history.replaceState` once, at module load (before Next's app router
 * installs its own wrapper in an effect, so Next's wrapper calls this one; installed later it would wrap Next's, and
 * both orders give the same result). Next writes a fresh state object on every navigation (only Next's own keys), so
 * reading `history.state` alone could not tell a push from a replace; `history.length` can't either (a push after
 * going back truncates the forward entries). The wrapper is the one place that sees which call it was.
 * Back/forward (popstate) restores the entry's own state, depth included, so nothing is needed for those.
 */

export const NAV_DEPTH_KEY = "__ykDepth";
/**
 * The in-app page a pushed entry was pushed FROM (pathname + search of the entry behind it), so a form that finishes
 * by returning to the page it was opened from can step back instead of stacking a second copy of that page
 * (decideFinishNavigation in back-navigation.ts). Set on push, carried over on replace, absent on a first entry.
 */
export const NAV_PREV_KEY = "__ykPrev";

type HistoryLike = Pick<History, "pushState" | "replaceState" | "state">;

function depthOf(state: unknown): number {
  if (state && typeof state === "object") {
    const value = (state as Record<string, unknown>)[NAV_DEPTH_KEY];
    if (typeof value === "number" && Number.isInteger(value) && value >= 0) return value;
  }
  return 0;
}

function prevOf(state: unknown): string | null {
  if (state && typeof state === "object") {
    const value = (state as Record<string, unknown>)[NAV_PREV_KEY];
    if (typeof value === "string" && value.startsWith("/")) return value;
  }
  return null;
}

function withDepth(data: unknown, depth: number, prev: string | null): unknown {
  // A null / non-object state is passed through untouched: turning it into an object would change what Next's
  // popstate handler does with the entry (a non-null state without its `__NA` key makes it reload the page, a null
  // one is ignored). Such an entry simply counts as depth 0. Every entry Next itself writes is an object.
  if (!data || typeof data !== "object") return data;
  // Mutated in place: Next keeps no comparison on the state object it wrote, and this avoids a copy per navigation.
  (data as Record<string, unknown>)[NAV_DEPTH_KEY] = depth;
  // Always ours to set: a caller that copied `history.state` into a new entry must not carry the old entry's origin.
  if (prev) (data as Record<string, unknown>)[NAV_PREV_KEY] = prev;
  else delete (data as Record<string, unknown>)[NAV_PREV_KEY];
  return data;
}

const INSTALLED = Symbol.for("yukon3t.navDepthInstalled");

function browserPath(): string | null {
  if (typeof window === "undefined") return null;
  return `${window.location.pathname}${window.location.search}`;
}

/**
 * Wraps `history` once (idempotent per history object). Returns an uninstall for tests. `currentPath` is the URL of
 * the entry being left on a push (read before the push changes it).
 */
export function installNavDepthTracking(history: HistoryLike, currentPath: () => string | null = browserPath): () => void {
  const marked = history as HistoryLike & { [INSTALLED]?: boolean };
  if (marked[INSTALLED]) return () => {};
  marked[INSTALLED] = true;

  const originalPush = history.pushState;
  const originalReplace = history.replaceState;

  history.pushState = function pushState(this: unknown, data: unknown, unused: string, url?: string | URL | null) {
    let from: string | null = null;
    try {
      from = currentPath();
    } catch {
      from = null;
    }
    return originalPush.call(history, withDepth(data, depthOf(history.state) + 1, from), unused, url);
  };
  history.replaceState = function replaceState(this: unknown, data: unknown, unused: string, url?: string | URL | null) {
    return originalReplace.call(history, withDepth(data, depthOf(history.state), prevOf(history.state)), unused, url);
  };

  return () => {
    history.pushState = originalPush;
    history.replaceState = originalReplace;
    marked[INSTALLED] = false;
  };
}

/** How many in-app entries are behind the current one (0 = nothing in-app to go back to). */
export function currentNavDepth(history: Pick<History, "state"> | undefined = typeof window === "undefined" ? undefined : window.history): number {
  return history ? depthOf(history.state) : 0;
}

/** The in-app page this entry was pushed from, or null (first entry, a null state, or tracking not installed). */
export function previousNavPath(history: Pick<History, "state"> | undefined = typeof window === "undefined" ? undefined : window.history): string | null {
  return history ? prevOf(history.state) : null;
}

if (typeof window !== "undefined") {
  try {
    installNavDepthTracking(window.history);
  } catch {
    // A locked-down history object: every Back control then falls back to the page's parent, never breaks.
  }
}
