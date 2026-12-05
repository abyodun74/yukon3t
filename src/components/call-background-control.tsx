"use client";

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { DailyCall } from "@daily-co/daily-js";
import { Ban, Check, ImagePlus, RefreshCw, Trash2, UserRound, Wallpaper } from "lucide-react";
import { Sheet } from "@/components/sheet";
import { useCallsText } from "@/components/calls-text";
import { cn } from "@/lib/utils";
import {
  callBackgroundCss,
  callBackgroundOptions,
  nextCallBackgroundOption,
  presetForId,
  type CallBackgroundId,
  type CallRenderer,
} from "@/lib/call-background";
import { CUSTOM_BACKGROUND_ACCEPT } from "@/lib/call-background-custom";
import { markNativePickerInactive, openFilePicker } from "@/lib/native-picker-activity";
import { useCallBackground, useCallBackgroundSupport } from "@/lib/use-call-background";

/**
 * The video background picker: a button that opens a sheet with one radio group (None, Light blur, Strong blur, the
 * person's own photo when one is kept on this device, then our own backgrounds), and under it "Choose a photo from
 * this computer" (or, with a photo, "Change photo" / "Remove photo"). Rendered only where call-background.ts says
 * "supported" (today: Collab sessions, on a computer browser), so phones and the app never get a control that can't
 * work. `call` null = before joining (the Collab page's card): the choice is only remembered, and the session's join()
 * carries it. Every option shows its name and a check mark when chosen (not colour alone); 44px targets; one tab stop
 * with arrow keys (mirrored right-to-left), Home/End; the Sheet moves focus in, closes on Escape and hands focus back
 * to the button. The picked file never leaves the page (use-call-background.ts `pickPhoto`).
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
  const {
    selected,
    choose,
    status,
    cameraOff,
    hasCustom,
    customPreview,
    pickPhoto,
    removePhoto,
    photoStatus,
    photoError,
    photoNotSaved,
  } = useCallBackground({ call, userId, enabled });
  const [open, setOpen] = useState(false);
  const buttons = useRef(new Map<CallBackgroundId, HTMLButtonElement>());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const chooseButtonRef = useRef<HTMLButtonElement>(null);
  // After Remove, its button is gone: focus moves to "Choose a photo" instead of being lost.
  const focusChooseRef = useRef(false);
  useEffect(() => {
    if (focusChooseRef.current && !hasCustom) {
      focusChooseRef.current = false;
      chooseButtonRef.current?.focus();
    }
  }, [hasCustom]);

  if (!enabled) return null;

  const options = callBackgroundOptions(hasCustom);
  const processing = photoStatus === "processing";

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
    const next = nextCallBackgroundOption(selected, e.key, rtl, options);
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
          {options.map((id) => {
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
                <Swatch id={id} checked={checked} photo={id === "custom" ? customPreview : null} />
                <span className={cn("text-xs leading-tight", checked ? "font-semibold text-foreground" : "text-foreground-soft")}>
                  {name}
                </span>
              </button>
            );
          })}
        </div>

        {/* Your own photo: read and resized in this page, kept only on this device, never uploaded. The literal
            "image/*" stays in accept (Capacitor's accept quirk, CLAUDE.md); the bytes are checked, not this list. */}
        <input
          ref={fileInputRef}
          type="file"
          accept={CUSTOM_BACKGROUND_ACCEPT}
          aria-label={text.photoInputLabel}
          tabIndex={-1}
          className="hidden"
          onChange={(e) => {
            markNativePickerInactive();
            void pickPhoto(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <div className="mt-3 flex flex-wrap gap-2">
          {hasCustom ? (
            <>
              <button
                type="button"
                data-call-background-photo="change"
                disabled={processing}
                onClick={() => openFilePicker(fileInputRef.current)}
                className="flex min-h-11 items-center gap-1.5 rounded-lg border border-line px-3 text-sm font-medium hover:border-accent hover:text-accent disabled:opacity-60"
              >
                <RefreshCw size={16} aria-hidden />
                {text.changePhoto}
              </button>
              <button
                type="button"
                data-call-background-photo="remove"
                disabled={processing}
                onClick={() => {
                  focusChooseRef.current = true;
                  void removePhoto();
                }}
                className="flex min-h-11 items-center gap-1.5 rounded-lg border border-line px-3 text-sm font-medium hover:border-danger hover:text-danger disabled:opacity-60"
              >
                <Trash2 size={16} aria-hidden />
                {text.removePhoto}
              </button>
            </>
          ) : (
            <button
              ref={chooseButtonRef}
              type="button"
              data-call-background-photo="choose"
              disabled={processing}
              onClick={() => openFilePicker(fileInputRef.current)}
              className="flex min-h-11 items-center gap-1.5 rounded-lg border border-line px-3 text-sm font-medium hover:border-accent hover:text-accent disabled:opacity-60"
            >
              <ImagePlus size={16} aria-hidden />
              {text.choosePhoto}
            </button>
          )}
        </div>

        <div className="mt-3 space-y-1 text-xs">
          {processing && (
            <p role="status" className="text-foreground-soft">
              {text.photoProcessing}
            </p>
          )}
          {photoError && (
            <p role="alert" className="text-danger">
              {text.photoErrors[photoError]}
            </p>
          )}
          {photoNotSaved && <p className="text-foreground-soft">{text.photoNotSaved}</p>}
          <p className="text-foreground-soft">{text.photoPrivacy}</p>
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
function Swatch({ id, checked, photo }: { id: CallBackgroundId; checked: boolean; photo: string | null }) {
  const preset = presetForId(id);
  const blur = id === "blur-light" ? 2 : id === "blur-strong" ? 5 : 0;
  const scene: CSSProperties = {
    background: "linear-gradient(90deg, #7c8a6a 0 30%, #c9b79c 30% 62%, #5d7a99 62%)",
    filter: `blur(${blur}px)`,
    transform: "scale(1.15)",
  };
  return (
    <span aria-hidden className="relative block h-12 overflow-hidden rounded-md border border-black/10 bg-background">
      {id === "custom" ? (
        // eslint-disable-next-line @next/next/no-img-element -- a data: URL of the photo kept on this device, not a remote image
        photo ? <img src={photo} alt="" className="absolute inset-0 h-full w-full object-cover" /> : null
      ) : preset ? (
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
