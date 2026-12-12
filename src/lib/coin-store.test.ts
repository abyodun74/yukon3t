import { afterEach, describe, expect, it, vi } from "vitest";
import {
  COIN_STORE_MIN_ACCOUNT_AGE_MS,
  coinLimitRefusal,
  coinPurchaseRefusal,
  coinStoreEnabledFor,
  coinStorePubliclyOpen,
  effectiveCoinStoreMode,
  giftsOpenToEveryone,
  parseCoinStoreMode,
  type CoinBuyerFacts,
} from "@/lib/coin-store";
import { isLikelyAndroidAppUserAgent, isLikelyIosAppUserAgent, isLikelyNativeAppUserAgent } from "@/lib/ios-app";
import { COIN_BALANCE_MAX } from "@/lib/coins";

const NOW = new Date("2026-12-07T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

const admin = { isAdmin: true };
const member = { isAdmin: false };
const guest = { isAdmin: false, isGuestPreview: true };

describe("the COIN_STORE switch", () => {
  it("reads off | admin | all, and anything else (unset, empty, a typo, other case/space aside) is off", () => {
    expect(parseCoinStoreMode(undefined)).toBe("off");
    expect(parseCoinStoreMode("")).toBe("off");
    expect(parseCoinStoreMode("on")).toBe("off");
    expect(parseCoinStoreMode("true")).toBe("off");
    expect(parseCoinStoreMode("1")).toBe("off");
    expect(parseCoinStoreMode("admins")).toBe("off");
    expect(parseCoinStoreMode("admin")).toBe("admin");
    expect(parseCoinStoreMode(" ALL ")).toBe("all");
  });

  it("is off in this repo's default environment", () => {
    expect(parseCoinStoreMode(process.env.COIN_STORE)).toBe("off");
    expect(coinStoreEnabledFor(admin)).toBe(false);
  });

  it("gifts are admin-only in this repo today, so `all` is not publicly open", () => {
    expect(giftsOpenToEveryone()).toBe(false);
  });
});

describe("coinStoreEnabledFor: the gate matrix", () => {
  const cases: Array<[string, "off" | "admin" | "all", boolean, { isAdmin: boolean; isGuestPreview?: boolean } | null, boolean]> = [
    // mode, giftsOpen, user, expected
    ["off, gifts closed: admin", "off", false, admin, false],
    ["off, gifts open: admin", "off", true, admin, false],
    ["off, gifts open: member", "off", true, member, false],
    ["admin, gifts closed: admin", "admin", false, admin, true],
    ["admin, gifts closed: member", "admin", false, member, false],
    ["admin, gifts open: admin", "admin", true, admin, true],
    ["admin, gifts open: member", "admin", true, member, false],
    // OWNER DECISION: `all` needs gifts open to everyone; while gifts are admin-gated it behaves exactly like `admin`.
    ["all, gifts still admin-only: admin", "all", false, admin, true],
    ["all, gifts still admin-only: member", "all", false, member, false],
    ["all, gifts open: admin", "all", true, admin, true],
    ["all, gifts open: member", "all", true, member, true],
    // never the guest identity or a signed-out visitor
    ["all, gifts open: guest", "all", true, guest, false],
    ["admin, gifts closed: guest (even flagged admin)", "admin", false, { isAdmin: true, isGuestPreview: true }, false],
    ["all, gifts open: signed out", "all", true, null, false],
  ];
  it.each(cases)("%s", (_name, mode, giftsOpen, user, expected) => {
    expect(coinStoreEnabledFor(user, { mode, giftsOpen })).toBe(expected);
  });

  it("`all` with gifts closed IS `admin`; with gifts open it stays `all`", () => {
    expect(effectiveCoinStoreMode("all", false)).toBe("admin");
    expect(effectiveCoinStoreMode("all", true)).toBe("all");
    expect(effectiveCoinStoreMode("admin", true)).toBe("admin");
    expect(effectiveCoinStoreMode("off", true)).toBe("off");
  });

  it("is publicly open (what the FAQ and legal text key off) only for `all` with gifts open to everyone", () => {
    expect(coinStorePubliclyOpen({ mode: "all", giftsOpen: true })).toBe(true);
    expect(coinStorePubliclyOpen({ mode: "all", giftsOpen: false })).toBe(false);
    expect(coinStorePubliclyOpen({ mode: "admin", giftsOpen: true })).toBe(false);
    expect(coinStorePubliclyOpen({ mode: "off", giftsOpen: true })).toBe(false);
  });
});

describe("COIN_STORE x GIFTS_OPEN, read from the real environment (no injected options)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  const env = (coinStore: string | undefined, giftsOpen: string | undefined) => {
    vi.stubEnv("COIN_STORE", coinStore);
    vi.stubEnv("GIFTS_OPEN", giftsOpen);
  };
  const buyer: CoinBuyerFacts = {
    isAdmin: false,
    isGuestPreview: false,
    isAppReviewDemo: false,
    status: "ACTIVE",
    emailVerified: new Date("2026-01-01"),
    birthDate: new Date("1990-05-05"),
    createdAt: new Date(NOW.getTime() - 30 * DAY),
    coinStoreBlocked: false,
  };

  it("giftsOpenToEveryone follows GIFTS_OPEN", () => {
    env(undefined, undefined);
    expect(giftsOpenToEveryone()).toBe(false);
    env(undefined, "admin");
    expect(giftsOpenToEveryone()).toBe(false);
    env(undefined, "all");
    expect(giftsOpenToEveryone()).toBe(true);
  });

  it("COIN_STORE=admin is NOT widened by GIFTS_OPEN=all: an ordinary member still cannot buy, an admin can", () => {
    env("admin", "all");
    expect(coinStoreEnabledFor(member)).toBe(false);
    expect(coinStoreEnabledFor(admin)).toBe(true);
    expect(coinStorePubliclyOpen()).toBe(false);
    expect(coinPurchaseRefusal(buyer, NOW)).toBe("disabled");
    expect(coinPurchaseRefusal({ ...buyer, isAdmin: true }, NOW)).toBeNull();
  });

  it("COIN_STORE unset or off stays off for everyone with GIFTS_OPEN=all", () => {
    for (const coinStore of [undefined, "", "off"]) {
      env(coinStore, "all");
      expect(coinStoreEnabledFor(admin), String(coinStore)).toBe(false);
      expect(coinStoreEnabledFor(member), String(coinStore)).toBe(false);
      expect(coinStorePubliclyOpen(), String(coinStore)).toBe(false);
    }
  });

  it("COIN_STORE=all takes effect only with GIFTS_OPEN=all (until then it is admin)", () => {
    env("all", undefined);
    expect(coinStoreEnabledFor(member)).toBe(false);
    expect(coinStoreEnabledFor(admin)).toBe(true);
    expect(coinStorePubliclyOpen()).toBe(false);
    env("all", "admin");
    expect(coinStoreEnabledFor(member)).toBe(false);
    expect(coinStorePubliclyOpen()).toBe(false);
    env("all", "all");
    expect(coinStoreEnabledFor(member)).toBe(true);
    expect(coinStoreEnabledFor(guest)).toBe(false);
    expect(coinStorePubliclyOpen()).toBe(true);
    expect(coinPurchaseRefusal(buyer, NOW)).toBeNull();
  });
});

describe("coinPurchaseRefusal", () => {
  const open: { mode: "off" | "admin" | "all"; giftsOpen: boolean } = { mode: "all", giftsOpen: true };
  const adult: CoinBuyerFacts = {
    isAdmin: false,
    isGuestPreview: false,
    isAppReviewDemo: false,
    status: "ACTIVE",
    emailVerified: new Date("2026-01-01"),
    birthDate: new Date("1990-05-05"),
    createdAt: new Date(NOW.getTime() - 30 * DAY),
    coinStoreBlocked: false,
  };
  const refusal = (over: Partial<CoinBuyerFacts>, opts = open) => coinPurchaseRefusal({ ...adult, ...over }, NOW, opts);

  it("lets an eligible adult buy", () => {
    expect(refusal({})).toBeNull();
  });

  it("refuses everything while the switch is off, and members while only admins are in", () => {
    expect(refusal({ isAdmin: true }, { mode: "off", giftsOpen: true })).toBe("disabled");
    expect(refusal({}, { mode: "admin", giftsOpen: true })).toBe("disabled");
    expect(refusal({}, { mode: "all", giftsOpen: false })).toBe("disabled");
    expect(refusal({ isAdmin: true }, { mode: "all", giftsOpen: false })).toBeNull();
  });

  it("refuses the guest, demo, suspended and unverified accounts", () => {
    expect(refusal({ isGuestPreview: true })).toBe("guest");
    expect(refusal({ isAppReviewDemo: true })).toBe("demo");
    expect(refusal({ status: "SUSPENDED" })).toBe("suspended");
    expect(refusal({ status: "BANNED" })).toBe("suspended");
    expect(refusal({ emailVerified: null })).toBe("unverified");
  });

  it("refuses an account locked by a chargeback", () => {
    expect(refusal({ coinStoreBlocked: true })).toBe("blocked");
  });

  it("uses the gift age rule: 18+, and no birth date counts as under 18", () => {
    expect(refusal({ birthDate: null })).toBe("adult_only");
    expect(refusal({ birthDate: new Date("2010-01-01") })).toBe("adult_only");
    expect(refusal({ birthDate: new Date("2008-12-08") })).toBe("adult_only"); // turns 18 tomorrow
    expect(refusal({ birthDate: new Date("2008-12-07") })).toBeNull(); // turns 18 today
  });

  it("needs an account at least 7 days old", () => {
    expect(refusal({ createdAt: new Date(NOW.getTime() - COIN_STORE_MIN_ACCOUNT_AGE_MS + 1) })).toBe("account_too_new");
    expect(refusal({ createdAt: new Date(NOW.getTime() - COIN_STORE_MIN_ACCOUNT_AGE_MS) })).toBeNull();
    expect(refusal({ createdAt: NOW })).toBe("account_too_new");
  });
});

describe("coinLimitRefusal", () => {
  const base = { pendingRecent: 0, spentLast24hMinor: 0, priceMinor: 9999, balance: 0, coins: 14000 };
  it("allows a first purchase of the largest pack", () => {
    expect(coinLimitRefusal(base)).toBeNull();
  });
  it("caps unfinished checkouts at 3", () => {
    expect(coinLimitRefusal({ ...base, pendingRecent: 2 })).toBeNull();
    expect(coinLimitRefusal({ ...base, pendingRecent: 3 })).toBe("too_many_pending");
  });
  it("caps spending at $200 in 24 hours, counting this purchase", () => {
    expect(coinLimitRefusal({ ...base, spentLast24hMinor: 10001 })).toBeNull(); // 10001 + 9999 = 20000
    expect(coinLimitRefusal({ ...base, spentLast24hMinor: 10002 })).toBe("daily_cap");
  });
  it("caps the balance at COIN_BALANCE_MAX, counting this pack", () => {
    expect(coinLimitRefusal({ ...base, balance: COIN_BALANCE_MAX - 14000 })).toBeNull();
    expect(coinLimitRefusal({ ...base, balance: COIN_BALANCE_MAX - 13999 })).toBe("balance_cap");
  });
});

describe("native app user agents", () => {
  const androidWebView = "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36";
  const androidChrome = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
  const iosWebView = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
  const iosSafari = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
  const desktop = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

  it("recognises the Android and iOS shells and no browser", () => {
    expect(isLikelyAndroidAppUserAgent(androidWebView)).toBe(true);
    expect(isLikelyIosAppUserAgent(iosWebView)).toBe(true);
    expect(isLikelyNativeAppUserAgent(androidWebView)).toBe(true);
    expect(isLikelyNativeAppUserAgent(iosWebView)).toBe(true);
    for (const ua of [androidChrome, iosSafari, desktop, "", null, undefined]) expect(isLikelyNativeAppUserAgent(ua)).toBe(false);
  });
});
