// Web coin store: the coin packs, in code (never in the database and never from the browser). Pure and client-safe, unit
// tested (coin-packs.test.ts). A pack's id, coins and price are decided here and nowhere else: the Server Action takes
// only a pack id from the browser, the Checkout session is built from this table, and the webhook checks the money
// that actually arrived against it (src/lib/coin-payment.ts).
//
// Owner decision (2026-12-07): base rate 100 coins per $1 plus a bonus of 0 / 10 / 20 / 30 / 40 percent. `coins` is the
// WHOLE credit (base + bonus); `bonusCoins` is the part of it that is bonus, so the screens can show the split.
// Prices are per platform so the Apple / Google billing phase can price differently (Apple and Google take a cut);
// only the web price exists today and a platform with no price is simply not sold there.

export const COIN_PACK_CURRENCY = "usd";

/** Most that can be bought (completed or in flight) in any 24 hours, in minor units ($200.00). */
export const COIN_DAILY_SPEND_CAP_MINOR = 20_000;

/** Most unfinished Checkouts one account may have started in the last hour (they expire after COIN_CHECKOUT_TTL_SECONDS). */
export const COIN_PENDING_MAX = 3;

/** A Checkout started here is valid this long (Stripe's minimum is 30 minutes), after which it can't be paid. */
export const COIN_CHECKOUT_TTL_SECONDS = 60 * 60;

export type CoinPack = {
  readonly id: string;
  /** Everything credited: base + bonus. */
  readonly coins: number;
  /** The bonus part of `coins`. */
  readonly bonusCoins: number;
  /** Price on the web (Stripe Checkout), in USD cents. */
  readonly webPriceMinor: number;
  /** Reserved for the native billing phase (Apple / Google). Null: not sold there. Never read by the web store. */
  readonly iosPriceMinor: number | null;
  readonly androidPriceMinor: number | null;
};

export const COIN_PACKS = [
  { id: "pack_500", coins: 500, bonusCoins: 0, webPriceMinor: 499, iosPriceMinor: null, androidPriceMinor: null },
  { id: "pack_1100", coins: 1_100, bonusCoins: 100, webPriceMinor: 999, iosPriceMinor: null, androidPriceMinor: null },
  { id: "pack_2400", coins: 2_400, bonusCoins: 400, webPriceMinor: 1_999, iosPriceMinor: null, androidPriceMinor: null },
  { id: "pack_6500", coins: 6_500, bonusCoins: 1_500, webPriceMinor: 4_999, iosPriceMinor: null, androidPriceMinor: null },
  { id: "pack_14000", coins: 14_000, bonusCoins: 4_000, webPriceMinor: 9_999, iosPriceMinor: null, androidPriceMinor: null },
] as const satisfies readonly CoinPack[];

export type CoinPackId = (typeof COIN_PACKS)[number]["id"];

/** The pack ids as a non-empty tuple, for a Zod enum. */
export const COIN_PACK_IDS = COIN_PACKS.map((p) => p.id) as [CoinPackId, ...CoinPackId[]];

/** The pack with this id, or null for anything that isn't one of ours. */
export function coinPackById(id: unknown): CoinPack | null {
  if (typeof id !== "string") return null;
  return COIN_PACKS.find((p) => p.id === id) ?? null;
}

/** The base coins of a pack: coins minus bonus. */
export function coinPackBaseCoins(pack: CoinPack): number {
  return pack.coins - pack.bonusCoins;
}

/** "$4.99". USD only for now. */
export function formatCoinPackPrice(priceMinor: number, locale = "en"): string {
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency: "USD" }).format(priceMinor / 100);
  } catch {
    return `$${(priceMinor / 100).toFixed(2)}`;
  }
}

/**
 * The tax behavior of the pack prices when Stripe Tax is on (STRIPE_TAX_ENABLED). "exclusive": tax is added to the price at
 * Checkout (the usual US presentation), so YuKon3t keeps the full pack price. DEFAULT, to be confirmed with the owner's
 * accountant before the store opens; "inclusive" would instead carve the tax out of the price. The payment check accepts
 * either (coin-payment.ts).
 */
export const COIN_TAX_BEHAVIOR: "exclusive" | "inclusive" = "exclusive";

/**
 * Stripe product tax code for the packs: "General - Electronically Supplied Services". Stripe lists no dedicated code for a
 * virtual currency; the owner's accountant should confirm this one (or name a better one) before the store opens.
 */
export const COIN_TAX_CODE = "txcd_10000000";
