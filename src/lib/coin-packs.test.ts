import { describe, expect, it } from "vitest";
import {
  COIN_DAILY_SPEND_CAP_MINOR,
  COIN_PACKS,
  COIN_PACK_IDS,
  coinPackBaseCoins,
  coinPackById,
  formatCoinPackPrice,
} from "@/lib/coin-packs";
import { COIN_BALANCE_MAX } from "@/lib/coins";

// The owner's price table (2026-12-07): 100 base coins per $1, bonus 0 / 10 / 20 / 30 / 40 percent.
describe("COIN_PACKS", () => {
  it("is exactly the approved table", () => {
    expect(COIN_PACKS.map((p) => [p.id, p.coins, p.bonusCoins, p.webPriceMinor])).toEqual([
      ["pack_500", 500, 0, 499],
      ["pack_1100", 1100, 100, 999],
      ["pack_2400", 2400, 400, 1999],
      ["pack_6500", 6500, 1500, 4999],
      ["pack_14000", 14000, 4000, 9999],
    ]);
  });

  it("keeps the bonus split honest: base is 100 coins per dollar (rounded to the pack) and the bonus is 0/10/20/30/40 percent of it", () => {
    const percent = [0, 10, 20, 30, 40];
    COIN_PACKS.forEach((p, i) => {
      const base = coinPackBaseCoins(p);
      expect(base + p.bonusCoins).toBe(p.coins);
      expect(p.bonusCoins).toBe((base * percent[i]) / 100);
      expect(Math.abs(base - Math.round(p.webPriceMinor / 100) * 100)).toBeLessThanOrEqual(1);
    });
  });

  it("has unique ids, whole positive amounts, no native price yet, and every pack fits under the caps", () => {
    expect(new Set(COIN_PACK_IDS).size).toBe(COIN_PACKS.length);
    for (const p of COIN_PACKS) {
      expect(Number.isInteger(p.coins) && p.coins > 0).toBe(true);
      expect(Number.isInteger(p.webPriceMinor) && p.webPriceMinor > 0).toBe(true);
      expect(p.bonusCoins).toBeLessThan(p.coins);
      expect(p.iosPriceMinor).toBeNull();
      expect(p.androidPriceMinor).toBeNull();
      expect(p.coins).toBeLessThanOrEqual(COIN_BALANCE_MAX);
      expect(p.webPriceMinor).toBeLessThanOrEqual(COIN_DAILY_SPEND_CAP_MINOR);
    }
  });

  it("looks a pack up by id only, never by anything the browser could invent", () => {
    expect(coinPackById("pack_1100")?.coins).toBe(1100);
    for (const bad of ["", "pack_1", "PACK_500", "pack_500 ", undefined, null, 500, {}, ["pack_500"]]) expect(coinPackById(bad)).toBeNull();
  });

  it("formats prices", () => {
    expect(formatCoinPackPrice(499)).toBe("$4.99");
    expect(formatCoinPackPrice(9999)).toBe("$99.99");
  });
});
