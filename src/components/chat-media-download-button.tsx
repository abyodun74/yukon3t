"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, Check, Download, Loader2 } from "lucide-react";
import { useMessagesText } from "@/components/messages-text";
import { cn } from "@/lib/utils";
import { saveChatMedia, type ChatMediaSaveResult } from "@/lib/chat-media-download-client";
import type { ChatMediaKind } from "@/lib/chat-media-download";

type DownloadText = ReturnType<typeof useMessagesText>["t"]["thread"]["bubble"]["download"];

/** The sentence a finished tap shows, or null for "nothing to say". */
export function chatMediaSaveMessage(result: ChatMediaSaveResult, t: DownloadText): string {
  switch (result) {
    case "saved":
      return t.saved;
    case "shared":
      return t.shared;
    case "share_failed":
      return t.shareFailed;
    case "started":
      return t.started;
    case "denied":
      return t.denied;
    case "rate_limited":
      return t.rateLimited;
    case "view_once":
    case "not_saveable":
      return t.notSaveable;
    case "unavailable":
      return t.unavailable;
    default:
      return t.failed;
  }
}

const MESSAGE_VISIBLE_MS = 4000;
// "Download started" points at the browser's own progress, and the share-sheet sentences are longer: a little more time.
const LONG_MESSAGE_VISIBLE_MS = 7000;

/**
 * "Download" on a chat photo or video (src/lib/chat-media-download.ts decides where it is offered; the server decides
 * again on every tap). `bubble`: a 44px icon button over the media's top corner. `viewer`: the pill the photo viewer
 * shows top-left in place of its own Save. Sends only the message id; the sender is never told.
 */
export function ChatMediaDownloadButton({
  messageId,
  kind,
  variant,
  onHiddenLocked,
}: {
  messageId: string;
  kind: ChatMediaKind;
  variant: "bubble" | "viewer";
  /** The chat's PIN unlock ran out: off to the PIN prompt, like any other message action. */
  onHiddenLocked?: () => void;
}) {
  const t = useMessagesText().t.thread.bubble.download;
  const [state, setState] = useState<"idle" | "saving" | "done" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);
  const busyRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  async function handleClick() {
    if (busyRef.current) return;
    busyRef.current = true;
    if (timerRef.current) clearTimeout(timerRef.current);
    setState("saving");
    setMessage(null);
    const result = await saveChatMedia(messageId);
    busyRef.current = false;
    if (result === "hidden_locked") {
      setState("idle");
      onHiddenLocked?.();
      return;
    }
    // Closing the share sheet without picking anything is the person's choice, not an error: back to the button.
    if (result === "canceled") {
      setState("idle");
      return;
    }
    const ok = result === "saved" || result === "started" || result === "shared";
    setState(ok ? "done" : "error");
    setMessage(chatMediaSaveMessage(result, t));
    const long = result === "started" || result === "shared" || result === "share_failed" || result === "denied";
    timerRef.current = setTimeout(() => {
      setState("idle");
      setMessage(null);
    }, long ? LONG_MESSAGE_VISIBLE_MS : MESSAGE_VISIBLE_MS);
  }

  const label = kind === "video" ? t.video : t.photo;
  const icon =
    state === "saving" ? (
      <Loader2 size={16} aria-hidden className="animate-spin motion-reduce:animate-none" />
    ) : state === "done" ? (
      <Check size={16} aria-hidden />
    ) : state === "error" ? (
      <AlertCircle size={16} aria-hidden />
    ) : (
      <Download size={16} aria-hidden />
    );

  const status = (
    <span role="status" className="sr-only">
      {state === "saving" ? t.saving : message ?? ""}
    </span>
  );

  if (variant === "viewer") {
    return (
      <>
        {status}
        <div className="absolute left-4 top-[calc(1rem+max(env(safe-area-inset-top),var(--status-bar-inset-top,0px)))] z-10 flex max-w-[calc(100%-6rem)] flex-col items-start gap-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void handleClick();
            }}
            disabled={state === "saving"}
            aria-busy={state === "saving"}
            aria-label={label}
            title={label}
            className={cn(
              "flex min-h-11 items-center gap-1.5 rounded-full bg-black/40 px-3 text-xs font-medium text-white/80 hover:text-white disabled:opacity-60",
              state === "error" && "text-danger",
            )}
          >
            {icon}
            {state === "saving" ? t.saving : t.label}
          </button>
          {message && (
            <p aria-hidden className="rounded-lg bg-black/70 px-2 py-1 text-[0.6875rem] text-white">
              {message}
            </p>
          )}
        </div>
      </>
    );
  }

  return (
    <>
      {status}
      <div className="pointer-events-none absolute end-1 top-1 z-10 flex max-w-[calc(100%-0.5rem)] flex-col items-end gap-1">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void handleClick();
          }}
          onPointerDown={(e) => e.stopPropagation()}
          disabled={state === "saving"}
          aria-busy={state === "saving"}
          aria-label={label}
          title={label}
          className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full"
        >
          <span
            className={cn(
              "flex h-8 w-8 items-center justify-center rounded-full bg-black/55 text-white shadow-sm",
              state === "error" && "bg-danger",
            )}
          >
            {icon}
          </span>
        </button>
        {message && (
          <p aria-hidden className="rounded-lg bg-black/75 px-2 py-1 text-end text-[0.6875rem] leading-snug text-white">
            {message}
          </p>
        )}
      </div>
    </>
  );
}
