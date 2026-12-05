"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { DailyBrowserInfo, DailyCall, DailyEventObjectNonFatalError, DailyInputSettings } from "@daily-co/daily-js";
import { Capacitor } from "@capacitor/core";
import {
  callBackgroundFailure,
  callBackgroundInputSettings,
  callBackgroundSupport,
  effectiveCallBackground,
  idFromProcessor,
  isLowPowerDevice,
  processorMatches,
  readStoredCallBackground,
  writeStoredCallBackground,
  type CallBackgroundId,
  type CallBackgroundSupport,
  type CallRenderer,
  type CustomBackgroundState,
} from "@/lib/call-background";
import { renderCallBackgroundImage } from "@/lib/call-background-image";
import type { CustomImageRefusal } from "@/lib/call-background-custom";
import { customBackgroundPreviewUrl, processCustomBackgroundFile } from "@/lib/call-background-custom-image";
import {
  clearCallBackgroundFromDevice,
  deleteCustomBackground,
  loadCustomBackground,
  saveCustomBackground,
} from "@/lib/call-background-custom-store";

/**
 * The browser half of call backgrounds (rules in call-background.ts): the choice kept per user on this device, the
 * support check, and applying it to a Daily call's OWN camera input. Every storage access and every Daily call is
 * guarded: a background that fails is turned off with a message and never ends or breaks the call. "Your photo" is
 * read from IndexedDB once per user per page (call-background-custom-store.ts) and kept here in memory, so join()
 * can carry it synchronously; the picked file is processed in this page and never sent anywhere.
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

// ---- "Your photo": the processed JPEG, in memory once read from this device ----

// No entry = not read yet; null = none kept on this device.
const customImages = new Map<string, ArrayBuffer | null>();
const customLoads = new Map<string, Promise<ArrayBuffer | null>>();

function notify() {
  listeners.forEach((listener) => listener());
}

export function customBackgroundState(userId: string | null): CustomBackgroundState {
  if (!userId) return "absent";
  const image = customImages.get(userId);
  return image === undefined ? "unknown" : image ? "present" : "absent";
}

/** Reads this user's photo from IndexedDB once per page; later calls get the copy in memory. Never rejects. */
export function loadCustomBackgroundOnce(userId: string | null): Promise<ArrayBuffer | null> {
  if (!userId) return Promise.resolve(null);
  const known = customImages.get(userId);
  if (known !== undefined) return Promise.resolve(known);
  const pending = customLoads.get(userId);
  if (pending) return pending;
  const load = loadCustomBackground(userId)
    .catch(() => null)
    .then((image) => {
      customLoads.delete(userId);
      // A photo picked (or removed) while this read was running wins.
      if (!customImages.has(userId)) {
        customImages.set(userId, image);
        notify();
      }
      return customImages.get(userId) ?? null;
    });
  customLoads.set(userId, load);
  return load;
}

/** Sets (null: removes) this user's photo for this page; the caller keeps the device copy in step. */
function setCustomImage(userId: string, image: ArrayBuffer | null) {
  customImages.set(userId, image);
  notify();
}

function useCustomBackgroundImage(userId: string | null): ArrayBuffer | null | undefined {
  return useSyncExternalStore(
    subscribe,
    () => (userId ? customImages.get(userId) : null),
    () => undefined,
  );
}

/**
 * Sign-out (sign-out-client.ts): this user's choice and photo leave this page's memory, localStorage and IndexedDB.
 * Never throws; bounded by the IndexedDB time cap.
 */
export async function forgetCallBackgroundForUser(userId: string | null | undefined) {
  if (!userId) return;
  memory.delete(userId);
  customImages.delete(userId);
  customLoads.delete(userId);
  notify();
  await clearCallBackgroundFromDevice(userId).catch(() => {});
}

/** The picture bytes Daily needs for a choice (a fresh copy each time), or null when there are none (yet). */
function backgroundImageFor(userId: string | null, id: CallBackgroundId): ArrayBuffer | null {
  if (id === "custom") {
    const image = userId ? customImages.get(userId) : null;
    return image ? image.slice(0) : null;
  }
  return id.startsWith("image-") ? renderCallBackgroundImage(id) : null;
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
  const id = effectiveCallBackground(getCallBackgroundChoice(userId), customBackgroundState(userId));
  if (id === "none") return undefined;
  // "Your photo" not read from the device yet: join without it; the joined-meeting check puts it on.
  return callBackgroundInputSettings(id, backgroundImageFor(userId, id)) ?? undefined;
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
  const storedChoice = useCallBackgroundChoice(userId);
  const customImage = useCustomBackgroundImage(userId);
  const customState: CustomBackgroundState =
    !userId ? "absent" : customImage === undefined ? "unknown" : customImage ? "present" : "absent";
  const stored = effectiveCallBackground(storedChoice, customState);
  const [status, setStatus] = useState<CallBackgroundStatus>("idle");
  const [photoStatus, setPhotoStatus] = useState<"idle" | "processing">("idle");
  const [photoError, setPhotoError] = useState<CustomImageRefusal | null>(null);
  const [photoNotSaved, setPhotoNotSaved] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  // A change made in the call provider's own menu, shown until the next pick here.
  const [external, setExternal] = useState<CallBackgroundId | null>(null);
  const applyingRef = useRef(false);
  const storedRef = useRef(stored);
  useEffect(() => {
    storedRef.current = stored;
  });

  // Read the photo from this device as soon as the picker exists (before join, on the Collab page's card too).
  useEffect(() => {
    if (enabled && userId) void loadCustomBackgroundOnce(userId);
  }, [enabled, userId]);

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
      if (id === "custom") await loadCustomBackgroundOnce(userId);
      const settings = callBackgroundInputSettings(id, backgroundImageFor(userId, id));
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
    [call, enabled, fail, userId],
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
    let want = storedRef.current;
    if (want === "custom") {
      // Still being read from the device: wait for it, and use None if there turns out to be none.
      const image = await loadCustomBackgroundOnce(userId);
      if (!image) want = "none";
    }
    if (!processorMatches(current, want)) await apply(want);
  }, [apply, call, enabled, userId]);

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
      setPhotoError(null);
      setCallBackgroundChoice(userId, id);
      storedRef.current = id;
      void apply(id);
    },
    [apply, userId],
  );

  /**
   * A file picked from this computer: processed in this page (never uploaded), kept on this device in place of any
   * earlier photo, then chosen. A refusal leaves the current choice and photo exactly as they were.
   */
  const pickPhoto = useCallback(
    async (file: File | null | undefined) => {
      if (!file || !userId) return;
      setPhotoError(null);
      setPhotoNotSaved(false);
      setPhotoStatus("processing");
      const result = await processCustomBackgroundFile(file);
      if (!result.ok) {
        setPhotoStatus("idle");
        setPhotoError(result.reason);
        return;
      }
      setCustomImage(userId, result.jpeg);
      const kept = await saveCustomBackground(userId, result.jpeg);
      setPhotoStatus("idle");
      choose("custom");
      setPhotoNotSaved(!kept);
    },
    [choose, userId],
  );

  /** Deletes the photo from this page and this device; if it was in use, the background goes back to None. */
  const removePhoto = useCallback(async () => {
    if (!userId) return;
    setPhotoError(null);
    setPhotoNotSaved(false);
    const wasInUse = getCallBackgroundChoice(userId) === "custom";
    setCustomImage(userId, null);
    if (wasInUse) choose("none");
    await deleteCustomBackground(userId);
  }, [choose, userId]);

  const customPreview = useMemo(() => {
    if (!customImage) return null;
    try {
      return customBackgroundPreviewUrl(customImage);
    } catch {
      return null;
    }
  }, [customImage]);

  return {
    selected: external ?? stored,
    choose,
    status,
    cameraOff: Boolean(call) && cameraOff,
    hasCustom: customState === "present",
    customPreview,
    pickPhoto,
    removePhoto,
    photoStatus,
    photoError,
    photoNotSaved,
  };
}
