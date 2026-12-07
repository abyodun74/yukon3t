"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUp, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { useShellText } from "@/components/ui-text";
import { fabTap } from "@/lib/scroll-top-fab";
import { useScrollTopMode } from "@/lib/use-scroll-top-mode";

type ScrollFabAction = {
  key: string;
  label: string;
  icon: ReactNode;
  iconClassName: string;
  badge?: ReactNode;
  onSelect: () => void;
};

/**
 * Shared shell behind Home/Circles/Messages/Connections/Profile's floating
 * action buttons: hidden while `hideWhileVisibleId` is on screen (no point
 * duplicating an affordance that's already visible), reappearing once it
 * scrolls out of view. Omit `hideWhileVisibleId` for a page with no
 * on-page equivalent to hide against (e.g. Connections' "Find people",
 * which has nothing else on that page offering the same shortcut) — the
 * FAB just stays shown always, which also matters for a short/empty page
 * that never scrolls far enough for the hide-target to leave the
 * viewport in the first place (a new user's empty Connections page being
 * exactly when they'd want "Find people" most). A single action taps
 * directly; more than one expands into a labeled stack first (outside-click
 * or re-tap collapses it). Each page owns what its actions actually do —
 * this only owns the show/hide and expand/collapse mechanics, so it stays
 * decoupled from whatever component `hideWhileVisibleId` belongs to.
 *
 * Back to top (owner request 2026-12-07; rules in lib/scroll-top-fab.ts): once the page is scrolled about a screen
 * down, the same button shows an up arrow, is labelled "Back to top" and scrolls the page (or `scrollContainerId`, for
 * a page that scrolls inside its own container) back to the top, smoothly unless reduced motion is on. Nearer the top
 * it does what it always did. Same 56px button and position in both modes (only the icon cross-fades), so nothing
 * moves and the footer-nav / safe-area spacing is unchanged.
 */
export function ScrollFab({
  hideWhileVisibleId,
  scrollContainerId,
  actions,
}: {
  hideWhileVisibleId?: string;
  /** The id of the element this page scrolls in, when it isn't the window. */
  scrollContainerId?: string;
  actions: ScrollFabAction[];
}) {
  const { t } = useShellText();
  const { mode, scrollToTop } = useScrollTopMode(scrollContainerId);
  // Scrolled into "top" mode with the stack open: close it (adjusting state during render, so no frame shows the
  // stack over an up arrow).
  const [lastMode, setLastMode] = useState(mode);
  // Starts "not visible" (so the FAB shows immediately) when there's no
  // target to watch — and, since the effect below then bails out before
  // ever calling setTargetVisible again, stays that way permanently.
  const [targetVisible, setTargetVisible] = useState(Boolean(hideWhileVisibleId));
  const [expanded, setExpanded] = useState(false);
  if (mode !== lastMode) {
    setLastMode(mode);
    if (mode === "top") setExpanded(false);
  }
  const containerRef = useRef<HTMLDivElement>(null);
  const boundTargetRef = useRef<Element | null>(null);

  useEffect(() => {
    if (!hideWhileVisibleId) return undefined;
    const targetId = hideWhileVisibleId;

    let intersectionObserver: IntersectionObserver | null = null;

    // A page can gain or lose `hideWhileVisibleId` without this component
    // itself re-rendering — leaving a Circle swaps its composer out for a
    // "join to post" message, switching to a voice channel removes it
    // entirely. Re-checking on every DOM mutation (not just on mount) is
    // what makes this component correctly disappear again in that case,
    // instead of getting stuck showing a FAB whose action silently no-ops
    // because its target no longer exists.
    function sync() {
      const target = document.getElementById(targetId);
      if (target && target !== boundTargetRef.current) {
        intersectionObserver?.disconnect();
        intersectionObserver = new IntersectionObserver(([entry]) => setTargetVisible(entry.isIntersecting), {
          rootMargin: "-64px 0px 0px 0px",
        });
        intersectionObserver.observe(target);
        boundTargetRef.current = target;
      } else if (!target && boundTargetRef.current) {
        intersectionObserver?.disconnect();
        intersectionObserver = null;
        boundTargetRef.current = null;
        setTargetVisible(true);
      }
    }

    sync();
    const mutationObserver = new MutationObserver(sync);
    mutationObserver.observe(document.body, { childList: true, subtree: true });

    return () => {
      intersectionObserver?.disconnect();
      mutationObserver.disconnect();
      boundTargetRef.current = null;
    };
  }, [hideWhileVisibleId]);

  useEffect(() => {
    if (!expanded) return undefined;
    function onClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setExpanded(false);
      }
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [expanded]);

  if (actions.length === 0) return null;

  const shown = !targetVisible;
  const multi = actions.length > 1;
  const primary = actions[0];
  const toTop = mode === "top";

  function handleMainClick() {
    const tap = fabTap({ mode, actionCount: actions.length });
    if (tap === "scroll-top") {
      setExpanded(false);
      scrollToTop();
      // A button that hides once its page's own create control is back on screen would keep keyboard / screen-reader
      // focus on an invisible element: hand focus to the page itself instead (without scrolling it again).
      if (hideWhileVisibleId) {
        const main = document.querySelector("main");
        if (main) {
          if (!main.hasAttribute("tabindex")) main.setAttribute("tabindex", "-1");
          main.focus({ preventScroll: true });
        }
      }
    } else if (tap === "toggle-stack") {
      setExpanded((v) => !v);
    } else {
      primary.onSelect();
    }
  }

  const createIcon = multi ? <Plus size={24} /> : primary.icon;
  const createLabel = multi ? (expanded ? t.quickActions.close : t.quickActions.open) : primary.label;

  function handleActionClick(action: ScrollFabAction) {
    action.onSelect();
    setExpanded(false);
  }

  return (
    <div
      ref={containerRef}
      className={cn(
        "fixed bottom-24 end-4 z-[var(--z-floating)] flex flex-col items-end gap-2 transition-all duration-200 motion-reduce:transition-none md:bottom-6 md:end-6",
        shown ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-2 opacity-0",
      )}
    >
      {multi && expanded && !toTop && (
        <div className="flex flex-col items-end gap-2">
          {actions.map((action) => (
            <button
              key={action.key}
              type="button"
              onClick={() => handleActionClick(action)}
              tabIndex={shown ? 0 : -1}
              className="animate-rise-in flex items-center gap-2 rounded-full bg-surface py-2 ps-4 pe-2 text-sm font-medium text-foreground shadow-[var(--shadow-md)]"
            >
              {action.label}
              <span
                className={cn(
                  "relative flex h-9 w-9 items-center justify-center rounded-full",
                  action.iconClassName,
                )}
              >
                {action.icon}
                {action.badge}
              </span>
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        onClick={handleMainClick}
        aria-expanded={multi && !toTop ? expanded : undefined}
        aria-label={toTop ? t.quickActions.backToTop : createLabel}
        tabIndex={shown ? 0 : -1}
        className={cn(
          "flex h-14 w-14 items-center justify-center rounded-full text-accent-ink shadow-[var(--shadow-md)] transition-transform duration-200 motion-reduce:transition-none",
          multi && expanded && !toTop ? "rotate-45 bg-foreground-soft" : "bg-accent",
        )}
      >
        {/* Both icons stay mounted in one fixed 24px box and cross-fade, so the swap never changes the button's size. */}
        <span className="relative flex h-6 w-6 items-center justify-center" aria-hidden>
          <span
            className={cn(
              "absolute inset-0 flex items-center justify-center transition-[opacity,scale] duration-200 motion-reduce:transition-none",
              toTop ? "scale-75 opacity-0" : "opacity-100",
            )}
          >
            {createIcon}
          </span>
          <span
            className={cn(
              "absolute inset-0 flex items-center justify-center transition-[opacity,scale] duration-200 motion-reduce:transition-none",
              toTop ? "opacity-100" : "scale-75 opacity-0",
            )}
          >
            <ArrowUp size={24} />
          </span>
        </span>
      </button>
    </div>
  );
}
