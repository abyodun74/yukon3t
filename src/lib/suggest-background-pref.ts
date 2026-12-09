"use client";

import { useSyncExternalStore } from "react";

/*
 * Settings -> "Suggest colored backgrounds for text posts": a per-device preference (localStorage, like the feed sound
 * and gift sound preferences; it never reaches the server). Default ON. Off = the Feed and Story composers neither
 * suggest nor auto-apply a background. Every storage access is guarded: storage can be unavailable (private mode, a
 * blocked WebView, quota) and that must never break a composer.
 */

export const SUGGEST_BACKGROUND_STORAGE_KEY = "yukon3t:suggestPostBackgrounds";

/** Stored "0" is off; absent, "1" or anything else is on (the default). */
export function parseSuggestBackgroundPref(raw: string | null): boolean {
  return raw !== "0";
}

let current: boolean | null = null;
const listeners = new Set<() => void>();

export function readSuggestBackgroundPref(): boolean {
  if (current !== null) return current;
  let raw: string | null = null;
  try {
    raw = typeof window === "undefined" ? null : window.localStorage.getItem(SUGGEST_BACKGROUND_STORAGE_KEY);
  } catch {
    raw = null;
  }
  current = parseSuggestBackgroundPref(raw);
  return current;
}

export function setSuggestBackgroundPref(next: boolean) {
  if (typeof window === "undefined") return;
  current = next;
  try {
    window.localStorage.setItem(SUGGEST_BACKGROUND_STORAGE_KEY, next ? "1" : "0");
  } catch {
    // Not remembered on this device; the in-memory value still applies until the page reloads.
  }
  listeners.forEach((listener) => listener());
}

// Another tab (or window) changing the switch: seen here through the `storage` event, attached only while something is
// subscribed and removed with the last subscriber.
function onStorage(event: StorageEvent) {
  if (event.key !== null && event.key !== SUGGEST_BACKGROUND_STORAGE_KEY) return;
  current = parseSuggestBackgroundPref(event.key === null ? null : event.newValue);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  if (listeners.size === 0 && typeof window !== "undefined") window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

/** Test hook: the same handler the browser calls for a `storage` event. */
export const handleSuggestBackgroundStorageEvent = onStorage;
export { subscribe as subscribeSuggestBackgroundPref };

/** Whether suggestions are on for this device (on for the server render and before hydration, the default). */
export function useSuggestBackgroundPref(): boolean {
  return useSyncExternalStore(subscribe, readSuggestBackgroundPref, () => true);
}
