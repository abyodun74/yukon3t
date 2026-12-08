import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { CoinSuccessStatus } from "@/components/coin-success-status";
import { HideInNativeApp } from "@/components/hide-in-native-app";
import { getSessionUserOrRedirect } from "@/lib/page-guards";
import { prisma } from "@/lib/prisma";
import { coinStoreEnabledFor } from "@/lib/coin-store";
import { isLikelyNativeAppUserAgent } from "@/lib/ios-app";

// Where Stripe Checkout returns to (/coins/success?p=<purchase id>). READ-ONLY: it shows the purchase's status and never
// credits anything (only the webhook does). Only the buyer's own purchase is shown; anything else is a 404.
export default async function CoinSuccessPage({ searchParams }: { searchParams: Promise<{ p?: string }> }) {
  const user = await getSessionUserOrRedirect();
  if (!coinStoreEnabledFor(user)) notFound();
  const { p } = await searchParams;
  const purchase =
    typeof p === "string" && p.length > 0 && p.length <= 64
      ? await prisma.coinPurchase.findUnique({ where: { id: p }, select: { id: true, userId: true, coins: true } })
      : null;
  if (!purchase || purchase.userId !== user.id) notFound();
  const nativeGuess = isLikelyNativeAppUserAgent((await headers()).get("user-agent"));

  return (
    <div className="mx-auto max-w-lg px-4 py-16 text-center">
      <h1 className="text-2xl font-semibold">Thank you</h1>
      <HideInNativeApp hiddenOnServer={nativeGuess}>
        <div className="text-left">
          <CoinSuccessStatus purchaseId={purchase.id} coins={purchase.coins} />
        </div>
      </HideInNativeApp>
      <Link href="/gift-marketplace" className="mt-6 inline-block rounded-full bg-accent px-6 py-3 text-sm font-semibold text-accent-ink">
        Back to gifts
      </Link>
    </div>
  );
}
