/**
 * Pure rules for keeping a call alive with the app out of sight (Android's active-call foreground service,
 * android/app/src/main/java/com/yukon3t/app/CallForegroundService.java). Client-safe, no imports.
 */

/**
 * The ongoing-call notification's Hang up reports the key of the session it was posted for. It ends the session on screen
 * only when that is the same session: a tap on a stale notification (or an event delayed past the call it belonged to)
 * must never hang up a different, newer call. A native event without a key (an older native build) is not acted on.
 */
export function shouldHangUpFromNotification(
  currentSessionKey: string | null | undefined,
  eventKey: string | null | undefined,
): boolean {
  if (!currentSessionKey || !eventKey) return false;
  return currentSessionKey === eventKey;
}

/** What the page knows when a call has just ended. */
export type BatteryPromptInput = {
  platform: string;
  /** Whether the person was already asked on this install (answered either way: asked once, never nagged). */
  alreadyAsked: boolean;
  /** Whether the native check says the app is already exempt from battery optimisation; null when it can't tell. */
  ignoringOptimizations: boolean | null;
  /** How long the call that just ended lasted, ms: a call that never connected says nothing about background use. */
  callDurationMs: number;
};

/** A call shorter than this was not a real conversation (a failed start, an instant hang-up): no prompt after it. */
export const BATTERY_PROMPT_MIN_CALL_MS = 5_000;

/**
 * Whether to offer, once, the system "let YuKon3t keep running in the background" dialog, right after a call. Only on
 * Android (the foreground service alone can still be frozen by an OEM battery manager, e.g. Samsung's sleeping apps),
 * only once per install, only when the native side says the app isn't exempt yet, and never when it can't tell (an
 * installed build without the check).
 */
export function shouldOfferBatteryPrompt(input: BatteryPromptInput): boolean {
  if (input.platform !== "android") return false;
  if (input.alreadyAsked) return false;
  if (input.ignoringOptimizations !== false) return false;
  return input.callDurationMs >= BATTERY_PROMPT_MIN_CALL_MS;
}

/** The part of a session the notification rules read (call-session.tsx's StartSessionInput). */
export type NotificationSession = {
  renderer?: "prebuilt" | "custom" | "direct";
  type: "AUDIO" | "VIDEO";
  isHost?: boolean;
  /** Set by a live room whose viewer is later put on the stage; absent = decided by the renderer. */
  usesMic?: boolean;
};

/**
 * Whether the session sends this person's microphone: a 1:1 call, a Collab session and a live host / stage guest do; a
 * pure live viewer does not, so it must not get the voice-call audio mode, audio focus, wake lock or microphone
 * service type (they would steal music focus and show a call notification for what is only a watched stream).
 */
export function sessionUsesMic(session: NotificationSession): boolean {
  if (session.usesMic !== undefined) return session.usesMic;
  return session.renderer === "custom" ? session.isHost === true : true;
}

/** The wording the Android service needs, from the reader's `calls` dictionary (frame.hangUp / frame.leave / notification). */
export type NotificationDictionary = {
  frame: { hangUp: string; leave: string };
  notification: {
    callInProgress: string;
    videoCallInProgress: string;
    streamInProgress: string;
    ending: string;
    hangUpStuck: string;
    endedTitle: string;
    endedStreamTitle: string;
    endedText: string;
  };
};

export type CallNotificationText = {
  title: string;
  action: string;
  ending: string;
  stuck: string;
  endedTitle: string;
  endedText: string;
};

/** Live streams are worded as streams, a viewer's button as Leave (not Hang up); calls as calls. */
export function callNotificationText(session: NotificationSession, t: NotificationDictionary): CallNotificationText {
  const stream = session.renderer === "custom";
  const n = t.notification;
  return {
    title: stream ? n.streamInProgress : session.type === "VIDEO" ? n.videoCallInProgress : n.callInProgress,
    action: stream && !sessionUsesMic(session) ? t.frame.leave : t.frame.hangUp,
    ending: n.ending,
    stuck: n.hangUpStuck,
    endedTitle: stream ? n.endedStreamTitle : n.endedTitle,
    endedText: n.endedText,
  };
}
