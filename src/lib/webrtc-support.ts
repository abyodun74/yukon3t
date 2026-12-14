/**
 * Can this web view run a Daily call at all? Pure and client-safe.
 *
 * daily-js 0.91's call-object/frame constructor throws "WebRTC not supported or suppressed" when
 * `navigator.mediaDevices.getUserMedia` is missing or `MediaStreamTrack` is undefined (plus an old-browser version
 * check). Seen 2026-12-13 on an iPhone (iOS 18.7) with Lockdown Mode on, which removes WebRTC from Safari and from
 * web views. Before this the app retried that throw four times and then said "Check your connection", which was
 * not true.
 *
 * The rule mirrors daily-js's own two presence checks EXACTLY and nothing more: a device is "unsupported" only when
 * getUserMedia or MediaStreamTrack is truly absent (typeof "undefined"). There is no user-agent sniffing and no
 * version check here, so this can never refuse a device daily-js would have accepted. RTCPeerConnection and
 * isSecureContext are only collected for the report, never decided on.
 */

/** A `typeof` result reduced to fixed words for reports. */
export type TypeofWord = "function" | "undefined" | "object" | "other";

export type WebRtcSupportInputs = {
  /** `typeof navigator.mediaDevices?.getUserMedia` */
  getUserMedia: string;
  /** `typeof MediaStreamTrack` */
  mediaStreamTrack: string;
  /** `typeof RTCPeerConnection` (report only) */
  rtcPeerConnection: string;
  /** `globalThis.isSecureContext` (report only); undefined when it can't be read. */
  isSecureContext: boolean | undefined;
};

export type WebRtcUnsupportedReason = "no_get_user_media" | "no_media_stream_track";

export type WebRtcSupport =
  | { supported: true }
  | { supported: false; reason: WebRtcUnsupportedReason };

export function typeofWord(value: string): TypeofWord {
  return value === "function" || value === "undefined" || value === "object" ? value : "other";
}

/** The decision. Present = any typeof other than "undefined" (daily-js only checks truthiness / !== "undefined"). */
export function decideWebRtcSupport(inputs: WebRtcSupportInputs): WebRtcSupport {
  if (inputs.getUserMedia === "undefined") return { supported: false, reason: "no_get_user_media" };
  if (inputs.mediaStreamTrack === "undefined") return { supported: false, reason: "no_media_stream_track" };
  return { supported: true };
}

/**
 * Reads the inputs from a global scope (defaults to globalThis). Null when there is no `navigator` at all (server
 * rendering, a worker without one): nothing is known, and unknown is never "unsupported". Never throws.
 */
export function readWebRtcSupportInputs(scope: Record<string, unknown> = globalThis as never): WebRtcSupportInputs | null {
  try {
    const nav = scope.navigator as { mediaDevices?: { getUserMedia?: unknown } } | undefined;
    if (!nav || typeof nav !== "object") return null;
    let getUserMedia: string;
    try {
      getUserMedia = typeof nav.mediaDevices?.getUserMedia;
    } catch {
      // A getter that throws: treat as present, so an oddity is never what blocks a call.
      getUserMedia = "other";
    }
    const secure = scope.isSecureContext;
    return {
      getUserMedia,
      mediaStreamTrack: typeof scope.MediaStreamTrack,
      rtcPeerConnection: typeof scope.RTCPeerConnection,
      isSecureContext: typeof secure === "boolean" ? secure : undefined,
    };
  } catch {
    return null;
  }
}

/** This page's verdict: supported unless the inputs could be read AND show a missing piece. */
export function webRtcSupport(scope?: Record<string, unknown>): WebRtcSupport {
  const inputs = readWebRtcSupportInputs(scope);
  return inputs ? decideWebRtcSupport(inputs) : { supported: true };
}

/** The message daily-js 0.91 throws from createCallObject()/createFrame() when its check fails. */
export const DAILY_WEBRTC_UNSUPPORTED_MESSAGE = "WebRTC not supported or suppressed";

export const WEBRTC_UNAVAILABLE = "webrtc_unavailable";

/** This device's web view cannot run WebRTC calls. Not a network fault: retrying never helps. */
export class WebRtcUnavailableError extends Error {
  readonly reason = WEBRTC_UNAVAILABLE;
  constructor(options?: { cause?: unknown }) {
    super(WEBRTC_UNAVAILABLE, options);
    this.name = "WebRtcUnavailableError";
  }
}

/** True for WebRtcUnavailableError and for daily-js's own "WebRTC not supported or suppressed" throw. */
export function isWebRtcUnavailable(err: unknown): boolean {
  if (err instanceof WebRtcUnavailableError) return true;
  let message: unknown;
  try {
    message = typeof err === "string" ? err : (err as { message?: unknown } | null)?.message;
  } catch {
    return false;
  }
  return typeof message === "string" && message.includes(DAILY_WEBRTC_UNSUPPORTED_MESSAGE);
}

/** Where the condition was met, for the report. Fixed words only. */
export type WebRtcUnavailableStage = "start" | "ring" | "answer" | "prewarm" | "setup" | "live" | "prebuilt";

/**
 * DirectCallFrame's backstop: a call that is already up (the frame only mounts for an answered / connected call)
 * whose device turned out unable to run it is ended on the server ONCE, so the other side sees it end instead of
 * waiting on "Connecting...". Only for the "unsupported" error, only with a call id, and never twice for one call.
 */
export function shouldEndCallForUnsupported(
  joinError: string | null,
  callId: string | undefined,
  alreadyEndedFor: string | null,
): callId is string {
  return joinError === "unsupported" && typeof callId === "string" && callId !== "" && alreadyEndedFor !== callId;
}

/**
 * Report context: fixed words and booleans only. Never a name, id, room URL or token. `platform` is whatever
 * Capacitor says, reduced to ios / android / web / other.
 */
export function webRtcUnavailableContext(
  stage: WebRtcUnavailableStage,
  inputs: WebRtcSupportInputs | null,
  native: { isNative: boolean; platform: string },
): Record<string, string | boolean> {
  const platform = native.platform === "ios" || native.platform === "android" || native.platform === "web"
    ? native.platform
    : "other";
  return {
    stage,
    getUserMedia: inputs ? typeofWord(inputs.getUserMedia) : "other",
    mediaStreamTrack: inputs ? typeofWord(inputs.mediaStreamTrack) : "other",
    rtcPeerConnection: inputs ? typeofWord(inputs.rtcPeerConnection) : "other",
    isSecureContext: inputs?.isSecureContext === undefined ? "unknown" : inputs.isSecureContext ? "true" : "false",
    native: native.isNative === true,
    platform,
  };
}
