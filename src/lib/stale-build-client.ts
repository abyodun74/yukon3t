"use client";

import { useEffect, useRef, useState } from "react";
import { flushErrors } from "@/lib/error-tracking";
import {
  ERROR_RECOVERY_KEY,
  nextRecoveryAction,
  parseRecoveryRecord,
  type RecoveryRecord,
} from "@/lib/error-recovery";
import { isNativePickerActive } from "@/lib/native-picker-activity";
import { hasSendingOptimisticPost } from "@/lib/optimistic-posts-store";
import { pendingPushTap } from "@/lib/push-target";
import { staleReloadDestination } from "@/lib/app-resume";
import {
  STALE_BUILD_RELOAD_KEY,
  bannerTapMayReload,
  callMayReload,
  holdReload,
  isBuildCheckThrottled,
  isReloadHeld,
  isReloadSafe,
  looksLikeStaleServerActionError,
  parseReloadRecord,
  shouldReloadForBuild,
  type PageInventory,
  type ReloadHold,
  type ReloadRecord,
  type ReloadTrigger,
} from "@/lib/stale-build";
import { fieldVerdict, reloadDraftOwner, reloadDraftPath, saveReloadDrafts, type FieldTraits } from "@/lib/reload-draft-stash";
import { clearCallAcceptIntent, saveCallAcceptIntent, type CarriedCallAction } from "@/lib/stale-call-accept";
import { sessionSwitch } from "@/lib/session-switch-instance";

// The one place that asks the server which build it is on and reloads a
// client left behind by a deploy. Every entry point goes through
// reloadIfStale: the window error listener and foreground check
// (components/stale-build-reload.tsx), the native "resume" event
// (components/capacitor-bridge.tsx), both error boundaries and, through
// noteStaleActionError, pollers that otherwise swallow their failures (the
// presence heartbeat). On top of that: the "New version available" banner
// (reloadFromBanner, components/stale-update-banner.tsx) for when a reload is
// held back, and recoverStaleForCall for a ring or an Accept on a stale page
// (components/incoming-call-listener.tsx).

const NON_TEXT_INPUT_TYPES = new Set([
  "button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit",
]);
const BUILD_ID_TIMEOUT_MS = 8_000;
// How long an error boundary holds back its own screen for the check, so a
// stale client goes straight to the reload without flashing the error first.
const BOUNDARY_CHECK_GRACE_MS = 2_500;
// How long an automatic retry or reload gets before the error screen is shown anyway.
const RECOVERY_SETTLE_MS = 8_000;
const NOT_SETTLED = Symbol("not settled");

// How long a call waits for the build check before going ahead as if this page were current (fail open): the check
// runs beside the ring, or only after an Accept already failed, so it never holds up an answer that would work.
export const CALL_BUILD_CHECK_TIMEOUT_MS = 2_000;

const clientBuildId = process.env.APP_BUILD_ID;
let lastCheckAt: number | null = null;
let inFlight: Promise<string | null> | null = null;
// A newer server build we know about but couldn't reload for yet (a call, an
// upload, unsent text). Later triggers retry it without refetching. While it
// is set the "New version available" banner (stale-update-banner.tsx) shows.
let staleTarget: string | null = null;
// A reload has started: the page is going away, nothing more to show or do.
let reloading = false;
// A Server Action already failed with "not found on the server" (some features don't work until the reload), and
// whether one of them was a call's (the banner then says calls can't connect).
let actionsFailing = false;
let callsAffected = false;

export type StaleUpdateSnapshot = {
  pending: boolean;
  actionsFailing: boolean;
  callsAffected: boolean;
};

const IDLE_SNAPSHOT: StaleUpdateSnapshot = { pending: false, actionsFailing: false, callsAffected: false };
let snapshot: StaleUpdateSnapshot = IDLE_SNAPSHOT;
const listeners = new Set<() => void>();

function notify() {
  const pending = staleTarget !== null && !reloading;
  if (
    snapshot.pending !== pending ||
    snapshot.actionsFailing !== actionsFailing ||
    snapshot.callsAffected !== callsAffected
  ) {
    snapshot = { pending, actionsFailing, callsAffected };
    for (const listener of listeners) listener();
  }
}

export function subscribeStaleUpdate(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getStaleUpdateSnapshot(): StaleUpdateSnapshot {
  return snapshot;
}

export function getServerStaleUpdateSnapshot(): StaleUpdateSnapshot {
  return IDLE_SNAPSHOT;
}

function readReloadRecord(): ReloadRecord | null {
  try {
    return parseReloadRecord(sessionStorage.getItem(STALE_BUILD_RELOAD_KEY));
  } catch {
    return null;
  }
}

/**
 * Takes `serverBuildId` as the build to reload onto, unless the loop guard says a reload for it would be pointless
 * (already reloaded for that exact build, or one reload ago within the cooldown): then nothing is pending, so the
 * banner never offers a reload the guard would refuse. True when it is now the pending target.
 */
function adoptTarget(serverBuildId: string): boolean {
  const ok = shouldReloadForBuild({ clientBuildId, serverBuildId, lastReload: readReloadRecord(), now: Date.now() });
  staleTarget = ok ? serverBuildId : null;
  notify();
  return ok;
}

type TextScan = {
  // Some editable field holds text (what automatic reloads wait for, unchanged).
  any: boolean;
  // Text the reload can't put back (see reload-draft-stash.ts).
  unpreserved: boolean;
  // Text the reload puts back through the stash, by draft key.
  stash: Record<string, string>;
};

function fieldTraits(el: HTMLInputElement | HTMLTextAreaElement): FieldTraits {
  return {
    tag: el instanceof HTMLTextAreaElement ? "textarea" : "input",
    type: el instanceof HTMLInputElement ? el.type : undefined,
    autocomplete: el.getAttribute("autocomplete") ?? undefined,
    name: el.getAttribute("name") ?? undefined,
    inputMode: el.getAttribute("inputmode") ?? undefined,
  };
}

// Every editable text field on the page with something in it — focused or
// not, shown or not (a wizard's earlier step is still on the page, hidden).
// It can't tell typed text from a prefilled value (React keeps a controlled
// field's defaultValue equal to its value), so a prefilled edit form or a
// search box also counts; that only postpones an automatic reload to a later
// trigger (or makes the banner ask first), which is the safe way to be wrong.
function scanText(): TextScan {
  const scan: TextScan = { any: false, unpreserved: false, stash: {} };
  for (const el of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")) {
    if (el.disabled || el.readOnly || el.value === "") continue;
    if (!(el instanceof HTMLTextAreaElement) && NON_TEXT_INPUT_TYPES.has(el.type)) continue;
    scan.any = true;
    const key = el.getAttribute("data-reload-draft");
    const verdict = fieldVerdict(key, fieldTraits(el), el.value);
    if (verdict === "stash" && key) scan.stash[key] = el.value;
    else if (verdict === "unpreserved") scan.unpreserved = true;
  }
  for (const el of document.querySelectorAll<HTMLElement>('[contenteditable=""], [contenteditable="true"]')) {
    if ((el.textContent ?? "") !== "") {
      scan.any = true;
      scan.unpreserved = true;
    }
  }
  return scan;
}

function hasUnsentText(): boolean {
  return scanText().any;
}

function isModalOpen(): boolean {
  return document.querySelector('[aria-modal="true"]') !== null;
}

// A call, live stream, Collab, voice room or the user's own outgoing ring. The voice room registers here but holds no
// reload of its own, so this is also what keeps automatic reloads away from it.
function hasOtherSession(): boolean {
  return sessionSwitch.hasOngoingSession();
}

function hasWorkInProgress(): boolean {
  return (
    isReloadHeld("work") ||
    isReloadHeld("media") ||
    hasSendingOptimisticPost() ||
    // Coming back from the OS photo/camera picker looks exactly like coming
    // back to the app, and the composer waiting on that pick must survive.
    isNativePickerActive() ||
    // Every composer sheet, recorder, viewer and ringing dialog is one of
    // these (see sheet.tsx) — the user is in the middle of something.
    document.querySelector('[aria-modal="true"]') !== null
  );
}

async function fetchServerBuildId(): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BUILD_ID_TIMEOUT_MS);
  try {
    const res = await fetch("/api/build-id", { cache: "no-store", signal: controller.signal });
    if (!res.ok) return null;
    const { buildId } = (await res.json()) as { buildId?: unknown };
    return typeof buildId === "string" && buildId !== "" ? buildId : null;
  } catch {
    // Offline or the route itself failed — nothing to compare, leave it.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The reload itself, once the caller has decided it is safe: loop guard again, the typed drafts stashed
 * (reload-draft-stash.ts), the loop-guard record written, then off. False (nothing happened) when the guard refuses,
 * or when sessionStorage can't hold the record or the drafts: no record means no loop guard across the reload, and
 * drafts that couldn't be kept must not be reloaded over.
 */
function performReload(drafts: Record<string, string>): boolean {
  if (!staleTarget || reloading) return false;
  if (!shouldReloadForBuild({ clientBuildId, serverBuildId: staleTarget, lastReload: readReloadRecord(), now: Date.now() })) {
    // Forget it rather than give up for good: a later check asks again and
    // may find a build this one hasn't already reloaded for.
    staleTarget = null;
    notify();
    return false;
  }
  if (!saveReloadDrafts(reloadDraftOwner(), reloadDraftPath(window.location), drafts)) return false;
  // No record means no loop guard across the reload, so don't reload at all
  // if sessionStorage is unavailable (private mode, blocked storage).
  try {
    sessionStorage.setItem(STALE_BUILD_RELOAD_KEY, JSON.stringify({ target: staleTarget, at: Date.now() }));
  } catch {
    staleTarget = null;
    notify();
    return false;
  }
  reloading = true;
  notify();
  // The same page, URL and all (a return to the app never moves anyone to
  // Home, see lib/app-resume.ts), unless a push notification tapped just now
  // (lib/push-target.ts) is where the user asked to go: then that page rather
  // than the one the tap's own in-app navigation was about to leave, which the
  // reload would cut short.
  const destination = staleReloadDestination(pendingPushTap());
  if (destination.kind === "replace") window.location.replace(destination.path);
  else window.location.reload();
  return true;
}

function tryReload(trigger: ReloadTrigger): boolean {
  if (!staleTarget || reloading) return false;
  if (!shouldReloadForBuild({ clientBuildId, serverBuildId: staleTarget, lastReload: readReloadRecord(), now: Date.now() })) {
    staleTarget = null;
    notify();
    return false;
  }
  const busy = {
    call: isReloadHeld("call") || hasOtherSession(),
    work: hasWorkInProgress(),
    unsentText: hasUnsentText(),
  };
  // Blocked: the banner (still pending) tells the user, and a later trigger tries again.
  if (!isReloadSafe(trigger, busy)) return false;
  return performReload({});
}

/** What a reload would touch right now (see PageInventory in stale-build.ts). */
export function getStalePageInventory(): PageInventory & { drafts: Record<string, string> } {
  const text = scanText();
  // Drafts are only ever stashed for a signed-in user (reload-draft-stash.ts): without one they can't be put back. Nor
  // when the reload would land on another page (a notification tapped just now: staleReloadDestination), where the
  // composer they belong to isn't there.
  const canStash = reloadDraftOwner() !== null && staleReloadDestination(pendingPushTap()).kind !== "replace";
  const hasStashable = Object.keys(text.stash).length > 0;
  return {
    otherSession: hasOtherSession(),
    inFlight: isReloadHeld("work") || hasSendingOptimisticPost() || isNativePickerActive(),
    media: isReloadHeld("media"),
    unpreservedText: text.unpreserved || (hasStashable && !canStash),
    modalOpen: isModalOpen(),
    drafts: canStash ? text.stash : {},
  };
}

/**
 * The banner's tap. `confirmed`: the user accepted the loss the banner named. Sessions and anything in flight are
 * never reloaded over (bannerTapMayReload). True when the reload has started.
 */
export function reloadFromBanner(confirmed: boolean): boolean {
  if (!staleTarget || reloading) return false;
  const page = getStalePageInventory();
  if (!bannerTapMayReload(page, confirmed)) return false;
  return performReload(page.drafts);
}

/**
 * For a Server Action call whose failure is otherwise swallowed (the presence heartbeat and the like): an "action
 * not found on the server" error is this page being a build behind, so it starts the usual guarded reload
 * (reloadIfStale "error": every block still applies) and, if that is blocked, the banner says so. Anything else is
 * ignored, exactly as before. True when it was that error.
 */
export function noteStaleActionError(error: unknown, { callsAffected: calls = false } = {}): boolean {
  if (!looksLikeStaleServerActionError(error)) return false;
  if (!actionsFailing || (calls && !callsAffected)) {
    actionsFailing = true;
    if (calls) callsAffected = true;
    notify();
  }
  void reloadIfStale("error").catch(() => false);
  return true;
}

function sharedBuildIdFetch(): Promise<string | null> {
  lastCheckAt = Date.now();
  inFlight ??= fetchServerBuildId().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

export type CallBuildCheck = "stale" | "current" | "unknown";

/**
 * Whether this page is a build behind, answered within `timeoutMs`. "unknown" (offline, the route failed, too slow,
 * or the loop guard already reloaded for that build) means: carry on as if current. Fail open, so a slow or flapping
 * deploy never stands between someone and their call.
 */
export async function checkBuildForCall(timeoutMs = CALL_BUILD_CHECK_TIMEOUT_MS): Promise<CallBuildCheck> {
  if (reloading || staleTarget) return "stale";
  if (typeof navigator !== "undefined" && navigator.onLine === false) return "unknown";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  let serverBuildId: string | null;
  try {
    serverBuildId = await Promise.race([sharedBuildIdFetch(), timeout]);
  } catch {
    serverBuildId = null;
  } finally {
    clearTimeout(timer);
  }
  if (!serverBuildId) return "unknown";
  if (serverBuildId === clientBuildId) return "current";
  return adoptTarget(serverBuildId) ? "stale" : "unknown";
}

/**
 * Starts the build check when a call starts ringing, so an Accept that then fails already knows the answer. Never
 * waits on anything; at most one check per ERROR_BUILD_CHECK_MIN_INTERVAL_MS.
 */
export function primeBuildCheckForCall(): void {
  if (staleTarget || reloading) return;
  if (isBuildCheckThrottled("error", lastCheckAt, Date.now())) return;
  void checkBuildForCall().catch(() => "unknown");
}

export type CallRecovery = "reloading" | "blocked" | "skipped" | "current" | "unknown";

/**
 * A call met a page left behind by a deploy (stale-call-accept.ts has the whole story). If the build check (short,
 * fail open) confirms it, and nothing on the page would be lost or interrupted (callMayReload: no other session,
 * nothing in flight, no unsent media, no text the reload can't put back, no open sheet), the page reloads at once,
 * carrying `acceptCallId` across when the user had already accepted that call (or `carryAction` "decline": declined
 * it, so the new page sends that decline instead of ringing again). Otherwise nothing is reloaded and the
 * banner says calls can't connect until a reload, which the user can then choose.
 * - "reloading": the page is going away.
 * - "blocked": stale, but reloading now would cost the user something (or storage refused the intent).
 * - "skipped": stale, but `stillWanted` said the moment has passed (the user started answering meanwhile).
 * - "current" / "unknown": not known to be stale: carry on exactly as before.
 * `actionFailed`: a call's Server Action really failed this way (the banner then says calls can't connect).
 */
export async function recoverStaleForCall({
  userId,
  acceptCallId = null,
  carryAction = "accept",
  actionFailed,
  stillWanted,
  timeoutMs = CALL_BUILD_CHECK_TIMEOUT_MS,
}: {
  userId: string;
  acceptCallId?: string | null;
  carryAction?: CarriedCallAction;
  actionFailed: boolean;
  stillWanted?: () => boolean;
  timeoutMs?: number;
}): Promise<CallRecovery> {
  const verdict = await checkBuildForCall(timeoutMs);
  if (verdict !== "stale") return verdict;
  if (reloading) return "reloading";
  if (actionFailed && !(callsAffected && actionsFailing)) {
    callsAffected = true;
    actionsFailing = true;
    notify();
  }
  if (stillWanted && !stillWanted()) return "skipped";
  const page = getStalePageInventory();
  if (!callMayReload(page)) return "blocked";
  if (acceptCallId && !saveCallAcceptIntent(userId, acceptCallId, carryAction)) return "blocked";
  if (performReload(page.drafts)) return "reloading";
  if (acceptCallId) clearCallAcceptIntent();
  return "blocked";
}

/** Tests only: back to a fresh page's state. */
export function resetStaleBuildClientForTests() {
  lastCheckAt = null;
  inFlight = null;
  staleTarget = null;
  reloading = false;
  actionsFailing = false;
  callsAffected = false;
  snapshot = IDLE_SNAPSHOT;
  listeners.clear();
}

/**
 * Reloads onto the server's build if this client is on an older one and it is
 * safe to (see isReloadSafe). Resolves true only when a reload has started.
 * When the builds match this is one small request and nothing else, so a
 * genuine bug never causes a reload.
 */
export async function reloadIfStale(trigger: ReloadTrigger): Promise<boolean> {
  if (!staleTarget) {
    if (trigger === "hidden" || navigator.onLine === false) return false;
    if (trigger === "foreground" && inFlight) return false;
    if (isBuildCheckThrottled(trigger, lastCheckAt, Date.now())) return false;
    lastCheckAt = Date.now();
    inFlight ??= fetchServerBuildId().finally(() => {
      inFlight = null;
    });
    const serverBuildId = await inFlight;
    if (!serverBuildId || serverBuildId === clientBuildId) return false;
    if (!adoptTarget(serverBuildId)) return false;
  }
  return tryReload(trigger);
}

/** Keeps stale-build reloads away for as long as `active` is true. */
export function useReloadHold(kind: ReloadHold, active: boolean) {
  useEffect(() => (active ? holdReload(kind) : undefined), [kind, active]);
}

/**
 * The error boundary's own automatic recovery, once the build check has found this client up to date: re-fetch the
 * page in place first, then reload it once if it crashes again straight away, then give up and show the screen (see
 * nextRecoveryAction). Resolves true when it has started a retry or a reload. Without sessionStorage there is no loop
 * guard, so it does nothing.
 */
async function recoverAutomatically(retry: () => void): Promise<boolean> {
  const path = window.location.pathname;
  let last: RecoveryRecord | null;
  try {
    last = parseRecoveryRecord(sessionStorage.getItem(ERROR_RECOVERY_KEY));
  } catch {
    return false;
  }
  const busy = { call: isReloadHeld("call") || hasOtherSession(), work: hasWorkInProgress(), unsentText: hasUnsentText() };
  const action = nextRecoveryAction({
    path,
    last,
    now: Date.now(),
    online: navigator.onLine !== false,
    reloadSafe: !busy.call && !busy.work && !busy.unsentText,
  });
  if (action === "show") return false;
  try {
    sessionStorage.setItem(ERROR_RECOVERY_KEY, JSON.stringify({ path, step: action, at: Date.now() }));
  } catch {
    return false;
  }
  if (action === "retry") {
    retry();
    return true;
  }
  // The boundary reported the crash on mount; give that report a moment to leave before the page goes.
  await flushErrors(2_000);
  window.location.reload();
  return true;
}

/**
 * For error.tsx / global-error.tsx. Most of what lands on those screens right
 * after a deploy is this client being a build behind, which a reload fixes;
 * anything else gets recoverAutomatically above. `recover` is the boundary's
 * Next `retry` (re-fetches the page's content, unlike `reset`). `checking` is
 * true while recovery is still deciding, so a page that recovers never
 * flashes the error screen; `retry` is "Try again". Runs again for every new
 * `error`, which is how a retry that crashed again moves on to the next step.
 */
export function useStaleBuildRecovery(recover: () => void, error: unknown) {
  // The error the screen has been released for: `checking` while that isn't the current one.
  const [settledFor, setSettledFor] = useState<unknown>(NOT_SETTLED);
  const checking = settledFor !== error;
  const recoverRef = useRef(recover);
  useEffect(() => {
    recoverRef.current = recover;
  });

  useEffect(() => {
    let acting = false;
    let cancelled = false;
    const release = () => {
      if (!cancelled) setSettledFor(error);
    };
    const show = () => {
      if (!acting) release();
    };
    const graceTimer = setTimeout(show, BOUNDARY_CHECK_GRACE_MS);
    // A retry that neither recovers nor crashes again, or a reload that never happens, must not leave a blank page.
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    void reloadIfStale("boundary").then(async (started) => {
      acting = started || (!cancelled && (await recoverAutomatically(() => recoverRef.current())));
      if (acting) settleTimer = setTimeout(release, RECOVERY_SETTLE_MS);
      else show();
    });
    // Offline, nothing above acts: try again by itself once the connection is back.
    const onOnline = () => {
      if (!cancelled) recoverRef.current();
    };
    window.addEventListener("online", onOnline, { once: true });
    return () => {
      cancelled = true;
      clearTimeout(graceTimer);
      clearTimeout(settleTimer);
      window.removeEventListener("online", onOnline);
    };
  }, [error]);

  async function retry() {
    if (!(await reloadIfStale("boundary"))) recover();
  }

  return { checking, retry };
}
