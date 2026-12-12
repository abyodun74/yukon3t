/**
 * Going back, step by step, until a footer-nav tab (owner rule 2026-12-07). Pure and client-safe; the browser half is
 * src/lib/nav-depth.ts (counts this tab's in-app history entries) and the callers are BackButton
 * (src/components/back-button.tsx) and the Android hardware/gesture back listener (src/components/capacitor-bridge.tsx).
 *
 * The rule, for every back control:
 *  1. There is an in-app page behind this one: go back to it (history), whatever kind of page it is.
 *  2. There isn't (a deep link, a push tap or an opened link that landed with nothing behind it, a reload after a
 *     replace): go to this page's parent with a REPLACE, so the next Back steps up again instead of looping between
 *     the two. The parent chain always ends at a footer tab root.
 *  3. On a footer tab root with nothing behind it, the in-app control isn't shown by any page, and the Android back
 *     does what it did before this rule existed (nothing: Capacitor's App plugin consumes Back once it can't go back).
 */

/** The phone's footer tabs, in bar order (mirrors bottomTabs in src/components/nav.tsx; back-navigation.test.ts holds the two together). */
export function footerTabRoots(userId: string): string[] {
  return ["/home", "/circles", "/collab", "/muse", "/messages", `/u/${userId}`];
}

/** Bare pathname: no query, no fragment, no trailing slash (except "/" itself). */
export function normalizePath(path: string): string {
  const bare = path.split(/[?#]/, 1)[0] || "/";
  return bare.length > 1 ? bare.replace(/\/+$/, "") || "/" : bare;
}

export function isFooterTabRoot(path: string, userId: string): boolean {
  return footerTabRoots(userId).includes(normalizePath(path));
}

/**
 * Flows whose own navigation decides where to go (sign-in, sign-up, verification, onboarding, password reset, the
 * guest preview, the signed-out landing page and the legal pages a signed-out visitor reads). The Android back keeps
 * its previous behaviour there.
 */
const FLOW_PREFIXES = ["/sign-in", "/sign-up", "/verify-email", "/onboarding", "/reset-password", "/forgot-password", "/try", "/api", "/_next"];

export function isFlowPath(path: string): boolean {
  const p = normalizePath(path);
  if (p === "/") return true;
  return FLOW_PREFIXES.some((prefix) => p === prefix || p.startsWith(`${prefix}/`));
}

/**
 * Where "up" is from a page when there is no in-app history behind it. Always a different path, and repeated
 * application always reaches a footer tab root (the test walks every shape to make sure).
 */
export function parentPathFor(path: string, userId: string): string {
  const p = normalizePath(path);
  const segments = p.split("/").filter(Boolean);
  const [first, second] = segments;
  const own = `/u/${userId}`;

  switch (first) {
    case "messages":
      return "/messages";
    case "circles":
      return "/circles";
    case "muse":
      return "/muse";
    case "collab":
      // /collab/<id>/edit -> /collab/<id> -> /collab; /collab/new -> /collab.
      if (segments.length >= 3 && second && second !== "new") return `/collab/${second}`;
      return "/collab";
    case "u":
      // Own profile's sub-pages (subscribers / subscribing) -> own profile tab. Someone else's profile has no tab of its
      // own; its sub-pages go to that profile first, the profile itself to Home.
      if (segments.length >= 3 && second) return `/u/${second}`;
      return second === userId ? own : "/home";
    case "settings":
      return segments.length >= 2 ? "/settings" : "/home";
    case "gift-marketplace":
      // The marketplace is opened from Settings -> Gifts, so its parent is Settings (whose parent is Home).
      return segments.length >= 2 ? "/gift-marketplace" : "/settings";
    default:
      // Discover, Connections, Games, Search, Notifications, a post, a live room, FAQ, legal, admin...: Home.
      return "/home";
  }
}

export type HardwareBackDecision = { kind: "history" } | { kind: "replace"; path: string } | { kind: "none" };

/**
 * Android hardware/gesture Back, decided in the page (capacitor-bridge.tsx). `canGoBack` is the native
 * WebView's own answer (Capacitor's App `backButton` event), which also covers entries from an earlier document load.
 * Signed-out visitors and the flow pages keep the previous behaviour exactly (history if any, else nothing).
 */
export function decideHardwareBack(input: {
  canGoBack: boolean;
  path: string;
  userId: string | null;
  /** An `aria-modal` overlay is open. With nothing behind it, Back leaves it alone rather than navigating underneath. */
  overlayOpen: boolean;
}): HardwareBackDecision {
  if (input.canGoBack) return { kind: "history" };
  if (!input.userId) return { kind: "none" };
  if (input.overlayOpen) return { kind: "none" };
  if (isFlowPath(input.path)) return { kind: "none" };
  if (isFooterTabRoot(input.path, input.userId)) return { kind: "none" };
  return { kind: "replace", path: parentPathFor(input.path, input.userId) };
}

export type BackControlDecision = { kind: "history" } | { kind: "replace"; path: string };

/**
 * The in-app Back control (BackButton). `inAppDepth` comes from nav-depth.ts: how many in-app history entries are
 * behind the current one in this tab. Only those count: a plain browser history entry from another site (a link from
 * a search engine) must not be where an in-app Back control sends someone.
 */
export function decideBackControl(input: { inAppDepth: number; fallbackHref: string }): BackControlDecision {
  if (input.inAppDepth > 0) return { kind: "history" };
  return { kind: "replace", path: input.fallbackHref };
}

function comparablePath(path: string): string {
  const p = normalizePath(path);
  try {
    return decodeURI(p);
  } catch {
    return p;
  }
}

/**
 * A form that is done (a sub-circle created from its main Circle) and wants to show `target`. When `target` is the
 * page the form was opened from (the entry right behind it, `previousPath` from nav-depth.ts), going BACK to it is the
 * only way to leave the history as [..., target]: a Server Action redirect can only push or replace, and a replace
 * would leave [..., target, target], so the next Back lands on the same page again. Anything else (a deep link or
 * reload with nothing in-app behind it, opened from some other page) REPLACEs the form with `target`, so Back never
 * returns to the finished form. Query and fragment are ignored when comparing (`#sub-circles`, `?tab=`), unless
 * `exactQuery` is set: then the query must match too (a Circle's channels are `?channel=` views of one path, so a
 * different channel's entry is a different page; deleting a channel only steps back onto the Circle's bare URL).
 */
export function decideFinishNavigation(input: {
  inAppDepth: number;
  previousPath: string | null;
  target: string;
  exactQuery?: boolean;
}): BackControlDecision {
  if (input.inAppDepth > 0 && input.previousPath && sameFinishPage(input.previousPath, input.target, input.exactQuery === true)) {
    return { kind: "history" };
  }
  return { kind: "replace", path: input.target };
}

/** The query string of an in-app path, without `?` and fragment ("" when there is none). */
function queryOf(path: string): string {
  const q = path.indexOf("?");
  if (q === -1) return "";
  return path.slice(q + 1).split("#", 1)[0];
}

/** Whether two in-app paths show the same page for decideFinishNavigation (query compared only with `exactQuery`). */
export function sameFinishPage(a: string, b: string, exactQuery: boolean): boolean {
  if (comparablePath(a) !== comparablePath(b)) return false;
  return !exactQuery || queryOf(a) === queryOf(b);
}
