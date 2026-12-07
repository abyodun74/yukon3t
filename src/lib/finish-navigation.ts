/**
 * Browser half of decideFinishNavigation (src/lib/back-navigation.ts): a finished form shows `target` either by going
 * back to it (it is the page the form was opened from) or by replacing the form with it. Used by the new-Circle wizard
 * when a sub-circle is created from its main Circle (createCircle answers `{ finishedAt }` instead of redirecting,
 * because a Server Action redirect can't pop history), and by the other finishing call sites listed in CLAUDE.md
 * ("Back, step by step").
 *
 * `replaceFirst` (Hide chat, delete channel): the finished page is REPLACED with `target` first, in the same tick as
 * the caller's own code, and only once that replace has landed does it step back over the now-duplicate copy. So the
 * finished page's URL is never left anywhere in history (not even as a forward entry), and the first thing shown is
 * always a freshly navigated `target`, never a copy restored from the back/forward cache. Why the hidden chat needs
 * that: see chat-options-menu.tsx.
 */
import { decideFinishNavigation, sameFinishPage } from "@/lib/back-navigation";
import { currentNavDepth, previousNavPath } from "@/lib/nav-depth";

/** How long to wait for the back step to land before replacing instead (history.back() silently did nothing). */
export const FINISH_BACK_FALLBACK_MS = 800;
/** replaceFirst: how long to wait for the replace to land before giving up on the step back (left as [..., target, target]). */
export const FINISH_REPLACE_LAND_MS = 5000;
/** replaceFirst: how often to look whether the replace landed. */
export const FINISH_REPLACE_POLL_MS = 50;

type FinishRouter = { back(): void; replace(href: string): void; refresh(): void };
type FinishWindow = Pick<Window, "addEventListener" | "removeEventListener" | "setTimeout" | "clearTimeout"> & {
  history: Pick<History, "state">;
  location: Pick<Location, "href">;
};

export type FinishOptions = {
  /** Compare the query too when deciding whether the entry behind is `target` (decideFinishNavigation). */
  exactQuery?: boolean;
  /** Replace with `target` first, then step back over the duplicate once the replace landed (see the file header). */
  replaceFirst?: boolean;
};

/** pathname + search of an absolute href (the shape nav-depth.ts stores as `__ykPrev`). */
function pathOfHref(href: string): string {
  try {
    const url = new URL(href);
    return `${url.pathname}${url.search}`;
  } catch {
    return href;
  }
}

/** Steps back to `target`, refreshing it once the step landed; `onNoStep` runs if no popstate comes in time. */
function stepBack(router: FinishRouter, win: FinishWindow, onNoStep: () => void): void {
  let settled = false;
  const onPop = () => {
    if (settled) return;
    settled = true;
    win.clearTimeout(timer);
    win.removeEventListener("popstate", onPop);
    // A back/forward step restores the page from the router's cache; the form just changed it (a new sub-circle), so
    // fetch it fresh once the restore has been queued.
    win.setTimeout(() => router.refresh(), 0);
  };
  const timer = win.setTimeout(() => {
    if (settled) return;
    settled = true;
    win.removeEventListener("popstate", onPop);
    onNoStep();
  }, FINISH_BACK_FALLBACK_MS);
  win.addEventListener("popstate", onPop);
  router.back();
}

export function finishFormAt(router: FinishRouter, target: string, win: FinishWindow = window, options: FinishOptions = {}): void {
  const exactQuery = options.exactQuery === true;
  const startDepth = currentNavDepth(win.history);
  const startPrev = previousNavPath(win.history);
  const startHref = win.location.href;
  const decision = decideFinishNavigation({ inAppDepth: startDepth, previousPath: startPrev, target, exactQuery });

  if (options.replaceFirst) {
    router.replace(target);
    // Nothing to step back over, or the page already is `target` (so "landed" can't be told from "not yet"): the
    // replace alone, plus the refresh the old call sites did.
    if (decision.kind === "replace" || sameFinishPage(pathOfHref(startHref), target, exactQuery)) {
      router.refresh();
      return;
    }
    // Landed = this same entry (same depth, same origin, so not a page pushed meanwhile nor a Back the person took)
    // now shows `target`. Only then step back onto the entry behind it, which is `target` too.
    const landed = () =>
      currentNavDepth(win.history) === startDepth &&
      previousNavPath(win.history) === startPrev &&
      sameFinishPage(pathOfHref(win.location.href), target, exactQuery);
    let waited = 0;
    const poll = () => {
      if (landed()) {
        // No popstate: the person is on `target` already (the duplicate stays, as before this rule).
        stepBack(router, win, () => {});
        return;
      }
      waited += FINISH_REPLACE_POLL_MS;
      if (waited >= FINISH_REPLACE_LAND_MS) return;
      win.setTimeout(poll, FINISH_REPLACE_POLL_MS);
    };
    win.setTimeout(poll, 0);
    return;
  }

  if (decision.kind === "replace") {
    router.replace(decision.path);
    return;
  }
  stepBack(router, win, () => {
    if (win.location.href === startHref) router.replace(target);
  });
}
