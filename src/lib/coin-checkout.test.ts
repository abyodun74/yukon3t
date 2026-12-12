import { beforeEach, describe, expect, it, vi } from "vitest";

// reserveCoinPurchase (src/lib/coin-checkout.ts): the duplicate-purchase guard runs under the per-account advisory lock,
// before the limits and before anything is created. The transaction is a fake that records the order of calls; no database.

const calls: string[] = [];
let open: { id: string; coins: number; amountMinor: number; createdAt: Date } | null = null;
const findFirst = vi.fn(async (args: unknown) => {
  calls.push("findFirst");
  void args;
  return open;
});
const create = vi.fn(async () => {
  calls.push("create");
  return { id: "cp_new" };
});
const tx = {
  $executeRaw: vi.fn(async () => {
    calls.push("lock");
    return 1;
  }),
  coinPurchase: {
    findFirst,
    count: vi.fn(async () => 0),
    aggregate: vi.fn(async () => ({ _sum: { amountMinor: 0 } })),
    create,
  },
  coinWallet: { findUnique: vi.fn(async () => ({ balance: 0 })) },
};
vi.mock("@/lib/prisma", () => ({ prisma: { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } }));

const { reserveCoinPurchase, openCoinPurchaseWhere, COIN_OPEN_PURCHASE_WINDOW_MS, COIN_DELAYED_PAYMENT_WINDOW_MS } = await import("./coin-checkout");
const { COIN_PACKS, COIN_CHECKOUT_TTL_SECONDS } = await import("./coin-packs");

beforeEach(() => {
  calls.length = 0;
  open = null;
  findFirst.mockClear();
  create.mockClear();
});

describe("reserveCoinPurchase: open purchase guard", () => {
  it("creates the purchase when nothing is open, after taking the lock and checking", async () => {
    const now = new Date("2026-12-11T12:00:00Z");
    expect(await reserveCoinPurchase("u1", COIN_PACKS[0], now)).toEqual({ outcome: "reserved", purchaseId: "cp_new" });
    expect(calls[0]).toBe("lock");
    expect(calls.indexOf("findFirst")).toBeLessThan(calls.indexOf("create"));
    expect(findFirst).toHaveBeenCalledWith({
      where: openCoinPurchaseWhere("u1", now),
      orderBy: { createdAt: "desc" },
      select: { id: true, coins: true, amountMinor: true, createdAt: true },
    });
  });

  it("refuses with the open purchase (safe fields only) and creates nothing", async () => {
    open = { id: "cp_old", coins: 1100, amountMinor: 999, createdAt: new Date() };
    expect(await reserveCoinPurchase("u1", COIN_PACKS[0], new Date())).toEqual({ outcome: "open_purchase", purchase: open });
    expect(create).not.toHaveBeenCalled();
    expect(calls).toEqual(["lock", "findFirst"]);
  });

  it("an open purchase is PENDING, the account's own, and young enough that its Checkout may still be paid (session id or not), or completed and still paying (bounded)", () => {
    const now = new Date("2026-12-11T12:00:00Z");
    const where = openCoinPurchaseWhere("u1", now);
    expect(where).toEqual({
      userId: "u1",
      status: "PENDING",
      OR: [
        { createdAt: { gte: new Date(now.getTime() - COIN_OPEN_PURCHASE_WINDOW_MS) } },
        { stripePaymentIntentId: { not: null }, createdAt: { gte: new Date(now.getTime() - COIN_DELAYED_PAYMENT_WINDOW_MS) } },
      ],
    });
    expect(where).not.toHaveProperty("stripeSessionId");
    expect(COIN_DELAYED_PAYMENT_WINDOW_MS).toBe(30 * 24 * 60 * 60 * 1000);
    expect(COIN_OPEN_PURCHASE_WINDOW_MS).toBeGreaterThan(COIN_CHECKOUT_TTL_SECONDS * 1000);
    expect(COIN_OPEN_PURCHASE_WINDOW_MS).toBeLessThanOrEqual(COIN_CHECKOUT_TTL_SECONDS * 1000 + 10 * 60 * 1000);
  });
});
