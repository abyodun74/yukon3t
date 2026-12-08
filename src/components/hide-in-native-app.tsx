"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { Capacitor } from "@capacitor/core";

const subscribe = () => () => {};

/**
 * Renders its children everywhere EXCEPT inside the native iOS and Android apps (the Capacitor shell). Used for the web
 * coin store (buying coins with money): Apple's and Google's rules treat a purchase call to action inside an app
 * against their own billing, so the apps show nothing of it. Unlike HideInIosApp (ads: iOS only, Android unchanged)
 * this hides on BOTH. `hiddenOnServer` lets a server component that already guessed the user agent
 * (isLikelyNativeAppUserAgent in lib/ios-app.ts) skip painting it at all; the client platform check decides.
 */
export function HideInNativeApp({ children, hiddenOnServer = false }: { children: ReactNode; hiddenOnServer?: boolean }) {
  const inApp = useSyncExternalStore(subscribe, () => Capacitor.isNativePlatform(), () => hiddenOnServer);
  return inApp ? null : <>{children}</>;
}
