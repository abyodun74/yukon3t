"use client";

import { Capacitor } from "@capacitor/core";
import { captureNotice, recordBreadcrumb } from "@/lib/error-tracking";
import { capturePostHogEvent } from "@/lib/posthog-client";
import {
  WEBRTC_UNAVAILABLE,
  readWebRtcSupportInputs,
  webRtcUnavailableContext,
  type WebRtcUnavailableStage,
} from "@/lib/webrtc-support";

const reported = new Set<WebRtcUnavailableStage>();

/**
 * Records that this device can't run calls: a Sentry breadcrumb, one info-level Sentry message and one PostHog
 * `call_webrtc_unavailable` event per stage per page load. Fixed words and booleans only (webRtcUnavailableContext):
 * never a name, id, room URL or token. An expected condition, so never captureError. Never throws.
 */
export function reportWebRtcUnavailable(stage: WebRtcUnavailableStage) {
  try {
    let native = { isNative: false, platform: "other" };
    try {
      native = { isNative: Capacitor.isNativePlatform(), platform: Capacitor.getPlatform() };
    } catch {
      // Keep the defaults.
    }
    const context = webRtcUnavailableContext(stage, readWebRtcSupportInputs(), native);
    void recordBreadcrumb("call", WEBRTC_UNAVAILABLE, context);
    if (reported.has(stage)) return;
    reported.add(stage);
    void captureNotice("Calls unavailable: WebRTC missing in this web view", context, ["webrtc-unavailable", stage]);
    capturePostHogEvent("call_webrtc_unavailable", context);
  } catch {
    // Reporting must never change what the user sees.
  }
}
