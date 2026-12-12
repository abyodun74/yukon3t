"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSyncExternalStore } from "react";
import type { CoinPendingPurchaseSummary } from "@/app/actions/coin-store";
import { CoinCancelPurchaseButton } from "@/components/coin-cancel-purchase";
import { formatTimeAgo } from "@/lib/format-date";

const subscribeNothing = () => () => {};

/**
 * The member's unfinished coin purchase (a Checkout that can still be paid), above the packs on /coins: what it is, how
 * long ago it started, "Check status" (/coins/success, read-only) and "Cancel this purchase". Lives under src/app/coins
 * because it links into the store, which only the web store page renders (the native apps never get this markup).
 * The "started ... ago" text depends on the clock, so it is rendered in the browser only (nothing on the server), which
 * keeps hydration exact.
 */
export function CoinOpenPurchaseNotice({ purchase }: { purchase: CoinPendingPurchaseSummary }) {
  const router = useRouter();
  const onClient = useSyncExternalStore(subscribeNothing, () => true, () => false);
  const started = onClient ? formatTimeAgo(new Date(purchase.createdAt), "en", "just now") : null;

  return (
    <section aria-labelledby="coin-open-purchase-title" className="mt-4 rounded-xl border border-line bg-surface p-4 text-sm">
      <h2 id="coin-open-purchase-title" className="font-semibold">
        You have an unfinished purchase
      </h2>
      <p className="mt-1 text-foreground-soft">
        {purchase.coins.toLocaleString("en")} coins for {purchase.price}
        {started ? `, started ${started}` : ""}. If you paid, your coins are added automatically. If you didn&apos;t, you can
        cancel it.
      </p>
      <div className="mt-2 flex flex-wrap items-start gap-2">
        <Link
          href={`/coins/success?p=${encodeURIComponent(purchase.id)}`}
          className="mt-2 inline-flex min-h-11 items-center rounded-lg border border-line px-4 py-2 text-sm font-medium"
        >
          Check status
        </Link>
        <CoinCancelPurchaseButton purchaseId={purchase.id} onCancelled={() => router.refresh()} />
      </div>
    </section>
  );
}
