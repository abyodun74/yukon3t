import { COIN_PACK_CURRENCY, coinPackById } from "@/lib/coin-packs";

/**
 * Whether a Stripe Checkout Session really paid for one coin pack purchase (pure; used by the Stripe webhook's coin
 * branch). Like src/lib/ad-payment.ts, but for the coin store, where the session can carry TAX on top of the price:
 *
 * - `payment_status` must be "paid" (a delayed method completes Checkout unpaid and pays later);
 * - the session id must be the one stored on the purchase;
 * - the currency must be the purchase's;
 * - `amount_subtotal` (the line items before tax and discounts) must be exactly the purchase's amount. When Stripe omits
 *   it, `amount_total` must equal the amount instead;
 * - `amount_total` may exceed the price only by the tax Stripe itself reports (`total_details.amount_tax`): exclusive
 *   tax adds to the total, inclusive tax is inside it. It is never below the price, and no discount is ever accepted.
 */

export type CoinCheckoutSessionFacts = {
  id: string;
  payment_status: string | null | undefined;
  amount_total: number | null | undefined;
  amount_subtotal?: number | null | undefined;
  currency: string | null | undefined;
  total_details?: { amount_tax?: number | null; amount_discount?: number | null } | null;
};

export type CoinPurchasePaymentFacts = {
  stripeSessionId: string | null;
  amountMinor: number;
  currency: string;
};

export type CoinPaymentVerdict =
  /** Paid in full for this purchase. */
  | "paid"
  /** Checkout finished but the money hasn't arrived (delayed method): wait for async_payment_succeeded. */
  | "awaiting_payment"
  /** Not this purchase's session, or a different amount/currency: never credit; report it. */
  | "mismatch";

export function coinPaymentVerdict(session: CoinCheckoutSessionFacts, purchase: CoinPurchasePaymentFacts): CoinPaymentVerdict {
  if (!purchase.stripeSessionId || purchase.stripeSessionId !== session.id) return "mismatch";
  if ((session.currency ?? "").toLowerCase() !== purchase.currency.toLowerCase()) return "mismatch";
  const total = session.amount_total;
  if (typeof total !== "number" || !Number.isInteger(total)) return "mismatch";
  const tax = session.total_details?.amount_tax ?? 0;
  const discount = session.total_details?.amount_discount ?? 0;
  if (discount !== 0) return "mismatch";
  const subtotal = session.amount_subtotal;
  if (typeof subtotal === "number") {
    if (subtotal !== purchase.amountMinor) return "mismatch";
  } else if (total !== purchase.amountMinor) {
    return "mismatch";
  }
  if (total < purchase.amountMinor || total - purchase.amountMinor > Math.max(0, tax)) return "mismatch";
  if (session.payment_status !== "paid") return "awaiting_payment";
  return "paid";
}

/** The Checkout events that can carry a finished coin payment (the same two as ads). */
export const COIN_PAYMENT_EVENTS: ReadonlySet<string> = new Set([
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
]);

/**
 * The same kind of check for a purchase that was disputed before it was credited and whose dispute was WON, so it is about to
 * be credited without ever having passed coinPaymentVerdict: the stored purchase must still be exactly one of our packs (its
 * coins, bonus and price), in our currency, and the disputed charge must be in that currency and cover at least the price
 * (tax may sit on top; a partial dispute below the price is a mismatch and goes to a person).
 */
export function coinDisputeCreditVerdict(
  purchase: { packId: string; coins: number; bonusCoins: number; amountMinor: number; currency: string },
  dispute: { amount: number | null | undefined; currency: string | null | undefined },
): "ok" | "mismatch" {
  const pack = coinPackById(purchase.packId);
  if (!pack) return "mismatch";
  if (pack.coins !== purchase.coins || pack.bonusCoins !== purchase.bonusCoins || pack.webPriceMinor !== purchase.amountMinor) return "mismatch";
  const currency = purchase.currency.toLowerCase();
  if (currency !== COIN_PACK_CURRENCY || (dispute.currency ?? "").toLowerCase() !== currency) return "mismatch";
  if (typeof dispute.amount !== "number" || !Number.isInteger(dispute.amount) || dispute.amount < purchase.amountMinor) return "mismatch";
  return "ok";
}
