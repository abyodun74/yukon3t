"use client";

import { useEffect } from "react";
import { nativeSessionEnded } from "@/lib/post-outbox-client";

/**
 * Rendered by the root layout when there is NO signed-in member. After a short settle time (a brief missing member during a
 * navigation or a server hiccup must not cancel background sends), it tells the native background uploader the session
 * ended: the last member's jobs, copied files and tokens are removed (post-outbox-client.ts nativeSessionEnded). It does
 * not depend on the outbox tray being mounted, so sign-out works however the page was left.
 */
export function NativeUploadSessionGuard() {
  useEffect(() => {
    const timer = window.setTimeout(() => void nativeSessionEnded(), 5000);
    return () => window.clearTimeout(timer);
  }, []);
  return null;
}
