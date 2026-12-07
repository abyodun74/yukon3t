/**
 * The floating + (ScrollFab, src/components/scroll-fab.tsx) doubles as "back to top" once the page has been scrolled
 * well down (owner request 2026-12-07). Pure rules; the browser half is src/lib/use-scroll-top-mode.ts.
 *
 *  - "create": the button does what it always did (its single action, or open the quick-actions stack).
 *  - "top": past the threshold the icon becomes an up arrow, the label "Back to top", and a tap scrolls the page (or
 *    the inner scroll container the page names) back to the top. Its stack, if any, closes.
 *
 * The threshold is one screen height (at least SCROLL_TOP_MIN_PX), so the short stretch right after the button first
 * appears still offers create, and coming back above 80% of the threshold flips it back (no flicker at the edge).
 */

export type FabMode = "create" | "top";

export const SCROLL_TOP_MIN_PX = 480;
/** How many screen heights down "top" mode starts. */
export const SCROLL_TOP_VIEWPORTS = 1;
/** Fraction of the threshold below which "top" mode ends again. */
export const SCROLL_TOP_EXIT_RATIO = 0.8;
/** A scroll-to-top in flight keeps "top" mode until it lands (or this long, if it never quite reaches 0). */
export const SCROLL_TOP_RETURN_MAX_MS = 1500;

export function scrollTopThreshold(viewportHeight: number): number {
  const vh = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 0;
  return Math.max(SCROLL_TOP_MIN_PX, Math.round(vh * SCROLL_TOP_VIEWPORTS));
}

export function nextFabMode(prev: FabMode, scrollTop: number, viewportHeight: number): FabMode {
  const y = Number.isFinite(scrollTop) ? Math.max(0, scrollTop) : 0;
  const threshold = scrollTopThreshold(viewportHeight);
  if (prev === "top") return y >= threshold * SCROLL_TOP_EXIT_RATIO ? "top" : "create";
  return y >= threshold ? "top" : "create";
}

export type FabTap = "scroll-top" | "toggle-stack" | "primary";

export function fabTap(input: { mode: FabMode; actionCount: number }): FabTap {
  if (input.mode === "top") return "scroll-top";
  return input.actionCount > 1 ? "toggle-stack" : "primary";
}

/** Smooth unless the person asked for reduced motion; then an instant jump. */
export function scrollTopBehavior(prefersReducedMotion: boolean): ScrollBehavior {
  return prefersReducedMotion ? "auto" : "smooth";
}

/** Whether a scroll-to-top in flight is finished (landed at the top, or ran out of time). */
export function scrollTopReturnDone(input: { scrollTop: number; startedAt: number; now: number }): boolean {
  return input.scrollTop <= 1 || input.now - input.startedAt >= SCROLL_TOP_RETURN_MAX_MS;
}
