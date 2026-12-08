"use client";

import { useRef, useState } from "react";
import { startCoinCheckout } from "@/app/actions/coin-store";
import { COIN_PACKS, coinPackBaseCoins, formatCoinPackPrice } from "@/lib/coin-packs";
import { COIN_CHECKOUT_MESSAGES } from "@/lib/coin-purchase-view";
import { CoinMark } from "@/components/coin-amount";

/**
 * The coin packs and their Buy buttons (web only: the page never renders this in the native apps, and the Server Action
 * refuses their requests). The browser sends only the pack id; the checkout is hosted by Stripe.
 */
export function CoinPackList({ taxNote, disabledMessage }: { taxNote: boolean; disabledMessage: string | null }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(disabledMessage);
  const lock = useRef(false);

  async function buy(packId: string) {
    if (lock.current || disabledMessage) return;
    lock.current = true;
    setBusy(packId);
    setMessage(null);
    try {
      const result = await startCoinCheckout(packId);
      if ("url" in result) {
        window.location.assign(result.url);
        return; // leave the lock on: the page is navigating away
      }
      setMessage(COIN_CHECKOUT_MESSAGES[result.error] ?? COIN_CHECKOUT_MESSAGES.failed);
    } catch {
      setMessage(COIN_CHECKOUT_MESSAGES.failed);
    }
    lock.current = false;
    setBusy(null);
  }

  return (
    <div>
      {message && (
        <p role="alert" className="mb-3 rounded-lg border border-line bg-surface px-3 py-2 text-sm">
          {message}
        </p>
      )}
      <ul className="grid gap-3 sm:grid-cols-2">
        {COIN_PACKS.map((pack) => (
          <li key={pack.id} className="flex items-center justify-between gap-3 rounded-xl border border-line p-4">
            <div>
              <p className="flex items-center gap-1.5 text-base font-semibold">
                <CoinMark size={18} />
                {pack.coins.toLocaleString("en")} coins
              </p>
              <p className="text-xs text-foreground-soft">
                {pack.bonusCoins > 0
                  ? `${coinPackBaseCoins(pack).toLocaleString("en")} + ${pack.bonusCoins.toLocaleString("en")} bonus`
                  : "No bonus"}
              </p>
            </div>
            <button
              type="button"
              disabled={busy !== null || Boolean(disabledMessage)}
              onClick={() => buy(pack.id)}
              className="min-h-11 min-w-24 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-ink disabled:opacity-50"
            >
              {busy === pack.id ? "Opening..." : formatCoinPackPrice(pack.webPriceMinor)}
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-foreground-soft">
        {taxNote ? "Prices are before any sales tax or VAT; tax is calculated at checkout. " : ""}
        Payment is handled by Stripe on a secure page. Coins have no cash value, can&apos;t be transferred, sold or cashed out,
        and can only be spent on gifts. All sales are final except where the law requires otherwise. You must be 18 or older.
        See the{" "}
        <a href="/legal/terms" className="text-accent hover:underline">
          Terms
        </a>
        .
      </p>
    </div>
  );
}
