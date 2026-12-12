import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";
import type { Locale } from "@/lib/i18n/locales";

// Renders the real FAQ, Terms and Privacy pages with the GIFTS_OPEN switch off and on (the real giftsEnabledFor, no
// mock), with the coin store held at COIN_STORE=admin (the owner's decision) or unset. Off: the old "rolling out
// gradually" wording, byte-for-byte. On: gifts are open to every member, and coins still can't be bought (the store is
// not public, so nothing about buying appears).

// Each test re-imports the pages from scratch (vi.resetModules), slow when the whole suite runs in parallel; same
// approach as coin-store-rendering.test.ts.
vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

let locale: Locale = "en";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/storage", () => ({ isViewOnceConfigured: () => true, isChatBucketConfigured: () => true }));
vi.mock("@/lib/i18n/server", () => ({
  getLocale: async () => locale,
  getSeoLocaleOverride: async () => null,
  getDictionary: async () => DICTIONARIES[locale],
}));
vi.mock("@/components/back-button", () => ({ BackButton: () => null }));
vi.mock("@/components/hide-in-ios-app", () => ({ HideInIosApp: ({ children }: { children: unknown }) => children }));
vi.mock("@/components/hide-in-native-app", () => ({ HideInNativeApp: ({ children }: { children: unknown }) => children }));

const LANGS = ["en", "es", "fr", "pt", "ar", "de", "it", "hi", "sw"] as const;
const ROLLOUT_EN = "Gifts are rolling out gradually, so you may not see them yet: a gift can only be sent between two people who both have gifts.";
const OPEN_EN = "Gifts are open to every member; sending one needs a verified account, and the rules below say who can send and receive them.";
const ROLLOUT_DE = "Geschenke werden nach und nach eingeführt, deshalb siehst du sie vielleicht noch nicht";
const OPEN_DE = "Geschenke stehen allen Mitgliedern offen";

async function pages(env: { giftsOpen?: string; coinStore?: string }) {
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.stubEnv("GIFTS_OPEN", env.giftsOpen);
  vi.stubEnv("COIN_STORE", env.coinStore);
  const [faq, terms, privacy] = await Promise.all([import("./faq/page"), import("./legal/terms/page"), import("./legal/privacy/page")]);
  return {
    faq: async (l: Locale = "en") => {
      locale = l;
      // Visible text only: React separates adjacent text nodes with empty comments.
      return renderToStaticMarkup(await faq.default()).replace(/<!-- -->/g, "");
    },
    terms: () => renderToStaticMarkup(terms.default()).replace(/<!-- -->/g, ""),
    privacy: () => renderToStaticMarkup(privacy.default()).replace(/<!-- -->/g, ""),
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  locale = "en";
});

for (const off of [undefined, "", "admin"]) {
  describe(`GIFTS_OPEN=${JSON.stringify(off)} (off) with COIN_STORE=admin: the old text`, () => {
    it("the FAQ says gifts are rolling out, coins can't be bought, and no marker leaks in any language", async () => {
      const p = await pages({ giftsOpen: off, coinStore: "admin" });
      const en = await p.faq("en");
      expect(en).toContain(`${ROLLOUT_EN} Paid gifts are sent with Y3T Coins, which are granted by YuKon3t`);
      expect(en).not.toContain(OPEN_EN);
      expect(en).toContain("you can&#x27;t buy them");
      expect(en).not.toContain("How do I buy Y3T Coins?");
      const de = await p.faq("de");
      expect(de).toContain(ROLLOUT_DE);
      expect(de).not.toContain(OPEN_DE);
      for (const l of LANGS) expect(await p.faq(l), l).not.toMatch(/[⦃⦄⦅⦆⟦⟧⟪⟫]/);
    });

    it("the Terms and Privacy keep the rolling-out wording", async () => {
      const p = await pages({ giftsOpen: off, coinStore: "admin" });
      const terms = p.terms();
      expect(terms).toContain("YuKon3t is rolling out digital gifts");
      expect(terms).not.toContain("YuKon3t offers digital gifts");
      expect(terms).toContain("you can&#x27;t buy them");
      const privacy = p.privacy();
      expect(privacy).toContain("(gifts are rolling out gradually and are not yet available to everyone; nothing about them is sold for money");
    });
  });
}

describe("GIFTS_OPEN=all with COIN_STORE=admin (the planned rollout): gifts open, coins still not for sale", () => {
  it("the FAQ says gifts are open to every member in every language, still says coins can't be bought, no purchase entries", async () => {
    const p = await pages({ giftsOpen: "all", coinStore: "admin" });
    const en = await p.faq("en");
    expect(en).toContain(`${OPEN_EN} Paid gifts are sent with Y3T Coins, which are granted by YuKon3t`);
    expect(en).not.toContain("Gifts are rolling out gradually");
    expect(en).toContain("you can&#x27;t buy them");
    expect(en).toContain("there is no way to buy coins or gifts with money");
    expect(en).not.toContain("How do I buy Y3T Coins?");
    expect(en).not.toContain("Can I get a refund for coins I bought?");
    const de = await p.faq("de");
    expect(de).toContain(OPEN_DE);
    expect(de).not.toContain(ROLLOUT_DE);
    expect(de).toContain("du kannst sie nicht kaufen");
    for (const l of LANGS) {
      const html = await p.faq(l);
      expect(html, l).not.toMatch(/[⦃⦄⦅⦆⟦⟧⟪⟫]/);
      expect(html, l).not.toContain("How do I buy Y3T Coins?");
    }
  });

  it("the Terms and Privacy drop the rolling-out wording and keep 'can't be bought'", async () => {
    const p = await pages({ giftsOpen: "all", coinStore: "admin" });
    const terms = p.terms();
    expect(terms).toContain("YuKon3t offers digital gifts (stickers, profile frames, badges, live-stream effects and boxes of them) and challenges to its members, and we may change, limit, pause or withdraw them, or any individual gift, at any time. Gifts and Y3T Coins can&#x27;t be bought with money");
    expect(terms).not.toContain("YuKon3t is rolling out digital gifts");
    expect(terms).toContain("you can&#x27;t buy them");
    expect(terms).not.toContain("Buying Y3T Coins.");
    const privacy = p.privacy();
    expect(privacy).toContain("<b>Gifts and challenges</b> (nothing about them is sold for money: paid gifts are sent with Y3T Coins, which YuKon3t grants):");
    expect(privacy).not.toContain("gifts are rolling out gradually");
    expect(privacy).toContain("Digital gifts and Y3T Coins are not sold");
    expect(privacy).not.toContain("Coin purchases");
  });
});

describe("GIFTS_OPEN=all with COIN_STORE unset: same open gift text, store still closed", () => {
  it("renders the open gift wording and the closed store wording", async () => {
    const p = await pages({ giftsOpen: "all", coinStore: undefined });
    const en = await p.faq("en");
    expect(en).toContain(OPEN_EN);
    expect(en).toContain("you can&#x27;t buy them");
    expect(p.terms()).toContain("YuKon3t offers digital gifts");
    expect(p.terms()).not.toContain("Buying Y3T Coins.");
  });
});
