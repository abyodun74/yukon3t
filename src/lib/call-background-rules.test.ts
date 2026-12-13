import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { callsEn } from "@/lib/i18n/en/calls";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";
import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";
import {
  BATTERY_PROMPT_MIN_CALL_MS,
  callNotificationText,
  sessionUsesMic,
  shouldHangUpFromNotification,
  shouldOfferBatteryPrompt,
} from "@/lib/call-background-rules";

describe("shouldHangUpFromNotification", () => {
  it("ends only the session the notification belongs to", () => {
    expect(shouldHangUpFromNotification("call:a", "call:a")).toBe(true);
    expect(shouldHangUpFromNotification("call:a", "call:b")).toBe(false);
  });
  it("does nothing without a session or without a key", () => {
    expect(shouldHangUpFromNotification(null, "call:a")).toBe(false);
    expect(shouldHangUpFromNotification("call:a", null)).toBe(false);
    expect(shouldHangUpFromNotification("call:a", "")).toBe(false);
    expect(shouldHangUpFromNotification(undefined, undefined)).toBe(false);
  });
});

describe("shouldOfferBatteryPrompt", () => {
  const base = { platform: "android", alreadyAsked: false, ignoringOptimizations: false, callDurationMs: 60_000 };
  it("offers it once on Android after a real call when the app is not exempt", () => {
    expect(shouldOfferBatteryPrompt(base)).toBe(true);
  });
  it("never nags: not after it was asked, not when exempt or unknown, not after a non-call", () => {
    expect(shouldOfferBatteryPrompt({ ...base, alreadyAsked: true })).toBe(false);
    expect(shouldOfferBatteryPrompt({ ...base, ignoringOptimizations: true })).toBe(false);
    expect(shouldOfferBatteryPrompt({ ...base, ignoringOptimizations: null })).toBe(false);
    expect(shouldOfferBatteryPrompt({ ...base, callDurationMs: BATTERY_PROMPT_MIN_CALL_MS - 1 })).toBe(false);
  });
  it("is Android only", () => {
    expect(shouldOfferBatteryPrompt({ ...base, platform: "ios" })).toBe(false);
    expect(shouldOfferBatteryPrompt({ ...base, platform: "web" })).toBe(false);
  });
});

describe("sessionUsesMic", () => {
  it("is true for 1:1 calls and Collab sessions", () => {
    expect(sessionUsesMic({ renderer: "direct", type: "AUDIO" })).toBe(true);
    expect(sessionUsesMic({ renderer: "prebuilt", type: "VIDEO" })).toBe(true);
    expect(sessionUsesMic({ type: "AUDIO" })).toBe(true);
  });
  it("is true for a live host and false for a pure live viewer", () => {
    expect(sessionUsesMic({ renderer: "custom", type: "VIDEO", isHost: true })).toBe(true);
    expect(sessionUsesMic({ renderer: "custom", type: "VIDEO", isHost: false })).toBe(false);
    expect(sessionUsesMic({ renderer: "custom", type: "VIDEO" })).toBe(false);
  });
  it("lets the live room say a viewer now speaks (or stopped)", () => {
    expect(sessionUsesMic({ renderer: "custom", type: "VIDEO", isHost: false, usesMic: true })).toBe(true);
    expect(sessionUsesMic({ renderer: "custom", type: "VIDEO", isHost: true, usesMic: false })).toBe(false);
  });
});

describe("callNotificationText", () => {
  it("words a call as a call and a stream as a stream, from the dictionary", () => {
    const call = callNotificationText({ renderer: "direct", type: "AUDIO" }, callsEn);
    expect(call.title).toBe(callsEn.notification.callInProgress);
    expect(call.action).toBe(callsEn.frame.hangUp);
    const video = callNotificationText({ renderer: "direct", type: "VIDEO" }, callsEn);
    expect(video.title).toBe(callsEn.notification.videoCallInProgress);
    const viewer = callNotificationText({ renderer: "custom", type: "VIDEO", isHost: false }, callsEn);
    expect(viewer.title).toBe(callsEn.notification.streamInProgress);
    expect(viewer.action).toBe(callsEn.frame.leave);
    expect(viewer.endedTitle).toBe(callsEn.notification.endedStreamTitle);
    const host = callNotificationText({ renderer: "custom", type: "VIDEO", isHost: true }, callsEn);
    expect(host.action).toBe(callsEn.frame.hangUp);
  });
  it("exists in every language", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const text = callNotificationText({ renderer: "direct", type: "AUDIO" }, DICTIONARIES[locale].calls);
      for (const value of Object.values(text)) expect(value.trim().length, locale).toBeGreaterThan(0);
    }
  });
});

// Source guards: the pieces that keep a call alive in the background stay wired (no device needed to notice a revert).
describe("background call wiring (source guards)", () => {
  const manifest = readFileSync("android/app/src/main/AndroidManifest.xml", "utf8").replace(/<!--[\s\S]*?-->/g, "");
  const service = readFileSync("android/app/src/main/java/com/yukon3t/app/CallForegroundService.java", "utf8");
  const session = readFileSync("src/lib/call-session.tsx", "utf8");
  const direct = readFileSync("src/components/direct-call-frame.tsx", "utf8");

  it("the call service declares phoneCall and microphone, with the permission", () => {
    expect(manifest).toMatch(/android:foregroundServiceType="phoneCall\|microphone"/);
    expect(manifest).toContain("android.permission.FOREGROUND_SERVICE_MICROPHONE");
    expect(manifest).toContain("android.permission.WAKE_LOCK");
  });
  it("the service has Hang up, task-removed handling and audio/wake-lock handling", () => {
    expect(service).toContain('"Hang up"');
    expect(service).toContain("onTaskRemoved");
    expect(service).toContain("lifecycle.beginActive(usesMic)");
    expect(service).toContain("lifecycle.end()");
    expect(service).toContain("ActiveCallPolicy.typeAttempts");
  });
  it("the usesMic flag and the translated labels reach the native service", () => {
    const plugin = readFileSync("android/app/src/main/java/com/yukon3t/app/CallForegroundPlugin.java", "utf8");
    const native = readFileSync("src/lib/call-foreground-native.ts", "utf8");
    expect(plugin).toContain('call.getBoolean("usesMic", true)');
    expect(plugin).toContain('call.getObject("labels")');
    expect(native).toContain("usesMic");
    expect(session).toContain("sessionUsesMic(next)");
    expect(readFileSync("src/components/live-stream-room.tsx", "utf8")).toContain('usesMic: isHost || role !== "VIEWER"');
  });
  it("a finishing Activity ends the call it carried", () => {
    const main = readFileSync("android/app/src/main/java/com/yukon3t/app/MainActivity.java", "utf8");
    expect(main).toMatch(/isFinishing\(\) && CallForegroundService\.isActiveCallUp\(\)/);
  });
  it("the session hangs up from the notification through its own hangUp, keyed to the session", () => {
    expect(session).toContain("onHangUpFromNotification");
    expect(session).toContain("shouldHangUpFromNotification");
  });
  it("a call's audio is never muted or stopped when the page is hidden", () => {
    const start = direct.indexOf("function handleVisibilityChange");
    const end = direct.indexOf("function applyDevices");
    const body = direct.slice(start, end);
    expect(body).not.toMatch(/setLocalAudio|setOutputDevice|\.mute\(/);
  });
});
