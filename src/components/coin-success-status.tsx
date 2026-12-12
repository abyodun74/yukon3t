"use client";

import { useEffect, useState } from "react";
import { CoinCancelPurchaseButton } from "@/components/coin-cancel-purchase";
import { COIN_SUCCESS_POLL_MAX_MS, COIN_SUCCESS_POLL_MS, coinPurchaseStatusLabel, type CoinPurchaseViewStatus } from "@/lib/coin-purchase-view";

/**
 * Read-only: asks /api/coins/purchase/<id> until the purchase is no longer PENDING (or ~90s pass). It never credits
 * coins; only Stripe's webhook does, which usually lands within seconds. Once it has stopped asking and the purchase is
 * still PENDING (a Checkout left unpaid, or a payment still being confirmed), it offers "Cancel purchase": the server
 * expires the Stripe Checkout first and refuses ("already paid or being processed") if the buyer did pay, so a payment is
 * never cancelled from here.
 */
export function CoinSuccessStatus({ purchaseId, coins }: { purchaseId: string; coins: number }) {
  const [status, setStatus] = useState<CoinPurchaseViewStatus>("PENDING");
  const [gaveUp, setGaveUp] = useState(false);

  useEffect(() => {
    let stopped = false;
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const res = await fetch(`/api/coins/purchase/${encodeURIComponent(purchaseId)}`, { cache: "no-store", credentials: "same-origin" });
        if (res.ok) {
          const body = (await res.json()) as { status?: CoinPurchaseViewStatus };
          if (!stopped && body.status) {
            setStatus(body.status);
            if (body.status !== "PENDING") return;
          }
        }
      } catch {
        // Offline or a blip: keep asking until the time is up.
      }
      if (stopped) return;
      if (Date.now() - started >= COIN_SUCCESS_POLL_MAX_MS) {
        setGaveUp(true);
        return;
      }
      timer = setTimeout(tick, COIN_SUCCESS_POLL_MS);
    };
    void tick();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [purchaseId]);

  return (
    <div role="status" className="mt-4 rounded-xl border border-line p-4 text-sm">
      <p className="font-semibold">{coinPurchaseStatusLabel(status)}</p>
      {status === "PAID" && <p className="mt-1 text-foreground-soft">{coins.toLocaleString("en")} coins were added to your balance.</p>}
      {status === "PENDING" && !gaveUp && <p className="mt-1 text-foreground-soft">Waiting for the payment to be confirmed. This usually takes a few seconds.</p>}
      {status === "PENDING" && gaveUp && (
        <p className="mt-1 text-foreground-soft">
          The payment is still being confirmed. Your coins are added automatically as soon as it is; you can leave this page.
          If you didn&apos;t pay, you can cancel this purchase.
        </p>
      )}
      {status === "FAILED" && <p className="mt-1 text-foreground-soft">This purchase wasn&apos;t completed. Nothing was charged for it.</p>}
      {status === "PENDING" && gaveUp && (
        <CoinCancelPurchaseButton purchaseId={purchaseId} label="Cancel purchase" onCancelled={() => setStatus("FAILED")} />
      )}
    </div>
  );
}
