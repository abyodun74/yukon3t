import { giftsEnabledFor } from "@/lib/gifts";
import { COIN_BALANCE_MAX } from "@/lib/coins";
import { COIN_DAILY_SPEND_CAP_MINOR, COIN_PENDING_MAX } from "@/lib/coin-packs";
import { isAdultOn, localDateTime } from "@/lib/birthdays";

// Web coin store: the switch and the eligibility rules (pure, unit-tested in coin-store.test.ts).
//
// COIN_STORE = off | admin | all (server env, set on BOTH Netlify and Vercel). Unset, empty or any other value = off.
//   off:   nobody, not even admins, can see or use the store. Default.
//   admin: site admins only (the live test purchase and refund).
//   all:   everyone who is eligible, BUT ONLY WHILE GIFTS ARE OPEN TO EVERYONE. Owner decision (2026-12-07): the store stays
//          held back until gifts are open to all users, so while `giftsEnabledFor` is still admin-only, `all` behaves
//          exactly like `admin`. Opening gifts (GIFTS_OPEN=all, src/lib/gifts-open-flag.ts) is what lets `all` take
//          effect; nothing else needs to change. GIFTS_OPEN=all does NOT widen `admin` (or `off`).
// Coins are only spent on gifts, so a store open to everyone while gifts are closed would sell something nobody can use.

export type CoinStoreMode = "off" | "admin" | "all";

export function parseCoinStoreMode(raw: string | undefined | null): CoinStoreMode {
  const v = (raw ?? "").trim().toLowerCase();
  return v === "admin" || v === "all" ? v : "off";
}

/** The configured mode (env COIN_STORE), before the gifts rule. */
export function coinStoreMode(): CoinStoreMode {
  return parseCoinStoreMode(process.env.COIN_STORE);
}

/** Whether gifts are on for an ordinary (non-admin, non-guest) member, i.e. open to everyone. Follows giftsEnabledFor. */
export function giftsOpenToEveryone(): boolean {
  return giftsEnabledFor({ isAdmin: false, isGuestPreview: false });
}

/** The mode that actually applies: `all` is `admin` while gifts are not open to everyone. */
export function effectiveCoinStoreMode(mode: CoinStoreMode, giftsOpen: boolean): CoinStoreMode {
  return mode === "all" && !giftsOpen ? "admin" : mode;
}

type StoreOptions = { mode?: CoinStoreMode; giftsOpen?: boolean };

function effective(opts?: StoreOptions): CoinStoreMode {
  return effectiveCoinStoreMode(opts?.mode ?? coinStoreMode(), opts?.giftsOpen ?? giftsOpenToEveryone());
}

/** Whether the store (page, balance-to-buy UI, buying) is on for this person. Never for the guest identity. */
export function coinStoreEnabledFor(
  user: { isAdmin: boolean; isGuestPreview?: boolean } | null | undefined,
  opts?: StoreOptions,
): boolean {
  if (!user || user.isGuestPreview) return false;
  const mode = effective(opts);
  if (mode === "off") return false;
  if (mode === "admin") return user.isAdmin;
  return true;
}

/** True only when the store really is open to the public (mode all AND gifts open). Public text (FAQ, legal) keys off this. */
export function coinStorePubliclyOpen(opts?: StoreOptions): boolean {
  return effective(opts) === "all";
}

/** A buyer's account must be at least this old (the same 7 days challenge hosts need). */
export const COIN_STORE_MIN_ACCOUNT_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export type CoinBuyerFacts = {
  isAdmin: boolean;
  isGuestPreview?: boolean;
  isAppReviewDemo?: boolean;
  status: string;
  emailVerified: Date | null;
  birthDate: Date | null;
  createdAt: Date;
  coinStoreBlocked?: boolean;
};

export type CoinPurchaseRefusal =
  | "disabled"
  | "guest"
  | "demo"
  | "suspended"
  | "unverified"
  | "blocked"
  | "adult_only"
  | "account_too_new";

/**
 * Why this person can't buy coins right now, or null. Order: the switch, then who they are, then the age rule. The age
 * rule is the gift one (isAdultOn: 18+, no birth date counts as under 18). Native-app requests are refused separately by
 * the action (user agent), and the daily/pending/balance limits are the action's (they need the database).
 */
export function coinPurchaseRefusal(user: CoinBuyerFacts, now: Date, opts?: StoreOptions): CoinPurchaseRefusal | null {
  if (user.isGuestPreview) return "guest";
  if (!coinStoreEnabledFor(user, opts)) return "disabled";
  if (user.isAppReviewDemo) return "demo";
  if (user.status !== "ACTIVE") return "suspended";
  if (!user.emailVerified) return "unverified";
  if (user.coinStoreBlocked) return "blocked";
  if (!isAdultOn(user.birthDate, localDateTime(now, "UTC"))) return "adult_only";
  if (now.getTime() - user.createdAt.getTime() < COIN_STORE_MIN_ACCOUNT_AGE_MS) return "account_too_new";
  return null;
}

export type CoinLimitRefusal = "too_many_pending" | "daily_cap" | "balance_cap";

/**
 * The database-backed limits of one checkout (the caller counts under a per-account lock): unfinished Checkouts in the
 * last hour (COIN_PENDING_MAX), money bought or in flight in the last 24 hours (COIN_DAILY_SPEND_CAP_MINOR, $200) and
 * the wallet cap (COIN_BALANCE_MAX) with this pack added.
 */
export function coinLimitRefusal(input: {
  pendingRecent: number;
  spentLast24hMinor: number;
  priceMinor: number;
  balance: number;
  coins: number;
}): CoinLimitRefusal | null {
  if (input.pendingRecent >= COIN_PENDING_MAX) return "too_many_pending";
  if (input.spentLast24hMinor + input.priceMinor > COIN_DAILY_SPEND_CAP_MINOR) return "daily_cap";
  if (input.balance + input.coins > COIN_BALANCE_MAX) return "balance_cap";
  return null;
}
