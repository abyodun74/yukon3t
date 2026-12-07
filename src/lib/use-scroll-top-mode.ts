"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { nextFabMode, scrollTopBehavior, scrollTopReturnDone, type FabMode } from "@/lib/scroll-top-fab";

/**
 * Browser half of src/lib/scroll-top-fab.ts. Watches the page's scroll position (the window, or the element with id
 * `scrollContainerId` when a page scrolls inside its own container) and answers the floating button's mode, plus a
 * `scrollToTop` that scrolls that same scroller (smooth, or instant under prefers-reduced-motion). Passive listener,
 * one state update per animation frame at most, and only when the mode actually changes.
 */
export function useScrollTopMode(scrollContainerId?: string): { mode: FabMode; scrollToTop: () => void } {
  const [mode, setMode] = useState<FabMode>("create");
  const returningRef = useRef<{ startedAt: number } | null>(null);

  const scroller = useCallback((): HTMLElement | null => {
    if (!scrollContainerId || typeof document === "undefined") return null;
    return document.getElementById(scrollContainerId);
  }, [scrollContainerId]);

  useEffect(() => {
    const element = scroller();
    const target: HTMLElement | Window = element ?? window;
    let frame = 0;

    function read() {
      frame = 0;
      const scrollTop = element ? element.scrollTop : window.scrollY || document.documentElement.scrollTop;
      const viewportHeight = element ? element.clientHeight : window.innerHeight;
      const returning = returningRef.current;
      if (returning) {
        if (!scrollTopReturnDone({ scrollTop, startedAt: returning.startedAt, now: Date.now() })) return;
        returningRef.current = null;
      }
      setMode((prev) => nextFabMode(prev, scrollTop, viewportHeight));
    }
    function schedule() {
      if (!frame) frame = window.requestAnimationFrame(read);
    }

    // First reading on the next frame (a page restored mid-scroll starts in the right mode).
    schedule();
    target.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      target.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [scroller]);

  const scrollToTop = useCallback(() => {
    let reduced = false;
    try {
      reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch {
      // No matchMedia: smooth, the default.
    }
    returningRef.current = { startedAt: Date.now() };
    const behavior = scrollTopBehavior(reduced);
    const element = scroller();
    if (element) element.scrollTo({ top: 0, behavior });
    else window.scrollTo({ top: 0, behavior });
  }, [scroller]);

  return { mode, scrollToTop };
}
