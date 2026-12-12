"use client";

import { useEffect, useId, useRef, useState } from "react";
import { cancelCoinPurchase } from "@/app/actions/coin-store";
import { COIN_CANCEL_MESSAGES } from "@/lib/coin-purchase-view";

/**
 * "Cancel this purchase" for one of the member's own UNPAID coin purchases (web only; every place that renders it is
 * already hidden in the native apps). One tap opens a small inline confirm (no browser dialog); "Yes, cancel it" asks the
 * server, which expires the Stripe Checkout first and only then closes the purchase. While that runs every button is
 * disabled and a ref lock stops a second call. The result is announced (role=alert). `onCancelled` runs once the server
 * says it is cancelled (the caller refreshes or updates its status).
 */
export function CoinCancelPurchaseButton({
  purchaseId,
  label = "Cancel this purchase",
  onCancelled,
}: {
  purchaseId: string;
  label?: string;
  onCancelled?: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const lock = useRef(false);
  const questionId = useId();
  const keepRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);

  // Focus follows the swap: into the confirm (on the safe "Keep it") when it opens, back to the trigger when it closes.
  useEffect(() => {
    if (confirming) keepRef.current?.focus({ preventScroll: true });
    else if (wasConfirming.current) triggerRef.current?.focus({ preventScroll: true });
    wasConfirming.current = confirming;
  }, [confirming]);

  async function cancel() {
    if (lock.current || done) return;
    lock.current = true;
    setBusy(true);
    setMessage(null);
    let cancelled = false;
    try {
      const result = await cancelCoinPurchase(purchaseId);
      if ("cancelled" in result) {
        cancelled = true;
        setMessage(COIN_CANCEL_MESSAGES.cancelled);
      } else {
        setMessage(COIN_CANCEL_MESSAGES[result.error] ?? COIN_CANCEL_MESSAGES.failed);
      }
    } catch {
      setMessage(COIN_CANCEL_MESSAGES.failed);
    }
    setConfirming(false);
    setBusy(false);
    if (cancelled) {
      setDone(true);
      onCancelled?.();
      return; // keep the lock: this purchase is closed
    }
    lock.current = false;
  }

  return (
    <div className="mt-2">
      {!done && !confirming && (
        <button
          ref={triggerRef}
          type="button"
          disabled={busy}
          onClick={() => {
            setMessage(null);
            setConfirming(true);
          }}
          className="min-h-11 rounded-lg border border-line px-4 py-2 text-sm font-medium disabled:opacity-50"
        >
          {label}
        </button>
      )}
      {!done && confirming && (
        <div
          role="group"
          aria-labelledby={questionId}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !busy) {
              e.stopPropagation();
              setConfirming(false);
            }
          }}
          className="rounded-lg border border-line bg-surface p-3"
        >
          <p id={questionId} className="text-sm">
            Cancel this purchase? Its checkout will stop working and nothing will be charged for it.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              aria-busy={busy}
              onClick={() => void cancel()}
              className="min-h-11 rounded-lg bg-danger px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
            >
              {busy ? "Cancelling..." : "Yes, cancel it"}
            </button>
            <button
              ref={keepRef}
              type="button"
              disabled={busy}
              onClick={() => setConfirming(false)}
              className="min-h-11 rounded-lg border border-line px-4 py-2 text-sm font-medium disabled:opacity-50"
            >
              Keep it
            </button>
          </div>
        </div>
      )}
      {message && (
        <p role="alert" className="mt-2 text-sm">
          {message}
        </p>
      )}
    </div>
  );
}
