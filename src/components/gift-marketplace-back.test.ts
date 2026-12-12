import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { decideBackControl, parentPathFor } from "@/lib/back-navigation";

// Back arrows on Home <- Settings <- Gift marketplace <- (category | history), all through the shared BackButton
// (step back through in-app history, else REPLACE to the page's parent; src/lib/back-navigation.ts).
const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");

describe("gift marketplace back arrows", () => {
  it("the marketplace home goes back to Settings, a category goes back to the marketplace, both via BackButton", () => {
    const src = read("src/components/gift-marketplace.tsx");
    expect(src).toContain('import { BackButton } from "@/components/back-button"');
    expect(src).toContain('<BackButton fallbackHref={category ? "/gift-marketplace" : "/settings"} />');
    expect(src.match(/<BackButton\b/g)).toHaveLength(1);
    // It sits above the header, so it never overlaps the title, balance, history or coin-store controls.
    expect(src.indexOf("<BackButton")).toBeLessThan(src.indexOf("<header"));
    // No parallel hand-rolled back link or history call.
    expect(src).not.toMatch(/router\.back\(|history\.back\(|m\.backToMarket/);
  });

  it("the history page goes back to the marketplace via BackButton", () => {
    const src = read("src/components/gift-history-view.tsx");
    expect(src).toContain('import { BackButton } from "@/components/back-button"');
    expect(src).toContain('<BackButton fallbackHref="/gift-marketplace" />');
    expect(src).not.toMatch(/router\.back\(|history\.back\(|m\.backToMarket/);
  });

  it("Settings goes back to Home via BackButton", () => {
    const src = read("src/app/settings/page.tsx");
    expect(src).toContain('<BackButton fallbackHref="/home"');
  });

  it("the targets match the shared rule: history when there is an in-app page behind, else a replace to the parent", () => {
    expect(decideBackControl({ inAppDepth: 1, fallbackHref: "/settings" })).toEqual({ kind: "history" });
    expect(decideBackControl({ inAppDepth: 0, fallbackHref: "/settings" })).toEqual({ kind: "replace", path: "/settings" });
    // The Android hardware Back (no history) lands on the same parents as the arrows' fallbacks.
    expect(parentPathFor("/gift-marketplace", "me")).toBe("/settings");
    expect(parentPathFor("/gift-marketplace/history", "me")).toBe("/gift-marketplace");
    expect(parentPathFor("/gift-marketplace/flowers", "me")).toBe("/gift-marketplace");
    expect(parentPathFor("/settings", "me")).toBe("/home");
  });

  it("BackButton keeps the mirrored arrow and a translated label", () => {
    const src = read("src/components/back-button.tsx");
    expect(src).toContain("rtl:-scale-x-100");
    expect(src).toContain("t.common.back");
  });
});
