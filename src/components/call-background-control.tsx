"use client";

import { useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { DailyCall } from "@daily-co/daily-js";
import { Ban, Check, UserRound, Wallpaper } from "lucide-react";
import { Sheet } from "@/components/sheet";
import { useCallsText } from "@/components/calls-text";
import { cn } from "@/lib/utils";
import {
  CALL_BACKGROUND_IDS,
  callBackgroundCss,
  nextCallBackgroundOption,
  presetForId,
  type CallBackgroundId,
  type CallRenderer,
} from "@/lib/call-background";
import { useCallBackground, useCallBackgroundSupport } from "@/lib/use-call-background";

/**
 * The video background picker: a button that opens a sheet with one radio group (None, Light blur, Strong blur, then
 * our own backgrounds). Rendered only where call-background.ts says "supported" (today: Collab sessions, on a computer
 * browser), so phones and the app never get a control that can't work. `call` null = before joining (the Collab
 * page's card): the choice is only remembered, and the session's join() carries it. Every option shows its name and a
 * check mark when chosen (not colour alone); 44px targets; one tab stop with arrow keys (mirrored right-to-left),
 * Home/End; the Sheet moves focus in, closes on Escape and hands focus back to the button.
 */
export function CallBackgroundControl({
  call,
  userId,
  renderer,
  tone,
}: {
  call: DailyCall | null;
  userId: string | null;
  renderer: CallRenderer;
  /** "call": the dark buttons over the video; "card": the Collab page's pre-join card. */
  tone: "call" | "card";
}) {
  const { t: calls } = useCallsText();
  const text = calls.background;
  const { support, lowPower } = useCallBackgroundSupport(renderer);
  const enabled = support === "supported" && Boolean(userId);
  const { selected, choose, status, cameraOff } = useCallBackground({ call, userId, enabled });
  const [open, setOpen] = useState(false);
  const buttons = useRef(new Map<CallBackgroundId, HTMLButtonElement>());

  if (!enabled) return null;

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
    const next = nextCallBackgroundOption(selected, e.key, rtl);
    if (next === undefined) return;
    e.preventDefault();
    choose(next);
    buttons.current.get(next)?.focus();
  }

  return (
    <>
      <button
        type="button"
        data-call-background-button
        onClick={() => setOpen(true)}
        title={text.buttonHint}
        aria-label={tone === "call" ? text.buttonHint : undefined}
        aria-haspopup="dialog"
        className={
          tone === "call"
            ? "hig-material-dark flex h-11 w-11 items-center justify-center rounded-md bg-black/60 text-white backdrop-blur-md transition-transform hover:bg-black/80 active:scale-90"
            : "flex min-h-11 items-center gap-1 rounded-lg border border-line px-3 text-xs font-medium hover:border-accent hover:text-accent"
        }
      >
        <Wallpaper size={tone === "call" ? 18 : 14} aria-hidden />
        {tone === "card" && text.button}
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} title={text.title} panelClassName="max-w-md">
        <p className="text-sm text-foreground-soft">{text.intro}</p>
        <div
          role="radiogroup"
          aria-label={text.groupLabel}
          onKeyDown={onKeyDown}
          className="mt-3 grid grid-cols-3 gap-2"
        >
          {CALL_BACKGROUND_IDS.map((id) => {
            const checked = id === selected;
            const name = text.names[id];
            return (
              <button
                key={id}
                ref={(el) => {
                  if (el) buttons.current.set(id, el);
                  else buttons.current.delete(id);
                }}
                type="button"
                role="radio"
                aria-checked={checked}
                tabIndex={checked ? 0 : -1}
                data-call-background-option={id}
                onClick={() => choose(id)}
                className={cn(
                  "flex min-h-11 flex-col items-stretch gap-1 rounded-lg border p-1.5 text-start",
                  checked ? "border-accent outline-2 outline-offset-1 outline-accent outline-solid" : "border-line hover:border-accent",
                )}
              >
                <Swatch id={id} checked={checked} />
                <span className={cn("text-xs leading-tight", checked ? "font-semibold text-foreground" : "text-foreground-soft")}>
                  {name}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-3 space-y-1 text-xs">
          {status === "applying" && (
            <p role="status" className="text-foreground-soft">
              {text.applying}
            </p>
          )}
          {status === "failed" && (
            <p role="alert" className="text-danger">
              {text.failed}
            </p>
          )}
          {cameraOff && selected !== "none" && <p className="text-foreground-soft">{text.cameraOff}</p>}
          {lowPower && <p className="text-foreground-soft">{text.lowPower}</p>}
          <p className="text-foreground-soft">{text.saved}</p>
        </div>

        <button
          type="button"
          onClick={() => setOpen(false)}
          className="mt-4 min-h-11 w-full rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink"
        >
          {text.done}
        </button>
      </Sheet>
    </>
  );
}

/** What each option looks like: our background's own colours, a blurred scene, or "none". Decorative only. */
function Swatch({ id, checked }: { id: CallBackgroundId; checked: boolean }) {
  const preset = presetForId(id);
  const blur = id === "blur-light" ? 2 : id === "blur-strong" ? 5 : 0;
  const scene: CSSProperties = {
    background: "linear-gradient(90deg, #7c8a6a 0 30%, #c9b79c 30% 62%, #5d7a99 62%)",
    filter: `blur(${blur}px)`,
    transform: "scale(1.15)",
  };
  return (
    <span aria-hidden className="relative block h-12 overflow-hidden rounded-md border border-black/10 bg-background">
      {preset ? (
        <span className="absolute inset-0" style={{ background: callBackgroundCss(preset.paint) }} />
      ) : blur > 0 ? (
        <span className="absolute inset-0" style={scene} />
      ) : (
        <span className="absolute inset-0 flex items-center justify-center text-foreground-soft">
          <Ban size={18} />
        </span>
      )}
      {id !== "none" && (
        <span className="absolute inset-x-0 bottom-0 flex justify-center text-white/90 drop-shadow">
          <UserRound size={26} strokeWidth={2.25} />
        </span>
      )}
      {checked && (
        <span className="absolute end-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-accent text-accent-ink">
          <Check size={13} strokeWidth={3} />
        </span>
      )}
    </span>
  );
}
