"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Loader2, WifiOff } from "lucide-react";
import { useStoryUploadText } from "@/components/story-upload-text";
import { byCode, format } from "@/lib/i18n/locales";
import { useNetworkQuality } from "@/lib/network-quality-client";
import { getPostOutbox, NATIVE_POST_SENT_EVENT, startPostOutbox, usePostOutbox } from "@/lib/post-outbox-client";
import { refreshUnlessOffline } from "@/lib/offline-safe-router";
import type { OutboxViewItem } from "@/lib/post-outbox";
import { useReloadHold } from "@/lib/stale-build-client";

/**
 * The posting outbox's tray (post-outbox.ts): every post waiting to be sent, in a calm card above the tab bar. Also
 * the one place that starts the outbox for the signed-in member (rehydrates what was saved before a restart or a kill,
 * and wakes on online / foreground / app resume) and keeps stale-build reloads away from what it is sending.
 *
 * - queued offline: "Will send when you're back online"; queued online: "Waiting to send..." (or "Couldn't send yet.
 *   Trying again soon..." after a try that failed for a reason time may fix);
 * - uploading / sending: "Uploading..." / "Posting...";
 * - failed (a refusal, an unreadable file, tries used up): the reason, with Retry and Discard. Nothing else asks the
 *   person anything: a connection problem never becomes an error here, it just waits.
 * Done posts disappear. A polite live region, logical (RTL-safe) spacing, 44px buttons, no motion that ignores
 * prefers-reduced-motion.
 */
export function PostOutboxTray({ userId }: { userId: string }) {
  const { t, locale, dir } = useStoryUploadText();
  const text = t.outbox;
  const view = usePostOutbox();
  const quality = useNetworkQuality();
  const offline = quality === "offline";

  useEffect(() => startPostOutbox(userId), [userId]);
  // The native background uploader finished a post while the page was open or just came back: show it.
  const router = useRouter();
  useEffect(() => {
    const onSent = () => refreshUnlessOffline(router); // offline it would hard-navigate to the offline page
    window.addEventListener(NATIVE_POST_SENT_EVENT, onSent);
    return () => window.removeEventListener(NATIVE_POST_SENT_EVENT, onSent);
  }, [router]);
  // A reload while something is being sent (or only exists in this tab's memory) would lose it; what is saved on the
  // device survives a reload and resumes, so a durable queue does not hold one.
  useReloadHold("work", view.processing);
  useReloadHold("media", view.memoryOnlyPending);

  if (view.items.length === 0 && view.droppedCount === 0) return null;

  function statusLine(item: OutboxViewItem): string {
    if (item.handedOff && item.state !== "failed") return text.backgroundSending;
    if (item.state === "uploading") return text.uploading;
    if (item.state === "sending") return text.sending;
    if (item.state === "failed") return byCode(text.errors, item.errorCode);
    if (offline) return text.waitingOffline;
    // A stale build keeps retrying quietly, but says why: a reload is what fixes it.
    if (item.errorCode === "stale_deployment") return byCode(text.errors, "stale_deployment");
    return item.errorCode ? text.retryingSoon : text.waiting;
  }

  return (
    <div
      lang={locale}
      dir={dir}
      className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--tab-bar-height)+max(env(safe-area-inset-bottom),var(--safe-area-inset-bottom,0px))+0.5rem)] z-[var(--z-floating)] flex justify-center ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] md:bottom-4"
    >
      <section
        aria-label={text.label}
        aria-live="polite"
        className="pointer-events-auto w-full max-w-md space-y-1 rounded-2xl bg-surface/95 p-2 text-sm shadow-md ring-1 ring-line"
      >
        {view.droppedCount > 0 && (
          <div className="flex items-start gap-2 px-2 py-1.5 text-xs text-foreground-soft">
            <p className="min-w-0 flex-1">{text.dropped}</p>
            <button
              type="button"
              onClick={() => getPostOutbox().dismissDropped()}
              className="min-h-11 shrink-0 rounded-lg px-3 text-xs font-medium hover:text-accent"
            >
              {text.dismiss}
            </button>
          </div>
        )}
        {view.items.map((item) => {
          const failed = item.state === "failed";
          const busy = item.state === "uploading" || item.state === "sending";
          const kind = text.kinds[item.kind];
          return (
            <div key={item.id} className="flex items-start gap-2 rounded-xl px-2 py-1.5">
              <span className="mt-0.5 shrink-0 text-foreground-soft" aria-hidden>
                {failed ? (
                  <AlertTriangle className="h-4 w-4 text-danger" />
                ) : busy ? (
                  <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                ) : offline ? (
                  <WifiOff className="h-4 w-4" />
                ) : (
                  <Loader2 className="h-4 w-4 opacity-60" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">
                  {failed ? text.failedTitle : kind}
                  {item.label && (
                    <span dir="auto" className="ms-1.5 font-normal text-foreground-soft">
                      {item.label}
                    </span>
                  )}
                </p>
                <p className={failed ? "text-xs text-danger" : "text-xs text-foreground-soft"}>{statusLine(item)}</p>
                {!item.durable && !failed && <p className="mt-0.5 text-xs text-foreground-soft">{text.memoryOnly}</p>}
              </div>
              {failed && (
                <div className="flex shrink-0 flex-col items-stretch gap-1 sm:flex-row">
                  <button
                    type="button"
                    aria-label={format(text.retryLabel, { kind })}
                    onClick={() => void getPostOutbox().retry(item.id)}
                    className="min-h-11 rounded-lg bg-accent px-3 text-xs font-semibold text-accent-ink"
                  >
                    {text.retry}
                  </button>
                  <button
                    type="button"
                    aria-label={format(text.discardLabel, { kind })}
                    onClick={() => void getPostOutbox().discard(item.id)}
                    className="min-h-11 rounded-lg border border-line px-3 text-xs font-medium"
                  >
                    {text.discard}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </section>
    </div>
  );
}
