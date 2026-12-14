import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FAQ_CONTENT } from "@/app/faq/content";
import { resolveCoinOrigin } from "@/app/faq/content/coin-origin";
import { LEGAL_LAST_UPDATED } from "@/lib/seo";

// Source guards for the web coin store: nothing about buying reaches the native apps, the public text stays accurate
// whichever way the switch is, the ad payment branch is byte-for-byte what it was, and the migrations stay additive.

const root = path.resolve(import.meta.dirname, "../..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

describe("native apps: no buy UI, no link, no mention", () => {
  const coinsPage = read("src/app/coins/page.tsx");

  it("the /coins page shows the native apps only the balance and one neutral sentence, with no link", () => {
    expect(coinsPage).toContain("NativeAppSwitch");
    const neutral = coinsPage.match(/const neutral = (<p[^>]*>[^<]*<\/p>);/);
    expect(neutral, "neutral text").not.toBeNull();
    expect(neutral![1]).toContain("Coins are managed on yukon3t.com");
    expect(neutral![1]).not.toMatch(/<a |<Link|href=|buy|purchase|website|web |pay|price|\$/i);
    // The store markup is never sent when the server already guesses the app, and the same neutral element is what the app branch shows.
    expect(coinsPage).toContain("app={neutral}");
    expect(coinsPage).toMatch(/web=\{nativeGuess \? neutral : storeView\}/);
    expect(coinsPage).toContain("isLikelyNativeAppUserAgent");
  });

  it("the success page hides its status behind HideInNativeApp", () => {
    expect(read("src/app/coins/success/page.tsx")).toMatch(/<HideInNativeApp[^>]*>\s*<div[^>]*>\s*<CoinSuccessStatus/);
  });

  it("every entry link to /coins is inside HideInNativeApp", () => {
    const hits: string[] = [];
    for (const file of walk(path.join(root, "src"))) {
      if (!/\.(tsx|ts)$/.test(file) || /\.test\./.test(file)) continue;
      const rel = path.relative(root, file).replace(/\\/g, "/");
      if (rel.startsWith("src/app/coins/") || rel.startsWith("src/app/admin/") || rel === "src/app/robots.ts" || rel.startsWith("src/generated/")) continue;
      const src = read(rel);
      for (const m of src.matchAll(/(?:href=|\bhref:\s*|redirect\(|router\.(?:push|replace)\()["'{`]\s*["'`]?\/coins\b/g)) {
        const before = src.slice(Math.max(0, m.index! - 300), m.index);
        if (!before.includes("<HideInNativeApp>")) hits.push(`${rel}: ${m[0]}`);
      }
    }
    expect(hits).toEqual([]);
    expect(read("src/components/gift-marketplace.tsx")).toMatch(/<HideInNativeApp>\s*<Link\s+href="\/coins"/);
  });

  it("the server action refuses native user agents before anything else", () => {
    const action = read("src/app/actions/coin-store.ts");
    expect(action).toContain("isLikelyNativeAppUserAgent");
    expect(action.indexOf("isLikelyNativeAppUserAgent(")).toBeLessThan(action.indexOf("coinPurchaseRefusal("));
  });

  it("HideInNativeApp hides on both platforms (the iOS-only HideInIosApp is for the unchanged ad flow)", () => {
    const src = read("src/components/hide-in-native-app.tsx");
    expect(src).toContain("Capacitor.isNativePlatform()");
    expect(src).not.toContain('getPlatform() === "ios"');
  });

  it("the coin FAQ entries are hidden in the apps and only shown while the store is open", () => {
    const page = read("src/app/faq/page.tsx");
    for (const id of ["buy-y3t-coins", "coins-refunds-and-disputes"]) {
      const at = page.indexOf(`id: "${id}"`);
      expect(at, id).toBeGreaterThan(0);
      const entry = page.slice(at, at + 400);
      expect(entry, id).toContain("requiresCoinStore: true");
      expect(entry, id).toContain("hideInNativeApp: true");
    }
    expect(page).toContain("COIN_STORE_OPEN || !item.requiresCoinStore");
    expect(page).toMatch(/item\.hideInNativeApp \? <HideInNativeApp key=\{item\.id\}>/);
  });

  it("the legal pages draw the purchase terms only while the store is open, and never inside the apps", () => {
    const terms = read("src/app/legal/terms/page.tsx");
    const privacy = read("src/app/legal/privacy/page.tsx");
    expect(terms).toMatch(/\{coinStoreOpen && \(\s*<HideInNativeApp>\s*<li><b>Buying Y3T Coins\./);
    expect(privacy).toMatch(/\{coinStoreOpen && \(\s*<HideInNativeApp>\s*<li><b>Coin purchases<\/b>/);
  });
});

describe("duplicate-purchase guard and cancel (2026-12-11)", () => {
  const packList = read("src/components/coin-pack-list.tsx");
  const cancelButton = read("src/components/coin-cancel-purchase.tsx");
  const notice = read("src/app/coins/coin-open-purchase-notice.tsx");
  const success = read("src/components/coin-success-status.tsx");
  const coinsPage = read("src/app/coins/page.tsx");
  const cancelLib = read("src/lib/coin-cancel.ts");

  it("asks with the owner's exact wording in the shared (aria-modal) Sheet, Yes / No, focus on No", () => {
    const view = read("src/lib/coin-purchase-view.ts");
    expect(view).toContain(
      `question: "You have a transaction that is processing. Are you sure you don't want to wait for the transaction to complete?"`,
    );
    expect(view).toMatch(/yes: "Yes"/);
    expect(view).toMatch(/no: "No"/);
    expect(packList).toContain("<Sheet open={prompt !== null} onClose={keepWaiting}");
    expect(packList).toContain("COIN_OPEN_PURCHASE_PROMPT.question");
    expect(packList).toContain("COIN_OPEN_PURCHASE_PROMPT.help");
    expect(packList).toContain("ref={noRef}");
    expect(packList).toContain("startCoinCheckout(packId, replace ? { replace: true } : undefined)");
    expect(read("src/components/sheet.tsx")).toContain('aria-modal={isPresent ? "true" : undefined}');
  });

  it("uses no browser dialogs, 44px buttons, announced messages and the ref lock", () => {
    for (const [name, src] of [["pack list", packList], ["cancel button", cancelButton], ["notice", notice], ["success", success]] as const) {
      expect(src, name).not.toMatch(/window\.(confirm|alert|prompt)\(|\bconfirm\(|\balert\(/);
    }
    for (const [name, src] of [["pack list", packList], ["cancel button", cancelButton]] as const) {
      const buttons = src.match(/<button[\s\S]*?className="[^"]*"/g) ?? [];
      expect(buttons.length, name).toBe((src.match(/<button\b/g) ?? []).length);
      expect(buttons.length, name).toBeGreaterThan(0);
      for (const b of buttons) expect(b, name).toContain("min-h-11");
      expect(src, name).toContain('role="alert"');
      expect(src, name).toContain("lock.current");
    }
    expect(notice).toMatch(/min-h-11[^"]*"\s*>\s*Check status/);
  });

  it("the open-purchase notice is part of the web store view only, fed by a narrow select without Stripe ids", () => {
    expect(coinsPage.indexOf("<CoinOpenPurchaseNotice")).toBeGreaterThan(coinsPage.indexOf("const storeView"));
    expect(coinsPage).toContain("nativeGuess ? Promise.resolve([]) : listOpenCoinPurchases(user.id, now)");
    expect(coinsPage).not.toContain("stripeSessionId");
    expect(read("src/lib/coin-checkout.ts")).toContain("COIN_OPEN_PURCHASE_SELECT = { id: true, coins: true, amountMinor: true, createdAt: true }");
    expect(notice).toContain("/coins/success?p=${encodeURIComponent(purchase.id)}");
    expect(notice).toContain("router.refresh()");
    // The clock-dependent text is rendered in the browser only.
    expect(notice).toMatch(/useSyncExternalStore\(subscribeNothing, \(\) => true, \(\) => false\)/);
  });

  it("the success page offers Cancel only for a purchase still PENDING after it stopped asking", () => {
    expect(success).toMatch(/\{status === "PENDING" && gaveUp && \(\s*<CoinCancelPurchaseButton/);
    expect((success.match(/<CoinCancelPurchaseButton/g) ?? []).length).toBe(1);
  });

  it("a purchase is closed only by guarded writes, and one with a session only after Stripe's expire answer", () => {
    const writes = cancelLib.match(/updateMany\(\{[\s\S]*?\}\);/g) ?? [];
    expect(writes.length).toBe(2);
    for (const w of writes) {
      expect(w).toMatch(/status: "PENDING"/);
      expect(w).toMatch(/data: \{ status: "FAILED" \}/);
      expect(w).toMatch(/userId/);
    }
    expect(cancelLib.indexOf("expireCoinCheckoutSession(row.stripeSessionId)")).toBeLessThan(cancelLib.lastIndexOf("updateMany("));
    expect(cancelLib).not.toMatch(/coinWallet|coinLedgerEntry/);
  });
});

describe("stale purchases: closed after the response, only by guarded writes", () => {
  const coinsPage = read("src/app/coins/page.tsx");
  const staleLib = read("src/lib/coin-stale.ts");

  it("the /coins page runs the viewer's own sweep inside after(), never awaited during render", () => {
    expect(coinsPage).toMatch(/import \{ after \} from "next\/server";/);
    expect(coinsPage).toMatch(/after\(\(\) => closeOwnStaleCoinPurchasesQuietly\(viewerId, now\)\);/);
    expect(coinsPage).toContain("const viewerId = user.id;");
    expect(coinsPage).not.toMatch(/await closeOwnStaleCoinPurchasesQuietly|closeStaleCoinPurchases\(/);
  });

  it("every close is an updateMany guarded on id, PENDING and the session id, setting only FAILED", () => {
    const writes = staleLib.match(/updateMany\(\{[\s\S]*?\}\);/g) ?? [];
    expect(writes.length).toBe(3);
    for (const w of writes) {
      expect(w).toMatch(/id: row\.id/);
      expect(w).toMatch(/status: "PENDING"/);
      expect(w).toMatch(/stripeSessionId: (null|row\.stripeSessionId)/);
      expect(w).toMatch(/data: \{ status: "FAILED" \}/);
    }
    expect(staleLib).not.toMatch(/\.update\(|coinWallet|coinLedgerEntry|\$executeRaw|\$queryRaw/);
    // A Checkout complete at Stripe is reported, never closed.
    expect(staleLib).toMatch(/answer === "already_complete"\) \{\s*result\.leftPaid\+\+;\s*await reportCoinCompleteButPending/);
  });

  it("the admin sweep is an admin-only action", () => {
    const actions = read("src/app/actions/coin-purchases-admin.ts");
    expect(actions).toMatch(/export async function closeStaleCoinPurchasesAdmin\(\) \{\s*await requireAdmin\(\);/);
  });
});

describe("FAQ in all nine languages", () => {
  const LANGS = Object.keys(FAQ_CONTENT) as Array<keyof typeof FAQ_CONTENT>;

  it("has the two coin-store entries in every language, non-empty, and English in the page", () => {
    expect(LANGS).toHaveLength(8);
    for (const lang of LANGS) {
      for (const id of ["buy-y3t-coins", "coins-refunds-and-disputes"] as const) {
        const entry = FAQ_CONTENT[lang].items[id];
        expect(entry.q.trim().length, `${lang} ${id} q`).toBeGreaterThan(8);
        expect(entry.a.trim().length, `${lang} ${id} a`).toBeGreaterThan(150);
      }
    }
    const page = read("src/app/faq/page.tsx");
    expect(page).toContain('id: "buy-y3t-coins"');
    expect(page).toContain('id: "coins-refunds-and-disputes"');
  });

  it("keeps the rules in every language: 18, 7 days, $200, no cash value; all sales final; chargeback", () => {
    for (const lang of LANGS) {
      const buy = FAQ_CONTENT[lang].items["buy-y3t-coins"].a;
      expect(buy, lang).toMatch(/18/);
      expect(buy, lang).toMatch(/\b7\b/);
      expect(buy, lang).toMatch(/200/);
      expect(buy, lang).toMatch(/4[.,]99/);
      expect(buy, lang).toMatch(/99[.,]99/);
      expect(FAQ_CONTENT[lang].items["coins-refunds-and-disputes"].a, lang).toMatch(/banc|banq|bank|Bank|benki|مصرف|बैंक/);
    }
  });

  it("marks the 'granted by YuKon3t, can't be bought' sentences in both entries, balanced, in every language", () => {
    for (const lang of LANGS) {
      for (const id of ["y3t-coins", "what-are-gifts-can-i-use"] as const) {
        const a = FAQ_CONTENT[lang].items[id].a;
        expect((a.match(/⟦/g) ?? []).length, `${lang} ${id} open`).toBe(1);
        expect((a.match(/⟧/g) ?? []).length, `${lang} ${id} close`).toBe(1);
        expect(a.indexOf("⟦"), `${lang} ${id} order`).toBeLessThan(a.indexOf("⟧"));
        const span = a.slice(a.indexOf("⟦") + 1, a.indexOf("⟧"));
        expect(span, `${lang} ${id} span`).toContain("YuKon3t");
        expect(span.length, `${lang} ${id} span length`).toBeLessThan(260);
        // Closed store: the text reads as before (markers only dropped). Open store: the sentence is gone, the rest stays.
        const closed = resolveCoinOrigin(a, false);
        const open = resolveCoinOrigin(a, true);
        expect(closed, `${lang} ${id}`).toBe(a.replace(/[⟦⟧]/g, ""));
        expect(open, `${lang} ${id}`).not.toContain(span);
        expect(open.length, `${lang} ${id}`).toBeLessThan(closed.length);
        expect(open, `${lang} ${id}`).not.toMatch(/[⟦⟧]/);
      }
    }
  });

  it("what-yukon3t-sells: closed text claims no coin sale, open text does, no marker leaks, in every language", () => {
    for (const lang of LANGS) {
      const a = FAQ_CONTENT[lang].items["what-yukon3t-sells"].a;
      for (const m of ["⟦", "⟧", "⟪", "⟫"]) expect((a.match(new RegExp(m, "g")) ?? []).length, `${lang} ${m}`).toBe(1);
      expect(a.indexOf("⟦"), lang).toBeLessThan(a.indexOf("⟧"));
      expect(a.indexOf("⟧"), lang).toBeLessThan(a.indexOf("⟪"));
      expect(a.indexOf("⟪"), lang).toBeLessThan(a.indexOf("⟫"));
      const closed = resolveCoinOrigin(a, false);
      const open = resolveCoinOrigin(a, true);
      for (const text of [closed, open]) expect(text, lang).not.toMatch(/[⟦⟧⟪⟫]/);
      // Closed: no mention of coins at all (every language keeps the product name "Y3T Coins" when it sells them).
      expect(closed, lang).not.toMatch(/Y3T|Coins|18/);
      expect(open, lang).toContain("Y3T Coins");
      expect(open, lang).toMatch(/18/);
      expect(open.length, lang).toBeGreaterThan(closed.length);
    }
  });

  it("resolveCoinOrigin keeps ⟪ ⟫ text only when open", () => {
    expect(resolveCoinOrigin("A. ⟦B. ⟧⟪C. ⟫D.", false)).toBe("A. B. D.");
    expect(resolveCoinOrigin("A. ⟦B. ⟧⟪C. ⟫D.", true)).toBe("A. C. D.");
  });

  it("resolveCoinOrigin only strips marked text", () => {
    expect(resolveCoinOrigin("A. ⟦B. ⟧C.", false)).toBe("A. B. C.");
    expect(resolveCoinOrigin("A. ⟦B. ⟧C.", true)).toBe("A. C.");
    expect(resolveCoinOrigin("no markers", true)).toBe("no markers");
  });
});

describe("legal text", () => {
  const terms = read("src/app/legal/terms/page.tsx");
  const privacy = read("src/app/legal/privacy/page.tsx");

  it("Terms 9A: virtual currency, no cash value, non-transferable, all sales final, clawback and lock, 18+, taxes", () => {
    expect(terms).toContain("9A. Digital gifts and challenges");
    expect(terms).toMatch(/Buying Y3T Coins\.<\/b>[^<]*Stripe/);
    expect(terms).toContain("virtual item");
    expect(terms).toMatch(/have no cash value, can&apos;t be transferred to anyone, sold, exchanged or cashed out/);
    expect(terms).toContain("<b>All sales are final.</b>");
    expect(terms).toContain("except where the law gives you a right to a refund");
    expect(terms).toMatch(/Refunds, chargebacks and your balance/);
    expect(terms).toContain("We never take your balance below zero");
    expect(terms).toContain("pause buying coins and sending gifts");
    expect(terms).toContain("You must be 18 or older");
    expect(terms).toMatch(/sales tax, VAT or similar tax/);
  });

  it("while the store is closed the old wording stays (coins can't be bought), so nothing claims a purchase today", () => {
    expect(terms).toContain("you can't buy them, and nothing entitles you to receive any");
    expect(terms).toContain("Gifts and Y3T Coins can't be bought with money");
    expect(privacy).toContain("Digital gifts and Y3T Coins are not sold");
  });

  it("Privacy: Stripe as the processor for coin purchases, only while the store is open", () => {
    expect(privacy).toContain("members buying Y3T Coins on our website");
    expect(privacy).toContain("Stripe receives your email address (for your receipt)");
    expect(privacy).toMatch(/coinStoreOpen && <HideInNativeApp>\{" and from members buying Y3T Coins/);
  });

  it("keeps the 'last updated' date in step with the sitemap's", () => {
    expect(terms).toContain("Last updated: December 7, 2026");
    expect(privacy).toContain("Last updated: December 14, 2026");
    expect(LEGAL_LAST_UPDATED["/legal/terms"]).toBe("2026-12-07");
    expect(LEGAL_LAST_UPDATED["/legal/privacy"]).toBe("2026-12-14");
  });
});

describe("the ad payment branch is untouched", () => {
  it("is byte-for-byte the block from before the coin store (hash of the source)", () => {
    const src = read("src/app/api/webhooks/stripe/route.ts");
    const block = src.slice(src.indexOf("  if (AD_PAYMENT_EVENTS.has(event.type)) {"), src.indexOf("  // Coin store (a separate branch"));
    expect(createHash("sha256").update(block).digest("hex")).toBe("cc838d4233a4a441543acd13b8495f8bcee8179fd5cae78994a65f9816c7e9f4");
  });
});

describe("gift lock, ledger and migrations", () => {
  it("a locked account can't send paid gifts (createGiftIntent checks coinStoreBlocked before spending)", () => {
    const gifts = read("src/app/actions/gifts.ts");
    const fn = gifts.slice(gifts.indexOf("export async function createGiftIntent"));
    expect(fn.indexOf("user.coinStoreBlocked")).toBeGreaterThan(0);
    expect(fn.indexOf("user.coinStoreBlocked")).toBeLessThan(fn.indexOf("spendCoinsOnGift"));
  });

  it("the enum values are in their own earlier migration; the table migration adds no enum value and deletes nothing", () => {
    const dirs = readdirSync(path.join(root, "prisma/migrations")).filter((d) => d.includes("coin_store"));
    expect(dirs).toEqual(["20261219120000_coin_store_enum_values", "20261219120100_coin_store"]);
    const enums = read(`prisma/migrations/${dirs[0]}/migration.sql`);
    const table = read(`prisma/migrations/${dirs[1]}/migration.sql`);
    const enumStatements = enums.split("\n").filter((l) => l.trim() && !l.trim().startsWith("--"));
    expect(enumStatements.every((l) => /^ALTER TYPE "(CoinLedgerKind|AuditAction)" ADD VALUE IF NOT EXISTS '[A-Z_]+';$/.test(l))).toBe(true);
    for (const v of ["PURCHASE", "CLAWBACK", "COIN_PURCHASE_REFUNDED", "COIN_CLAWBACK", "COIN_STORE_LOCKED", "COIN_STORE_UNLOCKED"]) expect(enums).toContain(`'${v}'`);
    expect(table).not.toMatch(/ADD VALUE/);
    expect(table).toContain("'REFUND_PENDING'");
    expect(read("prisma/schema.prisma")).toMatch(/enum CoinPurchaseStatus \{[^}]*REFUND_PENDING/);
    expect(table).not.toMatch(/\bDROP (TABLE|COLUMN|TYPE|INDEX)\b|\bDELETE FROM\b|\bTRUNCATE\b|\bUPDATE\s+"/i);
    // The only thing dropped is the ledger sign CHECK, re-added in the same migration to know the two new kinds.
    expect((table.match(/DROP CONSTRAINT/g) ?? []).length).toBe(1);
    expect(table).toContain("\"kind\" IN ('SPEND', 'CLAWBACK') AND \"amount\" < 0");
    expect(table).toContain("\"kind\" IN ('GRANT', 'REFUND', 'PURCHASE') AND \"amount\" > 0");
    expect(table).toContain('ADD COLUMN IF NOT EXISTS "coinStoreBlocked" BOOLEAN NOT NULL DEFAULT false');
  });

  it("the schema has the purchase table with unique Stripe ids, SetNull on the user, and the lock flag defaulting to false", () => {
    const schema = read("prisma/schema.prisma");
    const model = schema.slice(schema.indexOf("model CoinPurchase {"));
    const body = model.slice(0, model.indexOf("\n}\n"));
    expect(body).toMatch(/stripeSessionId\s+String\?\s+@unique/);
    expect(body).toMatch(/stripePaymentIntentId\s+String\?\s+@unique/);
    expect(body).toContain("onDelete: SetNull");
    expect(body).toMatch(/clawedBackCoins\s+Int\s+@default\(0\)/);
    expect(schema).toMatch(/coinStoreBlocked Boolean @default\(false\)/);
  });

  it("the ledger is only ever appended to: no code updates or deletes a CoinLedgerEntry", () => {
    for (const rel of ["src/lib/coin-wallet.ts", "src/lib/coin-reversal.ts", "src/lib/coin-webhook.ts", "src/app/actions/coin-purchases-admin.ts"]) {
      expect(read(rel), rel).not.toMatch(/coinLedgerEntry\.(update|updateMany|delete|deleteMany|upsert)\b/);
    }
  });

  it("every wallet change in the coin store is a guarded or locked write in a transaction", () => {
    const reversal = read("src/lib/coin-reversal.ts");
    expect(reversal).toContain("FOR UPDATE");
    expect(reversal).toMatch(/balance: \{ gte: take \}/);
    expect(read("src/lib/coin-wallet.ts")).toMatch(/balance: \{ lte: COIN_BALANCE_MAX - purchase\.coins \}/);
  });
});
