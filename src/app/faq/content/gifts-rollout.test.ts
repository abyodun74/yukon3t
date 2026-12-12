import { describe, expect, it } from "vitest";
import { FAQ_CONTENT } from "@/app/faq/content";
import { resolveCoinOrigin } from "@/app/faq/content/coin-origin";
import { resolveGiftsRollout } from "@/app/faq/content/gifts-rollout";

// The GIFTS_OPEN markers in the FAQ translations: ⦃ ⦄ = only while gifts are rolling out (switch off), ⦅ ⦆ = only once
// gifts are open to every member. Off must read exactly as before the switch existed (markers only dropped).

const LANGS = Object.keys(FAQ_CONTENT) as (keyof typeof FAQ_CONTENT)[];

describe("resolveGiftsRollout", () => {
  it("keeps ⦃ ⦄ text only while closed and ⦅ ⦆ text only when open", () => {
    expect(resolveGiftsRollout("A. ⦃B. ⦄⦅C. ⦆D.", false)).toBe("A. B. D.");
    expect(resolveGiftsRollout("A. ⦃B. ⦄⦅C. ⦆D.", true)).toBe("A. C. D.");
  });
  it("leaves unmarked text and the coin store's markers alone", () => {
    expect(resolveGiftsRollout("no markers", true)).toBe("no markers");
    expect(resolveGiftsRollout("A⟦B⟧⟪C⟫", true)).toBe("A⟦B⟧⟪C⟫");
    expect(resolveGiftsRollout("A⟦B⟧⟪C⟫", false)).toBe("A⟦B⟧⟪C⟫");
  });
});

describe("what-are-gifts-can-i-use in every translation", () => {
  it("covers the eight translated languages", () => {
    expect([...LANGS].sort()).toEqual(["ar", "de", "es", "fr", "hi", "it", "pt", "sw"]);
  });

  for (const lang of LANGS) {
    it(`${lang}: one balanced pair of each, closed before open, and both states clean`, () => {
      const a = FAQ_CONTENT[lang].items["what-are-gifts-can-i-use"].a;
      for (const m of ["⦃", "⦄", "⦅", "⦆"]) expect((a.match(new RegExp(m, "g")) ?? []).length, `${lang} ${m}`).toBe(1);
      expect(a.indexOf("⦃")).toBeLessThan(a.indexOf("⦄"));
      expect(a.indexOf("⦄")).toBeLessThan(a.indexOf("⦅"));
      expect(a.indexOf("⦅")).toBeLessThan(a.indexOf("⦆"));
      // The open sentence directly replaces the rollout one.
      expect(a.indexOf("⦄") + 1).toBe(a.indexOf("⦅"));
      const closedSpan = a.slice(a.indexOf("⦃") + 1, a.indexOf("⦄"));
      const openSpan = a.slice(a.indexOf("⦅") + 1, a.indexOf("⦆"));
      for (const span of [closedSpan, openSpan]) {
        expect(span.endsWith(" "), `${lang} span ends with a space`).toBe(true);
        expect(span.length).toBeGreaterThan(40);
        expect(span.length).toBeLessThan(260);
      }
      for (const storeOpen of [false, true]) {
        const base = resolveCoinOrigin(a, storeOpen);
        const closed = resolveGiftsRollout(base, false);
        const open = resolveGiftsRollout(base, true);
        // Closed: exactly the old text (only the markers are gone).
        expect(closed).toBe(base.replace(/⦅[^⦆]*⦆/, "").replace(/[⦃⦄]/g, ""));
        expect(closed).toContain(closedSpan);
        expect(closed).not.toContain(openSpan);
        expect(open).toContain(openSpan);
        expect(open).not.toContain(closedSpan);
        for (const text of [closed, open]) expect(text).not.toMatch(/[⦃⦄⦅⦆⟦⟧⟪⟫]/);
      }
    });
  }

  it("no other FAQ answer or question carries these markers", () => {
    for (const lang of LANGS) {
      for (const [id, item] of Object.entries(FAQ_CONTENT[lang].items)) {
        if (id === "what-are-gifts-can-i-use") continue;
        expect(`${item.q} ${item.a}`, `${lang} ${id}`).not.toMatch(/[⦃⦄⦅⦆]/);
      }
      expect(FAQ_CONTENT[lang].items["what-are-gifts-can-i-use"].q, lang).not.toMatch(/[⦃⦄⦅⦆]/);
    }
  });
});
