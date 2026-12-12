"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { startCoinCheckout, type CoinPendingPurchaseSummary } from "@/app/actions/coin-store";
import { COIN_PACKS, coinPackBaseCoins, formatCoinPackPrice } from "@/lib/coin-packs";
import { COIN_CHECKOUT_MESSAGES, COIN_OPEN_PURCHASE_PROMPT } from "@/lib/coin-purchase-view";
import { CoinMark } from "@/components/coin-amount";
import { Sheet } from "@/components/sheet";

/**
 * The coin packs and their Buy buttons (web only: the page never renders this in the native apps, and the Server Action
 * refuses their requests). The browser sends only the pack id; the checkout is hosted by Stripe.
 *
 * Duplicate-purchase guard: when the server answers `pending` (an earlier Checkout can still be paid), nothing was
 * created and a dialog asks whether to wait (No: close, refresh the page so its "unfinished purchase" notice shows) or
 * start a new purchase (Yes: the same pack with `{ replace: true }`; the server cancels the old unpaid one first and
 * starts nothing if it was paid after all). The dialog is the shared Sheet (aria-modal, focus moved in and returned,
 * Escape = No); focus starts on No, the safe choice.
 */
export function CoinPackList({ taxNote, disabledMessage }: { taxNote: boolean; disabledMessage: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(disabledMessage);
  const [prompt, setPrompt] = useState<{ packId: string; purchase: CoinPendingPurchaseSummary } | null>(null);
  const [replacing, setReplacing] = useState(false);
  const lock = useRef(false);
  const noRef = useRef<HTMLButtonElement>(null);

  // After the Sheet's own focus handling (a child, so its effect runs first and records what to return focus to).
  useEffect(() => {
    if (prompt) noRef.current?.focus({ preventScroll: true });
  }, [prompt]);

  async function buy(packId: string, replace: boolean) {
    if (lock.current || disabledMessage) return;
    lock.current = true;
    setBusy(packId);
    if (replace) setReplacing(true);
    setMessage(null);
    try {
      const result = await startCoinCheckout(packId, replace ? { replace: true } : undefined);
      if ("url" in result) {
        window.location.assign(result.url);
        return; // leave the lock on: the page is navigating away
      }
      if ("pending" in result) {
        setPrompt({ packId, purchase: result.pending });
      } else {
        setPrompt(null);
        setMessage(COIN_CHECKOUT_MESSAGES[result.error] ?? COIN_CHECKOUT_MESSAGES.failed);
        // The earlier purchase's state changed (paid, or still open): show the page's current view of it.
        if (result.error === "previous_paid" || result.error === "cancel_failed") router.refresh();
      }
    } catch {
      setPrompt(null);
      setMessage(COIN_CHECKOUT_MESSAGES.failed);
    }
    lock.current = false;
    setReplacing(false);
    setBusy(null);
  }

  function keepWaiting() {
    if (replacing) return;
    setPrompt(null);
    router.refresh();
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
              disabled={busy !== null || prompt !== null || Boolean(disabledMessage)}
              onClick={() => buy(pack.id, false)}
              className="min-h-11 min-w-24 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-ink disabled:opacity-50"
            >
              {busy === pack.id && !replacing ? "Opening..." : formatCoinPackPrice(pack.webPriceMinor)}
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
      <Sheet open={prompt !== null} onClose={keepWaiting} title={COIN_OPEN_PURCHASE_PROMPT.title} layer="confirm" panelClassName="max-w-md">
        {prompt && (
          <div>
            <p className="text-sm">{COIN_OPEN_PURCHASE_PROMPT.question}</p>
            <p className="mt-2 text-xs text-foreground-soft">
              Earlier purchase: {prompt.purchase.coins.toLocaleString("en")} coins for {prompt.purchase.price}.{" "}
              {COIN_OPEN_PURCHASE_PROMPT.help}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                ref={noRef}
                type="button"
                disabled={replacing}
                onClick={keepWaiting}
                className="min-h-11 min-w-20 rounded-lg border border-line px-4 py-2 text-sm font-medium disabled:opacity-50"
              >
                {COIN_OPEN_PURCHASE_PROMPT.no}
              </button>
              <button
                type="button"
                disabled={replacing}
                aria-busy={replacing}
                onClick={() => void buy(prompt.packId, true)}
                className="min-h-11 min-w-20 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-ink disabled:opacity-60"
              >
                {replacing ? COIN_OPEN_PURCHASE_PROMPT.working : COIN_OPEN_PURCHASE_PROMPT.yes}
              </button>
            </div>
          </div>
        )}
      </Sheet>
    </div>
  );
}
