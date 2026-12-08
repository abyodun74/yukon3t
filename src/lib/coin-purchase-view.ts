// Web coin store: how a purchase reads to its buyer (pure, client-safe, tested in coin-store-view.test.ts).

export type CoinPurchaseViewStatus = "PENDING" | "PAID" | "REFUNDED" | "DISPUTED" | "FAILED" | "MISMATCH" | "REFUND_PENDING";

/** The buyer-facing word for a status. A mismatch or dispute is never explained to the buyer beyond "under review". */
export function coinPurchaseStatusLabel(status: CoinPurchaseViewStatus): string {
  switch (status) {
    case "PENDING":
      return "Processing";
    case "PAID":
      return "Added to your balance";
    case "REFUNDED":
      return "Refunded";
    case "DISPUTED":
    case "MISMATCH":
    case "REFUND_PENDING":
      return "Under review";
    case "FAILED":
      return "Not completed";
  }
}

/** How long the success page keeps asking whether the payment has been credited, and how often. */
export const COIN_SUCCESS_POLL_MS = 2_000;
export const COIN_SUCCESS_POLL_MAX_MS = 90_000;

/** The messages the buy button can show for a refused checkout (code -> sentence). */
export const COIN_CHECKOUT_MESSAGES: Record<string, string> = {
  unavailable: "Buying coins isn't available right now.",
  invalid: "Choose one of the coin packs.",
  demo: "Buying coins isn't available on this account.",
  suspended: "Buying coins isn't available on this account.",
  unverified: "Verify your email address to buy coins.",
  blocked: "Buying coins is paused on this account while we review it.",
  adult_only: "You need to be 18 or older to buy coins.",
  account_too_new: "Coins can be bought once your account is 7 days old.",
  rate_limited: "You've started a lot of checkouts. Please try again later.",
  too_many_pending: "You have unfinished checkouts. Finish or wait for them to expire (about an hour), then try again.",
  daily_cap: "That would go over the daily purchase limit ($200 in 24 hours). Try again later or choose a smaller pack.",
  balance_cap: "That would take your balance over the maximum a balance can hold.",
  not_configured: "Buying coins isn't set up yet.",
  failed: "We couldn't start the checkout. Nothing was charged. Please try again.",
};
