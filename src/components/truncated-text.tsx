"use client";

import { useId, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { linkifyText } from "@/lib/linkify";
import { clampPostText, FEED_TEXT_PREVIEW_CHARS, FEED_TEXT_PREVIEW_LINES } from "@/lib/post-text-preview";
import { useShellText } from "@/components/ui-text";

/**
 * After "Show less" the text is short again and the reader, who was at its far end, would be left looking at whatever
 * was below it: bring the top of the block back into view, only when it has scrolled off the top. Not a history entry,
 * not a navigation: plain scrolling.
 */
export function scrollBackIfAbove(element: HTMLElement | null) {
  if (!element || typeof window === "undefined") return;
  window.requestAnimationFrame(() => {
    if (element.getBoundingClientRect().top < 0) element.scrollIntoView({ block: "start" });
  });
}

/**
 * Clamps long text to a preview ({@link clampPostText}: about `maxLength` characters and 12 lines, cut on a word
 * boundary, never inside a link, hashtag, mention or emoji) with a "Show more" toggle that expands in place ("Show
 * less" folds it again). The full text is in the props, but only the preview is rendered until the reader expands, so
 * a very long post costs the same as a short one in a list. The toggle is a button (`aria-expanded`, `aria-controls`),
 * not a link, so it never touches history.
 *
 * Always wraps on an unbroken run of characters (a long URL, hashtag, or pasted string with no spaces) rather than
 * letting it push the card wider than its container: that single long token would otherwise overflow horizontally,
 * which is unusable on a narrow viewport like a folded Galaxy Z Fold's cover screen (~344-374 CSS px wide).
 * Pass `maxLength={Infinity}` to show everything (a post's own page).
 */
export function TruncatedText({
  text,
  maxLength = FEED_TEXT_PREVIEW_CHARS,
  maxLines = FEED_TEXT_PREVIEW_LINES,
  className,
}: {
  text: string;
  maxLength?: number;
  maxLines?: number;
  className?: string;
}) {
  const { t } = useShellText();
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const ref = useRef<HTMLParagraphElement>(null);
  const preview = useMemo(
    () => (Number.isFinite(maxLength) ? clampPostText(text, maxLength, maxLines) : null),
    [text, maxLength, maxLines],
  );
  const wrap = "scroll-mt-24 break-words [overflow-wrap:anywhere]";

  if (!preview || !preview.truncated) {
    return <p dir="auto" className={cn(wrap, className)}>{linkifyText(text)}</p>;
  }

  return (
    <p ref={ref} id={id} dir="auto" className={cn(wrap, className)}>
      {expanded ? (
        <>{linkifyText(text)} </>
      ) : (
        <>
          {preview.plain ? preview.text : linkifyText(preview.text)}
          {"… "}
        </>
      )}
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => {
          if (expanded) scrollBackIfAbove(ref.current);
          setExpanded(!expanded);
        }}
        className="font-medium text-accent hover:underline"
      >
        {expanded ? t.text.showLess : t.text.showMore}
      </button>
    </p>
  );
}
