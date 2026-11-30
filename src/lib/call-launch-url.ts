/**
 * Android: the incoming-call notification's Accept / Decline / Message open MainActivity with
 * `yukon3t://call?callId=…&action=…`. When that tap cold-started the app, the page reads it through
 * `App.getLaunchUrl()`, which keeps returning that same start intent for the Activity's whole life: every later page
 * load (a stale-build reload, an error-boundary reload) would read the old Accept again. The URL carries only the call
 * id and the action, so a re-invite into the same group call (same call id) would then be answered without a tap.
 *
 * So a launch URL is acted on once per app session: claimed in sessionStorage (survives a reload, gone with the
 * process). If sessionStorage can't be read and written, "once" can't be guaranteed, so the launch URL is not acted on
 * at all: the ring is shown and the user taps in the app (never an answer without a tap). A tap delivered while the app
 * is already running arrives as `appUrlOpen`, which is always a new tap and is not claimed here.
 */

export const HANDLED_CALL_LAUNCH_URL_KEY = "yukon3t:handled-call-launch-url";

type ClaimStorage = Pick<Storage, "getItem" | "setItem">;

/** True only the first time this launch URL is seen in this app session, and only if that can be remembered. */
export function claimCallLaunchUrl(url: string, storage: ClaimStorage | null = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    if (storage.getItem(HANDLED_CALL_LAUNCH_URL_KEY) === url) return false;
    storage.setItem(HANDLED_CALL_LAUNCH_URL_KEY, url);
    // Read back: a storage that silently drops writes can't remember the claim either.
    return storage.getItem(HANDLED_CALL_LAUNCH_URL_KEY) === url;
  } catch {
    return false;
  }
}

function defaultStorage(): ClaimStorage | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}
