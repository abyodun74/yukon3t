"use client";

import type { CSSProperties, MouseEvent } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

// Tapping a button must not pull focus off the text box: on iOS that closes the keyboard and makes the composer jump.
function keepFocus(e: MouseEvent) {
  e.preventDefault();
}

// The floating pill is 40px tall; its buttons add an invisible 4px DOWNWARD extension (to the box edge, never onto a
// neighbour) for a 44px touch target, and nothing upward, so the text above is never taken over.
const HIT_AREA = "pointer-events-auto relative min-h-10 after:absolute after:inset-x-0 after:top-0 after:-bottom-1 after:content-['']";

type Props = {
  /** The swatch of the suggested / applied background or color (the preset's own CSS, never client input). */
  swatch: CSSProperties | undefined;
  /** Visible sentence ("Suggested background: Ocean" / "Background added: Ocean"). */
  label: string;
  /** "suggest": Apply + No thanks. "applied": one remove / undo button. */
  mode: "suggest" | "applied";
  primaryText: string;
  primaryLabel: string;
  onPrimary: () => void;
  /** Only in "suggest" mode. */
  dismissLabel?: string;
  onDismiss?: () => void;
  className?: string;
  /** A floating pill (40px tall, over the text box's bottom edge, shown only while the box is not focused). The root takes no pointer events; only its buttons do. */
  compact?: boolean;
};

/**
 * The small suggestion row under a text box (post composer and Story composer). Buttons are real buttons with
 * accessible names, 44px tall targets, never take focus, and there is no motion (nothing to reduce). It only
 * ever appears or disappears below the text box, so the box itself never moves while typing.
 */
export function BackgroundSuggestionChip({
  swatch,
  label,
  mode,
  primaryText,
  primaryLabel,
  onPrimary,
  dismissLabel,
  onDismiss,
  className,
  compact = false,
}: Props) {
  return (
    <div
      role={mode === "applied" ? "status" : "group"}
      aria-label={mode === "suggest" ? label : undefined}
      onMouseDown={keepFocus}
      className={cn(
        "mt-2 flex flex-nowrap items-center gap-x-2 text-xs text-foreground-soft",
        compact &&
          "pointer-events-none mt-0 h-10 max-w-full gap-x-1.5 rounded-full border border-line bg-background/95 px-2 shadow-sm",
        className,
      )}
    >
      <span
        aria-hidden
        onMouseDown={keepFocus}
        className="inline-block h-5 w-5 shrink-0 rounded-full border border-black/10"
        style={swatch}
      />
      <span dir="auto" onMouseDown={keepFocus} className="min-w-0 truncate">
        {label}
      </span>
      <button
        type="button"
        onMouseDown={keepFocus}
        onClick={onPrimary}
        aria-label={primaryLabel}
        className={cn(
          "inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-lg px-2 font-semibold text-accent hover:underline",
          compact && HIT_AREA,
        )}
      >
        {primaryText}
      </button>
      {mode === "suggest" && onDismiss && (
        <button
          type="button"
          onMouseDown={keepFocus}
          onClick={onDismiss}
          aria-label={dismissLabel}
          title={dismissLabel}
          className={cn(
            "-mx-1 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center text-foreground-soft hover:text-foreground",
            compact && HIT_AREA,
          )}
        >
          <X size={14} aria-hidden />
        </button>
      )}
    </div>
  );
}
