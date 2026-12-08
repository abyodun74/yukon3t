import { describe, expect, it } from "vitest";
import { coinDisputeCreditVerdict, coinPaymentVerdict } from "@/lib/coin-payment";

const purchase = { stripeSessionId: "cs_1", amountMinor: 999, currency: "usd" };
const paid = { id: "cs_1", payment_status: "paid", amount_total: 999, amount_subtotal: 999, currency: "usd", total_details: { amount_tax: 0, amount_discount: 0 } };

describe("coinPaymentVerdict", () => {
  it("is paid for this purchase's session, paid in full in its currency", () => {
    expect(coinPaymentVerdict(paid, purchase)).toBe("paid");
    expect(coinPaymentVerdict({ ...paid, currency: "USD" }, purchase)).toBe("paid");
  });

  it("accepts the price with tax added on top (exclusive) when Stripe reports that tax", () => {
    expect(coinPaymentVerdict({ ...paid, amount_total: 1079, total_details: { amount_tax: 80, amount_discount: 0 } }, purchase)).toBe("paid");
  });

  it("accepts tax that is inside the price (inclusive): total equals the price", () => {
    expect(coinPaymentVerdict({ ...paid, total_details: { amount_tax: 83, amount_discount: 0 } }, purchase)).toBe("paid");
  });

  it("refuses a total above the price by more than the reported tax", () => {
    expect(coinPaymentVerdict({ ...paid, amount_total: 1079, total_details: { amount_tax: 10 } }, purchase)).toBe("mismatch");
    expect(coinPaymentVerdict({ ...paid, amount_total: 1000 }, purchase)).toBe("mismatch");
  });

  it("refuses any discount, a lower total, a different subtotal, amount or currency", () => {
    expect(coinPaymentVerdict({ ...paid, amount_total: 899, total_details: { amount_discount: 100 } }, purchase)).toBe("mismatch");
    expect(coinPaymentVerdict({ ...paid, amount_total: 1 }, purchase)).toBe("mismatch");
    expect(coinPaymentVerdict({ ...paid, amount_subtotal: 499 }, purchase)).toBe("mismatch");
    expect(coinPaymentVerdict({ ...paid, amount_total: null }, purchase)).toBe("mismatch");
    expect(coinPaymentVerdict({ ...paid, currency: "eur" }, purchase)).toBe("mismatch");
    expect(coinPaymentVerdict({ ...paid, currency: null }, purchase)).toBe("mismatch");
  });

  it("without a subtotal the total must equal the price exactly", () => {
    const { amount_subtotal: _unused, ...noSubtotal } = paid;
    void _unused;
    expect(coinPaymentVerdict(noSubtotal, purchase)).toBe("paid");
    expect(coinPaymentVerdict({ ...noSubtotal, amount_total: 1000, total_details: { amount_tax: 1 } }, purchase)).toBe("mismatch");
  });

  it("refuses another session's id, or a purchase with no session recorded", () => {
    expect(coinPaymentVerdict({ ...paid, id: "cs_other" }, purchase)).toBe("mismatch");
    expect(coinPaymentVerdict(paid, { ...purchase, stripeSessionId: null })).toBe("mismatch");
  });

  it("waits for the money on a delayed payment method", () => {
    expect(coinPaymentVerdict({ ...paid, payment_status: "unpaid" }, purchase)).toBe("awaiting_payment");
    expect(coinPaymentVerdict({ ...paid, payment_status: "no_payment_required" }, purchase)).toBe("awaiting_payment");
  });
});

describe("coinDisputeCreditVerdict", () => {
  const sold = { packId: "pack_1100", coins: 1100, bonusCoins: 100, amountMinor: 999, currency: "usd" };
  it("accepts a stored purchase that is exactly our pack, with a disputed charge in usd covering the price (tax on top is fine)", () => {
    expect(coinDisputeCreditVerdict(sold, { amount: 999, currency: "usd" })).toBe("ok");
    expect(coinDisputeCreditVerdict(sold, { amount: 1079, currency: "USD" })).toBe("ok");
  });
  it("refuses a pack that isn't ours or was changed (id, coins, bonus, price), and any other currency", () => {
    for (const bad of [{ packId: "pack_x" }, { coins: 5000 }, { bonusCoins: 0 }, { amountMinor: 1 }, { currency: "eur" }]) {
      expect(coinDisputeCreditVerdict({ ...sold, ...bad }, { amount: 999, currency: "usd" }), JSON.stringify(bad)).toBe("mismatch");
    }
    expect(coinDisputeCreditVerdict(sold, { amount: 999, currency: "eur" })).toBe("mismatch");
    expect(coinDisputeCreditVerdict(sold, { amount: 999, currency: null })).toBe("mismatch");
  });
  it("refuses a disputed amount below the price, or none", () => {
    expect(coinDisputeCreditVerdict(sold, { amount: 998, currency: "usd" })).toBe("mismatch");
    expect(coinDisputeCreditVerdict(sold, { amount: null, currency: "usd" })).toBe("mismatch");
  });
});
