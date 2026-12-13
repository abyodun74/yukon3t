"use client";

import { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Sheet } from "@/components/sheet";
import { useCallsText } from "@/components/calls-text";
import { useCallSession } from "@/lib/call-session";
import {
  batteryPromptAlreadyAsked,
  isIgnoringBatteryOptimizations,
  markBatteryPromptAsked,
  openBatteryOptimizationSettings,
} from "@/lib/call-foreground-native";
import { shouldOfferBatteryPrompt } from "@/lib/call-background-rules";

/**
 * One polite offer, right after a call ends, to let YuKon3t keep running in the background (Android only): the
 * active-call foreground service alone can still be frozen by an OEM battery manager mid-call. Shown at most once per
 * install ("Not now" counts as the answer), never during a call, and only when the app isn't already exempt. The
 * system dialog opens only after "Allow". Renders nothing anywhere else.
 */
export function CallBatteryPrompt() {
  const { session } = useCallSession();
  const { t: calls, locale, dir } = useCallsText();
  const t = calls.battery;
  const [open, setOpen] = useState(false);
  // When the current session started (null between calls), to tell a real call from a failed start.
  const startedAtRef = useRef<number | null>(null);
  const sessionKey = session?.key ?? null;

  useEffect(() => {
    if (sessionKey) {
      startedAtRef.current = Date.now();
      // A new call while the offer is up: the call comes first.
      setOpen(false);
      return;
    }
    const startedAt = startedAtRef.current;
    startedAtRef.current = null;
    if (startedAt === null) return;
    let cancelled = false;
    void (async () => {
      const platform = Capacitor.getPlatform();
      if (platform !== "android" || batteryPromptAlreadyAsked()) return;
      const ignoring = await isIgnoringBatteryOptimizations();
      if (cancelled) return;
      if (
        shouldOfferBatteryPrompt({
          platform,
          alreadyAsked: batteryPromptAlreadyAsked(),
          ignoringOptimizations: ignoring,
          callDurationMs: Date.now() - startedAt,
        })
      ) {
        setOpen(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sessionKey]);

  function answer(allow: boolean) {
    markBatteryPromptAsked();
    setOpen(false);
    if (allow) openBatteryOptimizationSettings();
  }

  return (
    <Sheet open={open} onClose={() => answer(false)} variant="bottom-sheet" responsive title={t.title} lang={locale} dir={dir}>
      <p className="text-sm text-foreground-soft">{t.body}</p>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={() => answer(false)} className="min-h-11 rounded-lg border border-line px-4 py-2 text-sm font-medium transition-transform hover:border-accent hover:text-accent active:scale-[0.97]">
          {t.notNow}
        </button>
        <button type="button" onClick={() => answer(true)} className="min-h-11 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white transition-transform active:scale-[0.97]">
          {t.allow}
        </button>
      </div>
    </Sheet>
  );
}
