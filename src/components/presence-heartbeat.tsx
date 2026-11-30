"use client";

import { useEffect } from "react";
import { pingPresence } from "@/app/actions/presence";
import { HEARTBEAT_INTERVAL_MS } from "@/lib/presence";
import { noteStaleActionError } from "@/lib/stale-build-client";

/**
 * Mounted app-wide (layout.tsx) for signed-in users. Client-only effect, not
 * a server-rendered mutation — see SECURITY.md's "real bug found and fixed"
 * note on read-receipts for why a page that can be a `<Link>` prefetch
 * target must never mutate on its server-rendered path.
 */
/** The device's time zone, for birthday reminders at the person's local midnight (pingPresence). */
function deviceTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

export function PresenceHeartbeat() {
  useEffect(() => {
    const ping = () => {
      if (document.visibilityState === "visible") {
        // A failed beat is otherwise ignored (the next one is 45s away). The one failure that matters is this page
        // being a build behind (its Server Actions no longer exist after a deploy): that starts the usual guarded
        // reload, or the "New version available" banner when something on the page holds the reload back.
        pingPresence(deviceTimeZone()).catch(noteStaleActionError);
      }
    };

    ping();
    const id = setInterval(ping, HEARTBEAT_INTERVAL_MS);
    document.addEventListener("visibilitychange", ping);

    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", ping);
    };
  }, []);

  return null;
}
