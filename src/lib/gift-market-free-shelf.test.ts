import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { selectFreeShelf } from "@/lib/gift-market";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";
import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";

const read = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");
const today = { month: 12, day: 1 };

type Row = Parameters<typeof selectFreeShelf>[0][number];
function row(sku: string, over: Partial<Row> = {}, itemOver: Partial<Row["items"][number]["item"]> = {}): Row {
  return {
    sku,
    webPriceMinor: 0,
    occasionTags: ["appreciation"],
    availableFrom: null,
    availableUntil: null,
    items: [{ item: { slug: sku, kind: "STICKER", assetKey: sku, sortOrder: 0, active: true, availableFrom: null, availableUntil: null, ...itemOver } }],
    ...over,
  };
}

describe("the marketplace Free shelf", () => {
  it("keeps only eligible free gifts, in catalog order", () => {
    const shelf = selectFreeShelf(
      [
        row("free.a"),
        row("paid.x", { webPriceMinor: 99 }),
        row("award.y", { occasionTags: [] }),
        row("free.off", {}, { active: false }),
        row("free.empty", { items: [] }),
        row("free.b"),
      ],
      today,
    );
    expect(shelf.map((g) => g.sku)).toEqual(["free.a", "free.b"]);
    expect(shelf[0]).toEqual({ sku: "free.a", items: [{ slug: "free.a", kind: "STICKER", assetKey: "free.a" }] });
  });

  it("leaves out a gift that is out of season", () => {
    const out = row("free.winter", { availableFrom: "06-01", availableUntil: "06-30" });
    expect(selectFreeShelf([out], today)).toEqual([]);
  });

  it("is loaded by its own query and the paid query stays paid-only", () => {
    const data = read("src/lib/gift-market-data.ts");
    expect(data).toContain("category: { not: null }, tier: { not: null }, coinPrice: { not: null }");
    expect(data).toMatch(/webPriceMinor: 0, items: \{ some: \{\} \}/);
    expect(data).toContain("selectFreeShelf(freeRows, today)");
    expect(data).not.toMatch(/as GiftCategoryName\)?\s*;[\s\S]*free/);
  });

  it("sends a free gift through sendFreeGift, never createGiftIntent", () => {
    const sheet = read("src/components/gift-market-send-sheet.tsx");
    expect(sheet).toMatch(/if \(!paid\) \{\s*const free = await sendFreeGift\(gift\.sku, recipient\.id/);
    expect(sheet.indexOf("sendFreeGift(gift.sku")).toBeLessThan(sheet.indexOf("createGiftIntent(gift.sku"));
  });

  it("shows the shelf from its own data on the home page only", () => {
    expect(read("src/app/gift-marketplace/page.tsx")).toContain("freeGifts={data.freeGifts}");
    expect(read("src/app/gift-marketplace/[category]/page.tsx")).toContain("freeGifts={[]}");
    expect(read("src/components/gift-marketplace.tsx")).toContain("freeGifts.find");
  });

  it.each(SUPPORTED_LOCALES)("words the shelf in %s", (locale) => {
    const m = DICTIONARIES[locale].gifts.market;
    expect(m.freeHeading.length).toBeGreaterThan(0);
    expect(m.freeIntro.length).toBeGreaterThan(0);
  });
});
