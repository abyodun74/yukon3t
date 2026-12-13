"use client";

import { Capacitor, registerPlugin } from "@capacitor/core";
import type { CallNotificationText } from "@/lib/call-background-rules";

interface CallForegroundPlugin {
  startActiveCall(options: {
    callId: string;
    label: string;
    isVideo: boolean;
    usesMic: boolean;
    labels: CallNotificationText;
  }): Promise<void>;
  stopActiveCall(): Promise<void>;
  requestIgnoreBatteryOptimizations(): Promise<{ alreadyIgnoring: boolean }>;
  checkBatteryOptimizations(): Promise<{ ignoring: boolean }>;
  addListener(
    eventName: "hangUpRequested",
    listener: (event: { callKey?: string }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  claimIncomingRing(options: { callId: string }): Promise<void>;
  releaseIncomingRing(options: { callId: string }): Promise<void>;
}

// Ask at most once ever per install, not once per call: Play policy expects
// this system dialog not to be re-shown once the user's made a choice, and
// repeat prompting reads as nagging regardless of policy. "Not now" counts as an answer.
const BATTERY_PROMPT_STORAGE_KEY = "yukon3t_battery_opt_prompted";

/**
 * Bridges to CallForegroundService's active-call mode (see
 * android/app/src/main/java/com/yukon3t/app/CallForegroundService.java) so
 * the Android process stays Doze-exempt for the duration of a call, not just
 * while it's ringing — without this, backgrounding the app or navigating
 * elsewhere inside it mid-call risks the OS killing/throttling the process
 * out from under the still-running Daily call. Android-only: iOS instead
 * relies on `UIBackgroundModes: [audio]` in Info.plist, which keeps WKWebView's
 * own audio session alive in the background with no native plugin needed —
 * calling these on iOS/web would just reject as unimplemented, hence the
 * platform guards below rather than relying on that rejection.
 */
const CallForeground = registerPlugin<CallForegroundPlugin>("CallForeground");

export function startActiveCallForeground(
  callId: string,
  label: string,
  isVideo: boolean,
  usesMic: boolean,
  labels: CallNotificationText,
) {
  if (Capacitor.getPlatform() !== "android") return;
  CallForeground.startActiveCall({ callId, label, isVideo, usesMic, labels }).catch(() => {});
}

export function stopActiveCallForeground() {
  if (Capacitor.getPlatform() !== "android") return;
  CallForeground.stopActiveCall().catch(() => {});
}

/**
 * The in-app ring card for this call is on screen: the native ring (notification + ringtone) is silenced, or never
 * raised, while the app stays in the foreground, and comes back if the app is left while the call still rings
 * (IncomingRingState.java). Builds without the method reject, which is ignored: they keep ringing natively.
 */
export function claimIncomingRingInApp(callId: string) {
  if (Capacitor.getPlatform() !== "android") return;
  CallForeground.claimIncomingRing({ callId }).catch(() => {});
}

/** The in-app ring for this call is over (answered, declined, replied to, or no longer ringing): never raise it again. */
export function releaseIncomingRingInApp(callId: string) {
  if (Capacitor.getPlatform() !== "android") return;
  CallForeground.releaseIncomingRing({ callId }).catch(() => {});
}

/** Whether the person was already asked about battery optimisation on this install (answered either way). */
export function batteryPromptAlreadyAsked(): boolean {
  try {
    return localStorage.getItem(BATTERY_PROMPT_STORAGE_KEY) !== null;
  } catch {
    // Storage that can't be read can't remember an answer either: never ask.
    return true;
  }
}

/** Records that the person has been asked, so it never comes back (either answer). */
export function markBatteryPromptAsked() {
  try {
    localStorage.setItem(BATTERY_PROMPT_STORAGE_KEY, "1");
  } catch {
    // Not remembered: batteryPromptAlreadyAsked() then refuses next time anyway.
  }
}

/**
 * Whether Android already lets this app run unrestricted in the background; null when it can't be told (not Android,
 * or an installed build from before this check existed, which then never shows the prompt).
 */
export async function isIgnoringBatteryOptimizations(): Promise<boolean | null> {
  if (Capacitor.getPlatform() !== "android") return null;
  try {
    return (await CallForeground.checkBatteryOptimizations()).ignoring;
  } catch {
    return null;
  }
}

/**
 * Opens the system "let this app run in the background?" dialog. Only after the person said yes in the app's own,
 * translated prompt (call-battery-prompt.tsx): some OEMs (Samsung's One UI battery manager, notably - see
 * CallForegroundPlugin.java) can freeze this app's process mid-call even with the active-call foreground service
 * running, and this is the only in-app way to get out from under that.
 */
export function openBatteryOptimizationSettings() {
  if (Capacitor.getPlatform() !== "android") return;
  CallForeground.requestIgnoreBatteryOptimizations().catch(() => {});
}

/**
 * The ongoing-call notification's Hang up button (CallForegroundService): `handler` gets the key of the session the
 * notification was posted for. Android only; returns the unsubscribe. Builds without the event simply never call it.
 */
export function onHangUpFromNotification(handler: (callKey: string | undefined) => void): () => void {
  if (Capacitor.getPlatform() !== "android") return () => {};
  let removed = false;
  let remove: (() => Promise<void>) | null = null;
  CallForeground.addListener("hangUpRequested", (event) => handler(event?.callKey))
    .then((handle) => {
      if (removed) void handle.remove();
      else remove = handle.remove;
    })
    .catch(() => {});
  return () => {
    removed = true;
    void remove?.();
  };
}
