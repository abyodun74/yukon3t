/**
 * Browser half of decideFinishNavigation (src/lib/back-navigation.ts): a finished form shows `target` either by going
 * back to it (it is the page the form was opened from) or by replacing the form with it. Used by the new-Circle wizard
 * when a sub-circle is created from its main Circle (createCircle answers `{ finishedAt }` instead of redirecting,
 * because a Server Action redirect can't pop history).
 */
import { decideFinishNavigation } from "@/lib/back-navigation";
import { currentNavDepth, previousNavPath } from "@/lib/nav-depth";

/** How long to wait for the back step to land before replacing instead (history.back() silently did nothing). */
export const FINISH_BACK_FALLBACK_MS = 800;

type FinishRouter = { back(): void; replace(href: string): void; refresh(): void };
type FinishWindow = Pick<Window, "addEventListener" | "removeEventListener" | "setTimeout" | "clearTimeout"> & {
  history: Pick<History, "state">;
  location: Pick<Location, "href">;
};

export function finishFormAt(router: FinishRouter, target: string, win: FinishWindow = window): void {
  const decision = decideFinishNavigation({
    inAppDepth: currentNavDepth(win.history),
    previousPath: previousNavPath(win.history),
    target,
  });
  if (decision.kind === "replace") {
    router.replace(decision.path);
    return;
  }

  const startHref = win.location.href;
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
    if (win.location.href === startHref) router.replace(target);
  }, FINISH_BACK_FALLBACK_MS);
  win.addEventListener("popstate", onPop);
  router.back();
}
