"use client";

import { OverlayPortal } from "@/components/overlay-root";

/**
 * Shown by IncomingCallListener after it declined a call answered from outside the app (CallKit, the Android
 * notification) on a device that can't run calls (no WebRTC, src/lib/webrtc-support.ts). Never at the same time as
 * the incoming-call card; stays up until dismissed.
 */
export function CallUnsupportedNotice({
  text,
  okLabel,
  z,
  onDismiss,
}: {
  text: string;
  okLabel: string;
  z: number;
  onDismiss: () => void;
}) {
  return (
    <OverlayPortal z={z}>
      <div
        className="fixed inset-x-0 top-[calc(1rem+max(env(safe-area-inset-top),var(--status-bar-inset-top,0px)))] mx-auto w-fit max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-surface p-4 shadow-lg"
        style={{ zIndex: z }}
      >
        <p role="alert" className="max-w-xs text-sm text-danger">
          {text}
        </p>
        <button
          type="button"
          onClick={onDismiss}
          className="mt-3 w-full rounded-lg border border-line px-4 py-2 text-sm font-medium transition-transform hover:border-accent hover:text-accent active:scale-[0.97]"
        >
          {okLabel}
        </button>
      </div>
    </OverlayPortal>
  );
}
