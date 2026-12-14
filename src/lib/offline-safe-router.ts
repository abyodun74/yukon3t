// Router calls a composer makes when a post is done (posted, or saved to the offline outbox), made safe for offline.
//
// Why: Next's router.refresh() / push() / replace() fetch the target's RSC payload. When that fetch fails (offline),
// Next logs "Failed to fetch RSC payload for <url>. Falling back to browser navigation." and does a HARD navigation
// (fetch-server-response.ts returns the URL as an MPA navigation). Offline, that document load fails too, the service
// worker answers with /offline.html (public/sw.js), and the app is replaced: the JS context dies, together with
// anything still running, such as the outbox handing a just-saved post to the native background uploader
// (post-outbox-native.ts stages the file in chunks, then enqueues). Seen on a real Android phone in airplane mode:
// the Story composer's router.refresh() after an offline Share killed the hand-off after its first chunk.
//
// So offline these do nothing and say so (false): the post is in the outbox and its tray shows it; there is nothing
// new on the server to show anyway. Online they behave exactly like the plain router call. "Offline" is the same
// notion the composers use to decide to queue (isDeviceOffline, navigator.onLine === false).

import { isDeviceOffline } from "@/lib/post-outbox-client";

type Offline = () => boolean;

/** router.refresh(), unless the device is offline. Returns whether it refreshed. */
export function refreshUnlessOffline(router: { refresh(): void }, offline: Offline = isDeviceOffline): boolean {
  if (offline()) return false;
  router.refresh();
  return true;
}

/** router.push(href), unless the device is offline. Returns whether it navigated. */
export function pushUnlessOffline(router: { push(href: string): void }, href: string, offline: Offline = isDeviceOffline): boolean {
  if (offline()) return false;
  router.push(href);
  return true;
}

/** router.replace(href), unless the device is offline. Returns whether it navigated. */
export function replaceUnlessOffline(
  router: { replace(href: string): void },
  href: string,
  offline: Offline = isDeviceOffline,
): boolean {
  if (offline()) return false;
  router.replace(href);
  return true;
}
