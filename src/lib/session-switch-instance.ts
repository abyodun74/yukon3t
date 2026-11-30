"use client";

import { useSyncExternalStore } from "react";
import { createSessionSwitch, type SessionSwitchState } from "@/lib/session-switch";
import { waitForPendingDailyDestroys } from "@/lib/call-prewarm";

/** The app-wide session switch (src/lib/session-switch.ts): one per page, like the call session itself. */
export const sessionSwitch = createSessionSwitch({
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  waitForDailyTeardown: waitForPendingDailyDestroys,
});

const IDLE: SessionSwitchState = { phase: "idle" };

export function useSessionSwitchState(): SessionSwitchState {
  return useSyncExternalStore(sessionSwitch.subscribe, sessionSwitch.getState, () => IDLE);
}

/** Whether any call / live / Collab / voice session (or the user's own outgoing ring) is going on this page. */
export function useHasOngoingSession(): boolean {
  return useSyncExternalStore(
    sessionSwitch.subscribe,
    () => sessionSwitch.hasOngoingSession(),
    () => false,
  );
}
