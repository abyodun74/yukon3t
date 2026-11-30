/**
 * Pure decision logic for lib/stale-build-client.ts: a tab (or the native
 * app's WebView, which stays alive for days) opened before a deploy keeps the
 * old client runtime. The next lazily-loaded chunk it asks for no longer
 * exists (Netlify/Vercel deploys are atomic), and every Server Action id it
 * holds is unknown to the new build (ids are salted with a per-build key), so
 * the runtime throws. These helpers decide whether an error looks like that,
 * and whether reloading is actually warranted — the build-id comparison is
 * what separates a stale tab from a genuine bug that merely matches one of
 * these messages.
 */

export const STALE_BUILD_RELOAD_KEY = "yukon3t:stale-build-reload";
export const STALE_BUILD_RELOAD_COOLDOWN_MS = 30_000;
export const BUILD_CHECK_MIN_INTERVAL_MS = 60_000;
export const ERROR_BUILD_CHECK_MIN_INTERVAL_MS = 10_000;

const STALE_SERVER_ACTION_MESSAGE_PATTERNS = [
  // Next's client router (UnrecognizedActionError), when the server answers
  // an action call with its "action not found" header.
  /Server Action "[^"]*" was not found on the server/i,
  // The server-side wording of the same thing, for a form posted without JS.
  /Failed to find Server Action/i,
];

const STALE_BUILD_MESSAGE_PATTERNS = [
  /Loading chunk \S+ failed/i,
  /Loading CSS chunk/i,
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  // Safari/WKWebView's wording for the same dynamic-import failure.
  /Importing a module script failed/i,
  // Turbopack's runtime, when a chunk references a module the page's
  // already-loaded runtime has never heard of.
  /module factory is not available/i,
];

function errorParts(error: unknown) {
  const { name, message, stack } =
    typeof error === "string"
      ? { name: "", message: error, stack: "" }
      : (error as { name?: unknown; message?: unknown; stack?: unknown });
  return {
    name,
    msg: typeof message === "string" ? message : "",
    trace: typeof stack === "string" ? stack : "",
  };
}

/**
 * A Server Action id the serving build no longer has. Server Actions are
 * identified by a content hash baked into the JS bundle at build time, so a
 * tab open since before a deploy still holds the old id and its next action
 * call fails (confirmed live via Netlify function logs: this was the entire
 * cause of a burst of "couldn't reach the server" reports during a run of
 * back-to-back deploys). Retrying the call is pointless — the old id will
 * never be found — so callers that retry on ordinary network flakiness check
 * this first and show the "new version available" message instead.
 */
export function looksLikeStaleServerActionError(error: unknown): boolean {
  if (error == null) return false;
  const { name, msg } = errorParts(error);
  return name === "UnrecognizedActionError" || STALE_SERVER_ACTION_MESSAGE_PATTERNS.some((re) => re.test(msg));
}

export function looksLikeStaleBuildError(error: unknown): boolean {
  if (error == null) return false;
  if (looksLikeStaleServerActionError(error)) return true;
  const { name, msg, trace } = errorParts(error);

  if (name === "ChunkLoadError") return true;
  if (STALE_BUILD_MESSAGE_PATTERNS.some((re) => re.test(msg))) return true;
  // The webpack runtime's missing-module-factory case ("i[e] is not a
  // function") — far too generic on its own, so only when it's thrown from
  // Next's own bundled code rather than e.g. an inline or third-party script.
  return /is not a function/.test(msg) && trace.includes("/_next/static/");
}

export type ReloadRecord = { target: string; at: number };

export function parseReloadRecord(raw: string | null): ReloadRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ReloadRecord>;
    return typeof parsed.target === "string" && typeof parsed.at === "number"
      ? { target: parsed.target, at: parsed.at }
      : null;
  } catch {
    return null;
  }
}

export function shouldReloadForBuild({
  clientBuildId,
  serverBuildId,
  lastReload,
  now,
}: {
  clientBuildId: string | undefined;
  serverBuildId: string | null | undefined;
  lastReload: ReloadRecord | null;
  now: number;
}): boolean {
  if (!clientBuildId || !serverBuildId) return false;
  // Same build on both sides: the error is a real bug, not staleness.
  if (serverBuildId === clientBuildId) return false;
  if (lastReload) {
    // Already reloaded once for this exact build and it didn't help (e.g. a
    // CDN still handing out old HTML) — another reload would just loop.
    if (lastReload.target === serverBuildId) return false;
    if (now - lastReload.at < STALE_BUILD_RELOAD_COOLDOWN_MS) return false;
  }
  return true;
}

/**
 * At most one build-id request per interval: a minute for foreground checks,
 * and a shorter one for errors, so an error that keeps repeating can't make a
 * device hammer the route. An error boundary always gets its answer.
 */
export function isBuildCheckThrottled(trigger: ReloadTrigger, lastCheckAt: number | null, now: number): boolean {
  if (trigger !== "foreground" && trigger !== "error") return false;
  const minInterval = trigger === "foreground" ? BUILD_CHECK_MIN_INTERVAL_MS : ERROR_BUILD_CHECK_MIN_INTERVAL_MS;
  return lastCheckAt !== null && now - lastCheckAt < minInterval;
}

/**
 * What asked for the reload. "boundary" is an error boundary already on
 * screen — the page is broken, so there is nothing left on it to lose.
 * "hidden" is the page going to the background with a reload still owed.
 */
export type ReloadTrigger = "foreground" | "error" | "boundary" | "hidden";

export function isReloadSafe(
  trigger: ReloadTrigger,
  busy: { call: boolean; work: boolean; unsentText: boolean },
): boolean {
  // The call UI lives in the root layout and outlives a page-level error
  // boundary, so a reload would hang up even then.
  if (busy.call) return false;
  if (trigger === "boundary") return true;
  // Text someone has typed but not sent is gone after a reload — most
  // composers keep no draft — so it blocks every trigger but a crashed page,
  // focused or not, foreground or background. The reload is retried on a
  // later trigger, once the text has been sent or cleared.
  return !busy.work && !busy.unsentText;
}

// Things a reload would destroy, registered by whoever owns them. "work" is
// something in flight (an upload, a post or comment being sent, a recording
// still running): a reload is never offered over it. "media" is something
// added but not sent yet (a picked photo or video, a GIF, a recorded voice
// note, a chat's unsent shopping list): automatic reloads wait for it, and
// the "New version available" banner reloads over it only after the user
// confirmed the loss. A call is kept apart because it is the one thing that
// still matters once the page itself has crashed.
export type ReloadHold = "call" | "work" | "media";

const holds: Record<ReloadHold, number> = { call: 0, work: 0, media: 0 };
const holdListeners = new Set<() => void>();

/** Called whenever a hold is taken or released (the banner re-evaluates). */
export function subscribeReloadHolds(listener: () => void): () => void {
  holdListeners.add(listener);
  return () => {
    holdListeners.delete(listener);
  };
}

function notifyHolds() {
  for (const listener of holdListeners) {
    try {
      listener();
    } catch {
      // A listener's own failure never affects a hold.
    }
  }
}

/** Blocks stale-build reloads until the returned release function is called. */
export function holdReload(kind: ReloadHold): () => void {
  holds[kind]++;
  notifyHolds();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds[kind]--;
    notifyHolds();
  };
}

export function isReloadHeld(kind: ReloadHold): boolean {
  return holds[kind] > 0;
}

/**
 * What is on the page that a reload would touch, as the "New version
 * available" banner and the call recovery see it (stale-build-client.ts
 * gathers it from the holds above and the DOM).
 * - otherSession: a call, live stream, Collab or voice room, or the user's
 *   own outgoing ring. Never reloaded over, whatever the user taps.
 * - inFlight: an upload, a post or comment being sent, a recording running,
 *   the OS photo picker open. Never reloaded over either: it finishes first.
 * - media: added but not sent (see ReloadHold "media"). Reloaded over only
 *   after a confirmation that names the loss.
 * - unpreservedText: typed text the reload can't put back (a field without
 *   a draft key, a sensitive field, an edit form). Confirmation, like media.
 * - modalOpen: a sheet or dialog is open. The banner sits under it and waits.
 * Text the reload can put back (a composer's own saved draft, or the
 * sessionStorage stash in reload-draft-stash.ts) isn't listed: it is safe.
 */
export type PageInventory = {
  otherSession: boolean;
  inFlight: boolean;
  media: boolean;
  unpreservedText: boolean;
  modalOpen: boolean;
};

/**
 * The banner's state while a newer build is known but this page is still on
 * the old one. "afterSession": a call or live is going, say to reload after
 * it ends, no button (a tap must never end it). "afterUpload": something is
 * being sent, wait for it, no button. "hidden": no newer build, or a sheet is
 * open over the banner's place. "confirm": the tap first asks, naming what
 * would be lost. "tap": one tap reloads; typed drafts are put back.
 */
export type StaleBannerMode = "hidden" | "afterSession" | "afterUpload" | "confirm" | "tap";

export function staleBannerMode(pending: boolean, page: PageInventory): StaleBannerMode {
  if (!pending) return "hidden";
  if (page.otherSession) return "afterSession";
  if (page.modalOpen) return "hidden";
  if (page.inFlight) return "afterUpload";
  if (page.media || page.unpreservedText) return "confirm";
  return "tap";
}

/** What a "confirm" banner names as the loss. */
export type ReloadLoss = "media" | "text" | "both";

export function reloadLoss(page: PageInventory): ReloadLoss | null {
  if (page.media && page.unpreservedText) return "both";
  if (page.media) return "media";
  if (page.unpreservedText) return "text";
  return null;
}

/**
 * Whether a tap on the banner may reload now. `confirmed`: the user has
 * accepted the named loss. Sessions and things in flight are never reloaded
 * over, confirmed or not.
 */
export function bannerTapMayReload(page: PageInventory, confirmed: boolean): boolean {
  if (page.otherSession || page.inFlight || page.modalOpen) return false;
  if (page.media || page.unpreservedText) return confirmed;
  return true;
}

/**
 * Whether a stale page may reload by itself for a call (a ring it can't
 * fetch, an Accept it can't send): only when nothing would be lost or
 * interrupted. A call can't wait for a later trigger, so unlike the other
 * automatic reloads this one goes ahead over typed text the reload puts back
 * (it is stashed first), but never over a session, anything in flight,
 * unsent media, text it can't put back or an open sheet. Otherwise the
 * banner says calls can't connect, and the user decides.
 */
export function callMayReload(page: PageInventory): boolean {
  return !page.otherSession && !page.inFlight && !page.media && !page.unpreservedText && !page.modalOpen;
}
