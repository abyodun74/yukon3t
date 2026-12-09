"use client";

import { useEffect, useId, useMemo, useRef, useState, type MouseEventHandler } from "react";
import { linkifyText } from "@/lib/linkify";
import { cn } from "@/lib/utils";
import { postBackgroundStyle, styledPostTextSize, type PostBackgroundStyle } from "@/lib/post-backgrounds";
import { clampPostText, STYLED_FEED_PREVIEW_CHARS, STYLED_FEED_PREVIEW_LINES } from "@/lib/post-text-preview";
import { scrollBackIfAbove } from "@/components/truncated-text";
import { useShellText } from "@/components/ui-text";

/** The styled box's shape: square on a phone, a little wider than tall from `sm`, never taller than 28rem in a list. */
export const STYLED_POST_BOX = "aspect-square sm:aspect-[5/4]";

/**
 * A colored-background text post (src/lib/post-backgrounds.ts): large centred text on the preset's background, in the
 * preset's own text color, so it reads the same in light and dark theme. In a list (`clamp`) the box has a fixed shape
 * (no layout shift as fonts or the text load) and draws only a preview of a long text ({@link clampPostText}, cut on a
 * word boundary), clamped to the preset's line count; "Show more" then opens the whole text in place (the box grows,
 * left-aligned for a long text) and "Show less" folds it again. It is a button (`aria-expanded`), never a link or a
 * history entry, so Back and the feed's scroll position are untouched. With `clamp` off (the post's own page) the whole
 * text is drawn at once. Links keep the preset's text color, underlined, which is what keeps them readable on every
 * preset. Renders nothing for a key the catalogue doesn't have.
 */
export function StyledPostText({
  text,
  backgroundKey,
  clamp,
  onClick,
}: {
  text: string;
  backgroundKey: string | null | undefined;
  clamp: boolean;
  onClick?: MouseEventHandler<HTMLDivElement>;
}) {
  const style = postBackgroundStyle(backgroundKey);
  if (!style) return null;
  return <StyledBox text={text} style={style} clamp={clamp} onClick={onClick} backgroundKey={backgroundKey!} />;
}

function StyledBox({
  text,
  style,
  clamp,
  onClick,
  backgroundKey,
}: {
  text: string;
  style: PostBackgroundStyle;
  clamp: boolean;
  onClick?: MouseEventHandler<HTMLDivElement>;
  backgroundKey: string;
}) {
  const { t } = useShellText();
  // The size follows the whole text, so expanding never changes the font.
  const size = styledPostTextSize(text);
  const id = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const preview = useMemo(
    () => (clamp ? clampPostText(text, STYLED_FEED_PREVIEW_CHARS, STYLED_FEED_PREVIEW_LINES) : null),
    [clamp, text],
  );
  const collapsed = clamp && !expanded;
  // Whether the line clamp is hiding anything: measured, since it depends on the width, the reader's font size and the
  // script. Latched while expanded (the measure only runs collapsed) so "Show less" stays offered.
  const [clipped, setClipped] = useState(false);
  useEffect(() => {
    const box = boxRef.current;
    const p = textRef.current;
    if (!collapsed || !box || !p || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      setClipped(p.scrollHeight > p.clientHeight + 1 || p.offsetHeight > box.clientHeight + 1);
    });
    observer.observe(box);
    observer.observe(p);
    return () => observer.disconnect();
  }, [collapsed, text]);
  const expandable = clamp && (Boolean(preview?.truncated) || clipped);
  const shown = collapsed && preview ? preview : null;

  return (
    <div
      ref={boxRef}
      onClick={onClick}
      data-post-background={backgroundKey}
      className={cn(
        "animate-styled-post-in relative mt-2 flex w-full scroll-mt-24 flex-col rounded-xl [-webkit-tap-highlight-color:transparent]",
        STYLED_POST_BOX,
        collapsed && "max-h-[28rem] overflow-hidden",
      )}
      style={style}
    >
      <p
        ref={textRef}
        id={id}
        dir="auto"
        className={cn(
          "m-auto w-full whitespace-pre-wrap break-words px-5 py-7 font-semibold [overflow-wrap:anywhere]",
          size.align === "start" ? "text-start" : "text-center",
          collapsed && "overflow-hidden pb-11",
        )}
        style={{
          fontSize: `${size.fontSizeRem}rem`,
          lineHeight: size.lineHeight,
          ...(collapsed
            ? { display: "-webkit-box", WebkitBoxOrient: "vertical" as const, WebkitLineClamp: size.maxLines }
            : null),
        }}
      >
        {/* One child, so the -webkit-box line clamp sees a single run of inline content, links included. */}
        <span>
          {shown ? (
            <>
              {shown.plain ? shown.text : linkifyText(shown.text)}
              {shown.truncated ? "…" : null}
            </>
          ) : (
            linkifyText(text)
          )}
        </span>
      </p>
      {expandable && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={(e) => {
            e.stopPropagation();
            if (expanded) scrollBackIfAbove(boxRef.current);
            setExpanded(!expanded);
          }}
          className={cn(
            "flex min-h-11 w-fit items-center px-3 text-sm font-semibold underline underline-offset-2",
            collapsed ? "absolute inset-x-0 bottom-0 mx-auto" : "mx-auto mb-3",
          )}
        >
          {expanded ? t.text.showLess : t.text.showMore}
        </button>
      )}
    </div>
  );
}
