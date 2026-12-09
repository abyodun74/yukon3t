"use client";

import { useId } from "react";
import { cn } from "@/lib/utils";
import { useSettingsText } from "@/components/settings-text";
import { setSuggestBackgroundPref, useSuggestBackgroundPref } from "@/lib/suggest-background-pref";

/**
 * Settings -> "Suggested backgrounds". A per-device on/off switch (localStorage, never sent to the server), on by
 * default. Off: the post and Story composers stop suggesting and auto-applying a background for text.
 */
export function SuggestBackgroundSetting() {
  const { t } = useSettingsText();
  const text = t.suggestBackgrounds;
  const on = useSuggestBackgroundPref();
  const hintId = useId();

  return (
    <div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-describedby={hintId}
        onClick={() => setSuggestBackgroundPref(!on)}
        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg border border-line px-3 py-2 text-start text-sm hover:border-accent/50"
      >
        <span>{text.label}</span>
        <span
          aria-hidden
          className={cn("relative inline-block h-5 w-9 shrink-0 rounded-full transition-colors", on ? "bg-accent" : "bg-line")}
        >
          <span
            className={cn(
              "absolute top-0.5 h-4 w-4 rounded-full bg-white transition-[inset-inline-start] duration-200 ease-out motion-reduce:transition-none",
              on ? "start-[1.125rem]" : "start-0.5",
            )}
          />
        </span>
      </button>
      <p id={hintId} className="mt-2 text-xs text-foreground-soft">
        {on ? text.hintOn : text.hintOff} {text.device}
      </p>
    </div>
  );
}
