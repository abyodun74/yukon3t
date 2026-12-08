"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { AuthError, requireUser } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { checkRateLimit } from "@/lib/rate-limit";
import { isLikelyNativeAppUserAgent } from "@/lib/ios-app";
import { COIN_PACK_IDS, coinPackById } from "@/lib/coin-packs";
import { coinPurchaseRefusal } from "@/lib/coin-store";
import { reserveCoinPurchase } from "@/lib/coin-checkout";
import { captureError } from "@/lib/error-tracking";
import { createCoinCheckoutSession, isPaymentsConfigured, isStripeTaxEnabled } from "@/lib/stripe";

// Web coin store: starts a Stripe Checkout for one coin pack. The browser sends ONLY a pack id; the price, the coins and
// the currency are the server's (src/lib/coin-packs.ts), and coins are credited only by the Stripe webhook after the
// money is confirmed, never by anything this action returns. Order of checks: the signed-in member, a best-effort
// refusal of native-app requests (the apps never show a buy button; this backs that up by user agent), the Zod pack id,
// the store switch and who may buy (coinPurchaseRefusal: guests, demo, suspended, unverified, locked, under 18, new
// account), the per-account limiter, then the database limits (pending, $200 / 24 h, balance cap) and the PENDING row.
// Every refusal answers a plain code; the switch being off or the caller being a guest is one `unavailable`, so the store
// reveals nothing while it is off.

const packSchema = z.enum(COIN_PACK_IDS);

export type CoinCheckoutResult =
  | { url: string }
  | {
      error:
        | "unavailable"
        | "invalid"
        | "demo"
        | "suspended"
        | "unverified"
        | "blocked"
        | "adult_only"
        | "account_too_new"
        | "rate_limited"
        | "too_many_pending"
        | "daily_cap"
        | "balance_cap"
        | "not_configured"
        | "failed";
    };

export async function startCoinCheckout(packId: unknown): Promise<CoinCheckoutResult> {
  let user;
  try {
    user = await requireUser();
  } catch (err) {
    if (err instanceof AuthError) return { error: "unavailable" };
    throw err;
  }
  const userAgent = (await headers()).get("user-agent");
  if (isLikelyNativeAppUserAgent(userAgent)) return { error: "unavailable" };

  const parsed = packSchema.safeParse(packId);
  const pack = parsed.success ? coinPackById(parsed.data) : null;
  if (!pack) return { error: "invalid" };

  const now = new Date();
  const refusal = coinPurchaseRefusal(user, now);
  if (refusal) return { error: refusal === "disabled" || refusal === "guest" ? "unavailable" : refusal };
  if (!isPaymentsConfigured() || !process.env.NEXT_PUBLIC_APP_URL) return { error: "not_configured" };
  if (!(await checkRateLimit("coinCheckout", user.id))) return { error: "rate_limited" };

  const reserved = await reserveCoinPurchase(user.id, pack, now);
  if (reserved.outcome !== "reserved") return { error: reserved.outcome };

  try {
    const session = await createCoinCheckoutSession({
      purchaseId: reserved.purchaseId,
      userId: user.id,
      customerEmail: user.email,
      pack,
      taxEnabled: isStripeTaxEnabled(),
    });
    if (!session.url) throw new Error("no_checkout_url");
    await prisma.coinPurchase.updateMany({
      where: { id: reserved.purchaseId, status: "PENDING" },
      data: { stripeSessionId: session.sessionId },
    });
    return { url: session.url };
  } catch (err) {
    // The row never reached Stripe (or its session is unusable): close it so it doesn't count toward the pending cap.
    await prisma.coinPurchase.updateMany({
      where: { id: reserved.purchaseId, status: "PENDING", stripeSessionId: null },
      data: { status: "FAILED" },
    });
    await captureError(err, { where: "startCoinCheckout", coinPurchaseId: reserved.purchaseId });
    return { error: "failed" };
  }
}
