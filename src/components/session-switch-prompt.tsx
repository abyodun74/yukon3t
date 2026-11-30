"use client";

import { useEffect, useRef } from "react";
import { PhoneOff } from "lucide-react";
import { Sheet } from "@/components/sheet";
import { useCallsText } from "@/components/calls-text";
import { useOverlayHost } from "@/components/overlay-root";
import { useBackDismiss } from "@/lib/use-back-dismiss";
import { sessionSwitch, useSessionSwitchState } from "@/lib/session-switch-instance";
import { switchPromptText } from "@/lib/session-switch-text";

/**
 * "Do you want to end current session and answer?" (src/lib/session-switch.ts), mounted once in the root layout for a
 * signed-in member. A dialog on the sessionSwitch layer, above the ring card and every call UI (full screen or
 * minimized), aria-modal (so nav.tsx's swipe-between-tabs leaves it alone), fade + scale tween with no bounce
 * (Sheet), nothing animated under reduced motion beyond that fade.
 *
 * Focus lands on "Keep current session", the safe choice. Escape, the back button and the backdrop also keep the
 * current session; they never end it. While the current session is being left both buttons are disabled and the
 * dialog can't be dismissed.
 */
export function SessionSwitchPrompt() {
  const state = useSessionSwitchState();
  const { t: calls } = useCallsText();
  const keepRef = useRef<HTMLButtonElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const mounted = useOverlayHost() !== null;

  const asking = state.phase === "asking";
  const leaving = state.phase === "leaving";
  const notice = state.phase === "notice";
  const open = asking || leaving || notice;

  useBackDismiss(asking, () => sessionSwitch.keepCurrent());
  useBackDismiss(notice, () => sessionSwitch.dismissNotice());

  useEffect(() => {
    if (!mounted) return;
    if (asking) keepRef.current?.focus({ preventScroll: true });
    else if (notice) okRef.current?.focus({ preventScroll: true });
  }, [asking, notice, mounted]);

  const text = switchPromptText(state, calls);

  function dismiss() {
    if (state.phase === "asking") sessionSwitch.keepCurrent();
    else if (state.phase === "notice") sessionSwitch.dismissNotice();
    // Leaving: the choice is made and under way; nothing to dismiss.
  }

  return (
    <Sheet
      open={open}
      onClose={dismiss}
      ariaLabel={text.title}
      layer="sessionSwitch"
      // A call starting (closeAllOverlays) must never answer this question for the user.
      closeOnCallStart={false}
      stopEventPropagation
      panelClassName="max-w-sm"
    >
      <div>
        {text.context && (
          <p dir="auto" className="break-words text-sm text-foreground-soft">
            {text.context}
          </p>
        )}
        <p role={notice ? "alert" : undefined} className={`break-words text-base font-semibold ${text.context ? "mt-1" : ""}`}>
          {text.title}
        </p>
        {text.warning && (
          <p role="note" className="mt-2 break-words text-sm text-danger">
            {text.warning}
          </p>
        )}
        {leaving && (
          <p role="status" className="mt-2 text-sm text-foreground-soft">
            {calls.switchPrompt.ending}
          </p>
        )}
        {notice ? (
          <div className="mt-4 flex justify-end">
            <button
              ref={okRef}
              type="button"
              onClick={() => sessionSwitch.dismissNotice()}
              className="min-h-11 rounded-lg border border-line px-4 py-2 text-sm font-medium transition-transform hover:border-accent hover:text-accent active:scale-[0.97]"
            >
              {calls.switchPrompt.ok}
            </button>
          </div>
        ) : (
          <div className="mt-4 flex flex-col gap-2">
            <button
              type="button"
              disabled={leaving}
              aria-busy={leaving}
              onClick={() => void sessionSwitch.endAndAnswer()}
              className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-danger px-4 py-2 text-sm font-medium text-white transition-transform active:scale-[0.97] disabled:opacity-60"
            >
              <PhoneOff size={16} aria-hidden /> {calls.switchPrompt.endAndAnswer}
            </button>
            <button
              ref={keepRef}
              type="button"
              disabled={leaving}
              onClick={() => sessionSwitch.keepCurrent()}
              className="min-h-11 w-full rounded-lg border border-line px-4 py-2 text-sm font-medium transition-transform hover:border-accent hover:text-accent active:scale-[0.97] disabled:opacity-50"
            >
              {calls.switchPrompt.keepCurrent}
            </button>
          </div>
        )}
      </div>
    </Sheet>
  );
}
