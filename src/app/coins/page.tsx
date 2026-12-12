import { headers } from "next/headers";
import { after } from "next/server";
import { notFound } from "next/navigation";
import { BackButton } from "@/components/back-button";
import { CoinMark } from "@/components/coin-amount";
import { CoinPackList } from "@/components/coin-pack-list";
import { CoinOpenPurchaseNotice } from "./coin-open-purchase-notice";
import { NativeAppSwitch } from "@/components/native-app-switch";
import { getSessionUserOrRedirect } from "@/lib/page-guards";
import { prisma } from "@/lib/prisma";
import { getCoinBalance } from "@/lib/coin-wallet";
import { coinPurchaseRefusal, coinStoreEnabledFor } from "@/lib/coin-store";
import { isLikelyNativeAppUserAgent } from "@/lib/ios-app";
import { coinPurchaseStatusLabel, COIN_CHECKOUT_MESSAGES } from "@/lib/coin-purchase-view";
import { formatCoinPackPrice } from "@/lib/coin-packs";
import { isStripeTaxEnabled } from "@/lib/stripe";
import { listOpenCoinPurchases } from "@/lib/coin-cancel";
import { closeOwnStaleCoinPurchasesQuietly } from "@/lib/coin-stale";

// The coin store page (web only). Gate: coinStoreEnabledFor (COIN_STORE off = 404, admin = admins, all = everyone once
// gifts are open to all). In the native iOS and Android apps it renders NOTHING about buying: only the balance and one
// neutral sentence, with no link and no mention of where coins can be bought (Apple / Google steering rules; see
// CLAUDE.md "Web coin store"). The server also guesses the app from the user agent so the store markup is never sent to
// it; the client check (Capacitor) is what decides.
export default async function CoinsPage({ searchParams }: { searchParams: Promise<{ canceled?: string }> }) {
  const user = await getSessionUserOrRedirect();
  if (!coinStoreEnabledFor(user)) notFound();
  const params = await searchParams;
  const nativeGuess = isLikelyNativeAppUserAgent((await headers()).get("user-agent"));
  const now = new Date();
  // Self-heal: close this member's OWN stale unpaid purchases (Checkout ran out, never paid) after the response is sent,
  // so the list stops showing "Processing" for them. Never blocks or breaks the page (rate limited, bounded, errors
  // reported and swallowed; src/lib/coin-stale.ts). This render still shows them; the next visit shows "Not completed".
  const viewerId = user.id;
  after(() => closeOwnStaleCoinPurchasesQuietly(viewerId, now));
  const [balance, purchases, openPurchases] = await Promise.all([
    getCoinBalance(user.id),
    nativeGuess
      ? Promise.resolve([])
      : prisma.coinPurchase.findMany({
          where: { userId: user.id },
          orderBy: { createdAt: "desc" },
          take: 20,
          select: { id: true, coins: true, amountMinor: true, status: true, createdAt: true },
        }),
    // The newest unfinished Checkout that can still be paid (narrow select in listOpenCoinPurchases; no Stripe ids).
    nativeGuess ? Promise.resolve([]) : listOpenCoinPurchases(user.id, now),
  ]);
  const open = openPurchases[0];
  const openPurchase = open
    ? { id: open.id, coins: open.coins, price: formatCoinPackPrice(open.amountMinor), createdAt: open.createdAt.toISOString() }
    : null;
  const refusal = coinPurchaseRefusal(user, now);
  const disabledMessage = refusal
    ? (COIN_CHECKOUT_MESSAGES[refusal === "disabled" || refusal === "guest" ? "unavailable" : refusal] ?? null)
    : null;

  const neutral = <p className="mt-4 text-sm text-foreground-soft">Coins are managed on yukon3t.com</p>;
  const storeView = (
    <>
      {params.canceled && (
        <p className="mt-4 rounded-lg border border-line bg-surface px-3 py-2 text-sm">Checkout canceled. Nothing was charged.</p>
      )}
      {openPurchase && <CoinOpenPurchaseNotice purchase={openPurchase} />}
      <h2 className="mt-8 text-sm font-semibold">Get coins</h2>
      <div className="mt-3">
        <CoinPackList taxNote={isStripeTaxEnabled()} disabledMessage={disabledMessage} />
      </div>
      <h2 className="mt-8 text-sm font-semibold">Your purchases</h2>
      {purchases.length === 0 ? (
        <p className="mt-2 text-sm text-foreground-soft">No purchases yet.</p>
      ) : (
        <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
          {purchases.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span>
                {p.coins.toLocaleString("en")} coins for {formatCoinPackPrice(p.amountMinor)}
                <span className="block text-xs text-foreground-soft">{p.createdAt.toISOString().slice(0, 10)}</span>
              </span>
              <span className="text-xs text-foreground-soft">{coinPurchaseStatusLabel(p.status)}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <BackButton fallbackHref="/gift-marketplace" />
      <h1 className="text-xl font-semibold">Y3T Coins</h1>
      <p className="mt-3 flex items-center gap-1.5 text-sm">
        Your balance: <CoinMark size={16} />
        <span className="font-semibold">{balance.toLocaleString("en")}</span>
      </p>
      <NativeAppSwitch appOnServer={nativeGuess} app={neutral} web={nativeGuess ? neutral : storeView} />
    </div>
  );
}
