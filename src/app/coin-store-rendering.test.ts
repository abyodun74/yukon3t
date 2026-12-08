import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";
import type { Locale } from "@/lib/i18n/locales";

// Renders the real FAQ, Terms and Privacy pages with the coin store closed and open, so the public text is checked to be
// accurate in BOTH states: closed = nothing says coins can be bought; open (COIN_STORE=all AND gifts open to everyone) =
// the purchase entries and terms appear and the "can't be bought" sentences are gone.

// Each test re-imports the FAQ, Terms and Privacy pages from scratch (vi.resetModules), which is slow when the whole suite
// runs in parallel; same approach as chat-media-csp.test.ts.
vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

let locale: Locale = "en";
let giftsOpen = false;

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
vi.mock("@/lib/gifts", async (original) => ({
  ...(await original<typeof import("@/lib/gifts")>()),
  giftsEnabledFor: (u: { isAdmin: boolean; isGuestPreview?: boolean } | null) => Boolean(u && !u.isGuestPreview && (giftsOpen || u.isAdmin)),
}));

async function pages(storeOn: boolean) {
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.stubEnv("COIN_STORE", storeOn ? "all" : "");
  giftsOpen = storeOn;
  const [faq, terms, privacy] = await Promise.all([import("./faq/page"), import("./legal/terms/page"), import("./legal/privacy/page")]);
  return {
    faq: async (l: Locale = "en") => {
      locale = l;
      return renderToStaticMarkup(await faq.default());
    },
    terms: () => renderToStaticMarkup(terms.default()),
    privacy: () => renderToStaticMarkup(privacy.default()),
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  locale = "en";
});

describe("the coin store is closed (the default)", () => {
  it("the FAQ says coins can't be bought and has no purchase entries, in English and German", async () => {
    const p = await pages(false);
    const en = await p.faq("en");
    expect(en).toContain("you can&#x27;t buy them");
    expect(en).toContain("there is no way to buy coins or gifts with money");
    expect(en).not.toContain("How do I buy Y3T Coins?");
    expect(en).not.toContain("Can I get a refund for coins I bought?");
    expect(en).not.toMatch(/[⟦⟧]/);
    const de = await p.faq("de");
    expect(de).toContain("du kannst sie nicht kaufen");
    expect(de).not.toContain("Wie kaufe ich Y3T Coins?");
    expect(de).not.toMatch(/[⟦⟧]/);
  });

  it("the 'What does YuKon3t sell?' entry names only advertising, in every language, with no markers and no JSON-LD copy", async () => {
    const p = await pages(false);
    const en = await p.faq("en");
    expect(en).toContain("What does YuKon3t sell?");
    expect(en).toContain("YuKon3t is free to use. The only thing we sell is advertising campaigns for businesses. We don&#x27;t sell physical goods or subscriptions.");
    expect(en).not.toContain("The only things we sell");
    expect(en).not.toContain("in-app virtual currency");
    expect(en).not.toMatch(/[⟦⟧⟪⟫]/);
    expect(en).not.toContain("all sales are final");
    const de = await p.faq("de");
    expect(de).toContain("Was verkauft YuKon3t?");
    expect(de).toContain("Werbekampagnen für Unternehmen. Wir verkaufen keine physischen Waren");
    expect(de).not.toContain("virtuelle In-App-Währung");
    for (const l of ["es", "fr", "pt", "ar", "it", "hi", "sw"] as const) {
      const html = await p.faq(l);
      expect(html, l).toContain("what-yukon3t-sells");
      expect(html, l).not.toMatch(/[⟦⟧⟪⟫]/);
    }
    // The Advertising section is left out of the structured data (it is hidden in the iOS app), so the entry is too.
    const ld = en.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1] ?? "";
    expect(ld).not.toContain("What does YuKon3t sell?");
  });

  it("the Terms and Privacy say nothing is sold and carry no purchase terms", async () => {
    const p = await pages(false);
    const terms = p.terms();
    expect(terms).toContain("you can&#x27;t buy them");
    expect(terms).not.toContain("Buying Y3T Coins.");
    expect(terms).not.toContain("All sales are final");
    const privacy = p.privacy();
    expect(privacy).toContain("Digital gifts and Y3T Coins are not sold");
    expect(privacy).not.toContain("buying Y3T Coins on our website");
    expect(privacy).not.toContain("Coin purchases");
  });
});

describe("the coin store is open to everyone (COIN_STORE=all and gifts open)", () => {
  it("the FAQ explains buying and refunds in every language shown, and drops the 'can't be bought' sentences", async () => {
    const p = await pages(true);
    const en = await p.faq("en");
    expect(en).toContain("How do I buy Y3T Coins?");
    expect(en).toContain("Can I get a refund for coins I bought?");
    expect(en).not.toContain("you can&#x27;t buy them");
    expect(en).not.toContain("there is no way to buy coins or gifts with money");
    expect(en).toContain("Paid gifts are sent with Y3T Coins. The kind words");
    for (const l of ["es", "fr", "pt", "ar", "de", "it", "hi", "sw"] as const) {
      const html = await p.faq(l);
      expect(html, l).not.toMatch(/[⟦⟧]/);
      expect(html, l).toContain("buy-y3t-coins");
      expect(html, l).toContain("coins-refunds-and-disputes");
    }
  });

  it("the 'What does YuKon3t sell?' entry also says Y3T Coins are sold, in every language, with no markers", async () => {
    const p = await pages(true);
    const en = await p.faq("en");
    expect(en).toContain("The only things we sell are advertising campaigns for businesses and Y3T Coins.");
    expect(en).toContain("all sales are final except where the law requires otherwise. We don&#x27;t sell physical goods or subscriptions.");
    expect(en).not.toContain("The only thing we sell is");
    expect(en).not.toMatch(/[⟦⟧⟪⟫]/);
    const de = await p.faq("de");
    expect(de).toContain("Werbekampagnen für Unternehmen und Y3T Coins. Münzen sind");
    expect(de).not.toContain("Das Einzige, was wir verkaufen, sind Werbekampagnen für Unternehmen. Münzen");
    for (const l of ["es", "fr", "pt", "ar", "it", "hi", "sw"] as const) {
      const html = await p.faq(l);
      expect(html, l).toContain("what-yukon3t-sells");
      expect(html, l).toContain("Y3T Coins");
      expect(html, l).not.toMatch(/[⟦⟧⟪⟫]/);
    }
  });

  it("the Terms and Privacy carry the purchase terms and Stripe as the processor", async () => {
    const p = await pages(true);
    const terms = p.terms();
    expect(terms).toContain("Buying Y3T Coins.");
    expect(terms).toContain("All sales are final.");
    expect(terms).toContain("We never take your balance below zero");
    expect(terms).not.toContain("you can&#x27;t buy them");
    expect(terms).not.toContain("Gifts and Y3T Coins can&#x27;t be bought with money");
    const privacy = p.privacy();
    expect(privacy).toContain("members buying Y3T Coins on our website");
    expect(privacy).toContain("Coin purchases");
    expect(privacy).not.toContain("Digital gifts and Y3T Coins are not sold");
  });
});

describe("`all` while gifts are still admin-only is not public: the text stays closed", () => {
  it("renders the closed wording", async () => {
    vi.resetModules();
    vi.unstubAllEnvs();
    vi.stubEnv("COIN_STORE", "all");
    giftsOpen = false;
    const terms = (await import("./legal/terms/page")).default;
    const html = renderToStaticMarkup(terms());
    expect(html).not.toContain("Buying Y3T Coins.");
    expect(html).toContain("you can&#x27;t buy them");
  });
});
