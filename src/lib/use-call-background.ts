"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { DailyBrowserInfo, DailyCall, DailyEventObjectNonFatalError, DailyInputSettings } from "@daily-co/daily-js";
import { Capacitor } from "@capacitor/core";
import {
  callBackgroundFailure,
  callBackgroundInputSettings,
  callBackgroundSupport,
  idFromProcessor,
  isLowPowerDevice,
  processorMatches,
  readStoredCallBackground,
  writeStoredCallBackground,
  type CallBackgroundId,
  type CallBackgroundSupport,
  type CallRenderer,
} from "@/lib/call-background";
import { renderCallBackgroundImage } from "@/lib/call-background-image";

/**
 * The browser half of call backgrounds (rules in call-background.ts): the choice kept per user on this device, the
 * support check, and applying it to a Daily call's OWN camera input. Every storage access and every Daily call is
 * guarded: a background that fails is turned off with a message and never ends or breaks the call.
 */

// ---- The stored choice, shared by the pre-join card and the in-call picker ----

const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

// Kept in memory as well, so a choice applies for this page even where the device won't store it.
const memory = new Map<string, CallBackgroundId>();

export function getCallBackgroundChoice(userId: string | null): CallBackgroundId {
  if (!userId) return "none";
  return memory.get(userId) ?? readStoredCallBackground(storage(), userId);
}

export function setCallBackgroundChoice(userId: string | null, id: CallBackgroundId) {
  if (!userId) return;
  memory.set(userId, id);
  writeStoredCallBackground(storage(), userId, id);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useCallBackgroundChoice(userId: string | null): CallBackgroundId {
  return useSyncExternalStore(
    subscribe,
    () => getCallBackgroundChoice(userId),
    () => "none",
  );
}

/** For `join({ inputSettings })`: the stored choice, so the very first frame sent already has it. Undefined = none. */
export function initialCallBackgroundSettings(
  userId: string | null,
  browser: Pick<DailyBrowserInfo, "supportsVideoProcessing"> | null,
  renderer: CallRenderer,
): DailyInputSettings | undefined {
  const support = callBackgroundSupport({
    renderer,
    isNativeApp: isNativeApp(),
    dailySupportsVideoProcessing: browser?.supportsVideoProcessing ?? null,
  });
  if (support !== "supported") return undefined;
  const id = getCallBackgroundChoice(userId);
  if (id === "none") return undefined;
  return callBackgroundInputSettings(id, id.startsWith("image-") ? renderCallBackgroundImage(id) : null) ?? undefined;
}

function isNativeApp() {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

// ---- Support ----

/** null until known (daily-js is loaded on demand); the picker shows nothing until then. */
export function useCallBackgroundSupport(renderer: CallRenderer): { support: CallBackgroundSupport | null; lowPower: boolean } {
  const [support, setSupport] = useState<CallBackgroundSupport | null>(null);
  const [lowPower, setLowPower] = useState(false);
  useEffect(() => {
    let cancelled = false;
    import("@daily-co/daily-js")
      .then(({ default: DailyIframe }) => {
        let processing: boolean | null = null;
        try {
          processing = DailyIframe.supportedBrowser().supportsVideoProcessing;
        } catch {
          processing = null;
        }
        if (cancelled) return;
        setSupport(callBackgroundSupport({ renderer, isNativeApp: isNativeApp(), dailySupportsVideoProcessing: processing }));
        const nav = navigator as Navigator & { deviceMemory?: number };
        setLowPower(isLowPowerDevice({ hardwareConcurrency: nav.hardwareConcurrency, deviceMemory: nav.deviceMemory }));
      })
      .catch(() => {
        if (!cancelled) setSupport("unsupported_browser");
      });
    return () => {
      cancelled = true;
    };
  }, [renderer]);
  return { support, lowPower };
}

// ---- Applying it to a call ----

export type CallBackgroundStatus = "idle" | "applying" | "failed";

/** A first switch-on downloads the effect from Daily; a slow line can take a while, so this only stops the spinner. */
const APPLY_WAIT_MS = 30_000;

function isJoined(call: DailyCall) {
  try {
    return call.meetingState() === "joined-meeting";
  } catch {
    return false;
  }
}

function localVideoOn(call: DailyCall) {
  try {
    return Boolean(call.participants().local?.video);
  } catch {
    return false;
  }
}

/**
 * `call`: the session's Daily instance (null before joining: the choice is only stored then, and `join()` carries it,
 * see initialCallBackgroundSettings). `enabled`: the support check said "supported".
 */
export function useCallBackground({
  call,
  userId,
  enabled,
}: {
  call: DailyCall | null;
  userId: string | null;
  enabled: boolean;
}) {
  const stored = useCallBackgroundChoice(userId);
  const [status, setStatus] = useState<CallBackgroundStatus>("idle");
  const [cameraOff, setCameraOff] = useState(false);
  // A change made in the call provider's own menu, shown until the next pick here.
  const [external, setExternal] = useState<CallBackgroundId | null>(null);
  const applyingRef = useRef(false);
  const storedRef = useRef(stored);
  useEffect(() => {
    storedRef.current = stored;
  });

  const fail = useCallback(() => {
    setCallBackgroundChoice(userId, "none");
    setExternal(null);
    setStatus("failed");
    if (call) {
      try {
        call.updateInputSettings({ video: { processor: { type: "none" } } }).catch(() => {});
      } catch {
        // The call may be gone; nothing to turn off then.
      }
    }
  }, [call, userId]);

  const apply = useCallback(
    async (id: CallBackgroundId) => {
      if (!call || !enabled || !isJoined(call)) return;
      // Camera off: kept and applied when it comes on (the participant-updated listener below).
      if (!localVideoOn(call)) {
        setCameraOff(true);
        return;
      }
      setCameraOff(false);
      const settings = callBackgroundInputSettings(id, id.startsWith("image-") ? renderCallBackgroundImage(id) : null);
      if (!settings) {
        fail();
        return;
      }
      applyingRef.current = true;
      setStatus("applying");
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        await Promise.race([
          call.updateInputSettings(settings),
          new Promise((resolve) => {
            timer = setTimeout(resolve, APPLY_WAIT_MS);
          }),
        ]);
        setStatus((s) => (s === "applying" ? "idle" : s));
      } catch {
        fail();
      } finally {
        if (timer) clearTimeout(timer);
        applyingRef.current = false;
      }
    },
    [call, enabled, fail],
  );

  /** Re-applies the stored choice when Daily's settings differ (joined, camera on, after a rejoin). */
  const ensure = useCallback(async () => {
    if (!call || !enabled || !isJoined(call) || applyingRef.current) return;
    if (!localVideoOn(call)) {
      setCameraOff(true);
      return;
    }
    setCameraOff(false);
    let current: DailyInputSettings | null = null;
    try {
      current = await call.getInputSettings();
    } catch {
      current = null;
    }
    if (!processorMatches(current, storedRef.current)) await apply(storedRef.current);
  }, [apply, call, enabled]);

  useEffect(() => {
    if (!call || !enabled) return;
    const onJoined = () => void ensure();
    let wasOn = localVideoOn(call);
    const onParticipant = (ev: { participant?: { local?: boolean; video?: boolean } }) => {
      if (!ev?.participant?.local) return;
      const on = Boolean(ev.participant.video);
      if (on && !wasOn) void ensure();
      if (!on) setCameraOff(true);
      wasOn = on;
    };
    const onError = (ev: DailyEventObjectNonFatalError) => {
      // Only while a background is on or being put on: an unrelated settings error must not touch the choice.
      if (callBackgroundFailure(ev?.type) && (applyingRef.current || storedRef.current !== "none")) fail();
    };
    const onSettings = (ev: { inputSettings?: DailyInputSettings }) => {
      if (applyingRef.current) return;
      const id = idFromProcessor(ev?.inputSettings?.video?.processor, storedRef.current);
      if (id && id !== storedRef.current) setExternal(id);
    };
    call.on("joined-meeting", onJoined);
    call.on("participant-updated", onParticipant);
    call.on("nonfatal-error", onError);
    call.on("input-settings-updated", onSettings);
    // Already joined when this mounted (the picker opened mid-call, a re-render): check once now.
    const first = setTimeout(() => void ensure(), 0);
    return () => {
      clearTimeout(first);
      call.off("joined-meeting", onJoined);
      call.off("participant-updated", onParticipant);
      call.off("nonfatal-error", onError);
      call.off("input-settings-updated", onSettings);
    };
  }, [call, enabled, ensure, fail]);

  const choose = useCallback(
    (id: CallBackgroundId) => {
      setExternal(null);
      setStatus("idle");
      setCallBackgroundChoice(userId, id);
      storedRef.current = id;
      void apply(id);
    },
    [apply, userId],
  );

  return { selected: external ?? stored, choose, status, cameraOff: Boolean(call) && cameraOff };
}
