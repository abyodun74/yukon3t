"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { RefreshCw } from "lucide-react";
import { useShellText } from "@/components/ui-text";
import { setReloadDraftOwner } from "@/lib/reload-draft-stash";
import { reloadLoss, staleBannerMode, subscribeReloadHolds, type StaleBannerMode } from "@/lib/stale-build";
import {
  getServerStaleUpdateSnapshot,
  getStalePageInventory,
  getStaleUpdateSnapshot,
  reloadFromBanner,
  subscribeStaleUpdate,
} from "@/lib/stale-build-client";
import { sessionSwitch } from "@/lib/session-switch-instance";

// "New version available. Tap to reload." Shown only while this page is a build behind (a deploy happened since it
// loaded: its Server Actions no longer exist, so some things fail) AND the automatic reload is being held back by
// something on the page (stale-build-client.ts). What a tap does depends on what would be lost (staleBannerMode in
// stale-build.ts):
// - a call / live / Collab / voice room / outgoing ring: no button, "Reload after your call or live stream ends";
// - an upload, a post being sent, a recording, the photo picker: no button, it waits for that to finish;
// - unsent media, or text the reload can't put back: the tap first asks, naming the loss;
// - otherwise one tap reloads, and text typed in the post and comment composers is put back afterwards
//   (reload-draft-stash.ts; the chat composer keeps its own draft).
// It sits under the top bar, below every sheet, call and the session-switch prompt (layer "floating"), so it never
// covers navigation or call controls, and hides while a sheet is open over its place. It goes away by itself once the
// page reloads or no reload is pending any more.

type BannerView = { mode: StaleBannerMode; loss: ReturnType<typeof reloadLoss> };
const HIDDEN_VIEW: BannerView = { mode: "hidden", loss: null };
// The page's own state (typed text, open sheets) isn't observable as an event, so while an update is pending it is
// re-read this often; holds and sessions also re-read it the moment they change.
const RECHECK_MS = 1_000;

function sameView(a: BannerView, b: BannerView) {
  return a.mode === b.mode && a.loss === b.loss;
}

let currentView: BannerView = HIDDEN_VIEW;

function computeView(): BannerView {
  const { pending } = getStaleUpdateSnapshot();
  if (!pending) return HIDDEN_VIEW;
  const page = getStalePageInventory();
  return { mode: staleBannerMode(true, page), loss: reloadLoss(page) };
}

function subscribeView(onChange: () => void): () => void {
  const refresh = () => {
    const next = computeView();
    if (!sameView(next, currentView)) {
      currentView = next;
      onChange();
    }
  };
  const unsubscribers = [subscribeStaleUpdate(refresh), subscribeReloadHolds(refresh), sessionSwitch.subscribe(refresh)];
  const timer = setInterval(() => {
    if (getStaleUpdateSnapshot().pending || currentView.mode !== "hidden") refresh();
  }, RECHECK_MS);
  document.addEventListener("input", refresh, true);
  refresh();
  return () => {
    clearInterval(timer);
    document.removeEventListener("input", refresh, true);
    for (const unsubscribe of unsubscribers) unsubscribe();
  };
}

function getView(): BannerView {
  return currentView;
}

function getServerView(): BannerView {
  return HIDDEN_VIEW;
}

export function StaleUpdateBanner({ userId }: { userId: string | null }) {
  const { t, locale, dir } = useShellText();
  const text = t.staleUpdate;
  const update = useSyncExternalStore(subscribeStaleUpdate, getStaleUpdateSnapshot, getServerStaleUpdateSnapshot);
  const view = useSyncExternalStore(subscribeView, getView, getServerView);
  const [confirming, setConfirming] = useState(false);
  const notNowRef = useRef<HTMLButtonElement>(null);

  // Drafts carried across a reload belong to this signed-in user only (reload-draft-stash.ts).
  useEffect(() => {
    setReloadDraftOwner(userId);
  }, [userId]);

  if (view.mode === "hidden") return null;

  const asking = confirming && view.mode === "confirm" && view.loss !== null;
  const status = update.callsAffected ? text.callsNotWorking : update.actionsFailing ? text.notWorking : null;
  const waitLine = view.mode === "afterSession" ? text.afterSession : view.mode === "afterUpload" ? text.afterUpload : null;

  function tap() {
    if (view.mode === "tap") {
      reloadFromBanner(false);
      return;
    }
    if (view.mode === "confirm") {
      setConfirming(true);
      requestAnimationFrame(() => notNowRef.current?.focus({ preventScroll: true }));
    }
  }

  const lossSentence =
    view.loss === "both" ? text.lossBoth : view.loss === "media" ? text.lossMedia : view.loss === "text" ? text.lossText : "";

  return (
    <div
      lang={locale}
      dir={dir}
      className="pointer-events-none fixed inset-x-0 top-[calc(var(--top-bar-height)+max(env(safe-area-inset-top),var(--status-bar-inset-top,0px)))] z-[var(--z-floating)] flex justify-center ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] pt-2"
    >
      <section
        aria-label={text.label}
        className="animate-offline-banner-in pointer-events-auto w-full max-w-md rounded-2xl bg-surface/95 text-sm shadow-md ring-1 ring-line"
      >
        {waitLine ? (
          <p role="status" className="flex items-start gap-2 px-4 py-2.5">
            <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
            <span>
              <span className="font-semibold">{text.available}</span> {waitLine}
              {status && <span className="mt-0.5 block text-xs text-foreground-soft">{status}</span>}
            </span>
          </p>
        ) : asking ? (
          <div role="alertdialog" aria-labelledby="stale-update-loss" className="px-4 py-3">
            <p id="stale-update-loss">{lossSentence}</p>
            <div className="mt-2 flex flex-wrap justify-end gap-2">
              <button
                ref={notNowRef}
                type="button"
                onClick={() => setConfirming(false)}
                className="min-h-11 rounded-lg border border-line px-3 text-sm font-medium hover:border-accent hover:text-accent"
              >
                {text.notNow}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!reloadFromBanner(true)) setConfirming(false);
                }}
                className="min-h-11 rounded-lg bg-danger px-3 text-sm font-medium text-white"
              >
                {text.reloadAnyway}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={tap}
            className="flex min-h-11 w-full items-start gap-2 rounded-2xl px-4 py-2.5 text-start"
          >
            <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
            <span role="status">
              <span className="font-semibold">{text.available}</span> {text.tapToReload}
              {status && <span className="mt-0.5 block text-xs text-foreground-soft">{status}</span>}
            </span>
          </button>
        )}
      </section>
    </div>
  );
}
