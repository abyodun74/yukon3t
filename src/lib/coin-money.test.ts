import { beforeEach, describe, expect, it, vi } from "vitest";

// The money half of the coin store against an in-memory database whose $transaction rolls back on a throw:
// creditCoinPurchase (src/lib/coin-wallet.ts: idempotent, guarded PENDING -> PAID, concurrent, balance cap, deleted
// buyer) and reverseCoinPurchase / restoreCoinPurchaseAfterDispute / clawbackShortfall (src/lib/coin-reversal.ts: partial,
// full and zero-balance clawbacks, a refund that arrives before the credit, duplicate deliveries, the dispute lock).

type Wallet = { userId: string; balance: number };
type Purchase = {
  id: string;
  userId: string | null;
  packId: string;
  bonusCoins: number;
  amountMinor: number;
  currency: string;
  coins: number;
  status: string;
  stripeSessionId: string | null;
  stripePaymentIntentId: string | null;
  stripeChargeId: string | null;
  paidAt: Date | null;
  refundedAt: Date | null;
  clawedBackCoins: number;
  shortfallCoins: number;
  disputeClawedBackCoins: number;
  disputeShortfallCoins: number;
};
type Ledger = { id: string; userId: string; kind: string; amount: number; balanceAfter: number; idempotencyKey: string; purchaseId?: string | null };
type Num = number | { increment?: number; decrement?: number };

let db: { wallets: Map<string, Wallet>; purchases: Purchase[]; ledger: Ledger[]; audit: Record<string, unknown>[]; users: Map<string, { id: string; coinStoreBlocked: boolean }> };
let seq = 0;
let failNextLedgerCreate = false;

class UniqueError extends Error {
  code = "P2002";
}

function snapshot() {
  return structuredClone({
    wallets: [...db.wallets.entries()],
    purchases: db.purchases,
    ledger: db.ledger,
    audit: db.audit,
    users: [...db.users.entries()],
  });
}
function restore(snap: ReturnType<typeof snapshot>) {
  db = { wallets: new Map(snap.wallets), purchases: snap.purchases, ledger: snap.ledger, audit: snap.audit, users: new Map(snap.users) };
}
function apply(row: Record<string, unknown>, data: Record<string, unknown>) {
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === "object" && !(v instanceof Date)) {
      const n = v as { increment?: number; decrement?: number };
      if (n.increment !== undefined) row[k] = (row[k] as number) + n.increment;
      else if (n.decrement !== undefined) row[k] = (row[k] as number) - n.decrement;
    } else if (v !== undefined) {
      row[k] = v;
    }
  }
}
// Equality per field, plus the two Prisma shapes the coin code uses in a where: OR: [...] and { gt: n }.
const matchValue = (actual: unknown, cond: unknown) =>
  cond !== null && typeof cond === "object" && !(cond instanceof Date) && "gt" in cond
    ? typeof actual === "number" && actual > (cond as { gt: number }).gt
    : actual === cond;
const matchPurchase = (p: Purchase, where: Record<string, unknown>): boolean =>
  Object.entries(where).every(([k, v]) =>
    k === "OR"
      ? (v as Record<string, unknown>[]).some((w) => matchPurchase(p, w))
      : matchValue((p as unknown as Record<string, unknown>)[k], v),
  );

const client = {
  coinPurchase: {
    findUnique: async ({ where }: { where: { id?: string; stripePaymentIntentId?: string } }) => {
      const p = db.purchases.find((x) => (where.id ? x.id === where.id : x.stripePaymentIntentId === where.stripePaymentIntentId));
      return p ? { ...p } : null;
    },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const rows = db.purchases.filter((p) => matchPurchase(p, where));
      for (const r of rows) {
        if (typeof data.stripePaymentIntentId === "string" && db.purchases.some((o) => o !== r && o.stripePaymentIntentId === data.stripePaymentIntentId)) {
          throw new UniqueError("dup pi");
        }
        apply(r as unknown as Record<string, unknown>, data);
      }
      return { count: rows.length };
    },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      apply(db.purchases.find((p) => p.id === where.id)! as unknown as Record<string, unknown>, data);
      return { id: where.id };
    },
    count: async ({ where }: { where: Record<string, unknown> }) => db.purchases.filter((p) => matchPurchase(p, where)).length,
  },
  coinWallet: {
    findUnique: async ({ where }: { where: { userId: string } }) => {
      const w = db.wallets.get(where.userId);
      return w ? { balance: w.balance } : null;
    },
    upsert: async ({ where, create }: { where: { userId: string }; create: Wallet; update: object }) => {
      if (!db.wallets.has(where.userId)) db.wallets.set(where.userId, { ...create });
      return { userId: where.userId };
    },
    updateMany: async ({
      where,
      data,
    }: {
      where: { userId: string; balance?: { gte?: number; lte?: number } };
      data: { balance: Num };
    }) => {
      const w = db.wallets.get(where.userId);
      if (!w) return { count: 0 };
      if (where.balance?.gte !== undefined && w.balance < where.balance.gte) return { count: 0 };
      if (where.balance?.lte !== undefined && w.balance > where.balance.lte) return { count: 0 };
      apply(w as unknown as Record<string, unknown>, data);
      return { count: 1 };
    },
  },
  coinLedgerEntry: {
    create: async ({ data }: { data: Omit<Ledger, "id"> }) => {
      if (failNextLedgerCreate) {
        failNextLedgerCreate = false;
        throw new Error("database blip");
      }
      if (db.ledger.some((l) => l.userId === data.userId && l.idempotencyKey === data.idempotencyKey)) throw new UniqueError("dup ledger");
      const row = { ...data, id: `ledger${++seq}` };
      db.ledger.push(row);
      return { id: row.id };
    },
    count: async ({ where }: { where: { userId: string; purchaseId: string; kind: string } }) =>
      db.ledger.filter((l) => l.userId === where.userId && l.purchaseId === where.purchaseId && l.kind === where.kind).length,
  },
  user: {
    findUnique: async ({ where }: { where: { id: string } }) => db.users.get(where.id) ?? null,
    updateMany: async ({ where, data }: { where: { id: string; coinStoreBlocked: boolean }; data: { coinStoreBlocked: boolean } }) => {
      const u = db.users.get(where.id);
      if (!u || u.coinStoreBlocked !== where.coinStoreBlocked) return { count: 0 };
      u.coinStoreBlocked = data.coinStoreBlocked;
      return { count: 1 };
    },
  },
  auditLog: {
    create: async ({ data }: { data: Record<string, unknown> }) => {
      db.audit.push(data);
      return { id: `audit${++seq}` };
    },
  },
  $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
    if (strings.join("").includes("CoinWallet")) {
      const w = db.wallets.get(values[0] as string);
      return w ? [{ balance: w.balance }] : [];
    }
    return [];
  },
  $transaction: (fn: (tx: unknown) => Promise<unknown>) => {
    const run = txQueue.then(async () => {
      const snap = snapshot();
      try {
        return await fn(client);
      } catch (err) {
        restore(snap);
        throw err;
      }
    });
    txQueue = run.catch(() => undefined);
    return run;
  },
};
let txQueue: Promise<unknown> = Promise.resolve();

vi.mock("@/lib/prisma", () => ({
  get prisma() {
    return client;
  },
}));
vi.mock("@/lib/prisma-errors", () => ({ isUniqueConstraintError: (err: unknown) => (err as { code?: string })?.code === "P2002" }));

import { creditCoinPurchase, finalizeCoinRefund, markDisputedPurchaseMismatch } from "@/lib/coin-wallet";
import {
  clawbackShortfall,
  clearCoinStoreLock,
  coinsOwedForRefund,
  recordCoinDisputeLost,
  restoreCoinPurchaseAfterDispute,
  reverseCoinPurchase,
} from "@/lib/coin-reversal";
import { COIN_BALANCE_MAX } from "@/lib/coins";

const ME = "cme00000000001";
const NOW = new Date("2026-12-07T12:00:00Z");

function purchase(over: Partial<Purchase> = {}): Purchase {
  return {
    id: "cp1",
    userId: ME,
    packId: "pack_1100",
    bonusCoins: 100,
    amountMinor: 999,
    currency: "usd",
    coins: 1100,
    status: "PENDING",
    stripeSessionId: "cs_1",
    stripePaymentIntentId: null,
    stripeChargeId: null,
    paidAt: null,
    refundedAt: null,
    clawedBackCoins: 0,
    shortfallCoins: 0,
    disputeClawedBackCoins: 0,
    disputeShortfallCoins: 0,
    ...over,
  };
}
const credit = (over: Partial<{ purchaseId: string; sessionId: string; paymentIntentId: string | null; reopenDisputed: boolean }> = {}) =>
  creditCoinPurchase({ purchaseId: "cp1", sessionId: "cs_1", paymentIntentId: "pi_1", now: NOW, ...over });
const balance = () => db.wallets.get(ME)?.balance ?? 0;

beforeEach(() => {
  db = {
    wallets: new Map(),
    purchases: [purchase()],
    ledger: [],
    audit: [],
    users: new Map([[ME, { id: ME, coinStoreBlocked: false }]]),
  };
  seq = 0;
  failNextLedgerCreate = false;
});

describe("creditCoinPurchase", () => {
  it("claims PENDING -> PAID, creates the wallet, credits the coins and writes one PURCHASE ledger row", async () => {
    expect(await credit()).toEqual({ outcome: "credited", balance: 1100, coins: 1100 });
    expect(balance()).toBe(1100);
    expect(db.purchases[0]).toMatchObject({ status: "PAID", paidAt: NOW, stripePaymentIntentId: "pi_1" });
    expect(db.ledger).toEqual([
      expect.objectContaining({ userId: ME, kind: "PURCHASE", amount: 1100, balanceAfter: 1100, idempotencyKey: "coinbuy:cp1", purchaseId: "cp1" }),
    ]);
  });

  it("is idempotent: a duplicate delivery credits nothing more", async () => {
    await credit();
    expect(await credit()).toEqual({ outcome: "already_done" });
    expect(await credit()).toEqual({ outcome: "already_done" });
    expect(balance()).toBe(1100);
    expect(db.ledger).toHaveLength(1);
  });

  it("credits once when two deliveries race (completed + async_payment_succeeded at the same time)", async () => {
    const results = await Promise.all([credit(), credit(), credit()]);
    expect(results.filter((r) => r.outcome === "credited")).toHaveLength(1);
    expect(results.filter((r) => r.outcome === "already_done")).toHaveLength(2);
    expect(balance()).toBe(1100);
    expect(db.ledger).toHaveLength(1);
  });

  it("adds to an existing balance", async () => {
    db.wallets.set(ME, { userId: ME, balance: 40 });
    expect(await credit()).toMatchObject({ outcome: "credited", balance: 1140 });
  });

  it("never credits another session's id, or an unknown purchase", async () => {
    expect(await credit({ sessionId: "cs_other" })).toEqual({ outcome: "already_done" });
    expect(await credit({ purchaseId: "nope" })).toEqual({ outcome: "not_found" });
    expect(balance()).toBe(0);
    expect(db.purchases[0].status).toBe("PENDING");
  });

  it("refuses a credit that would break the balance cap: nothing credited, the purchase is closed REFUND_PENDING (the money is still owed) for the caller to refund", async () => {
    db.wallets.set(ME, { userId: ME, balance: COIN_BALANCE_MAX - 1000 });
    expect(await credit()).toEqual({ outcome: "cap_exceeded", paymentIntentId: "pi_1" });
    expect(balance()).toBe(COIN_BALANCE_MAX - 1000);
    expect(db.ledger).toHaveLength(0);
    expect(db.purchases[0]).toMatchObject({ status: "REFUND_PENDING", stripePaymentIntentId: "pi_1", refundedAt: null });
    // a later delivery can't credit it
    expect(await credit()).toEqual({ outcome: "already_done" });
    expect(balance()).toBe(COIN_BALANCE_MAX - 1000);
  });

  it("allows a credit that lands exactly on the cap", async () => {
    db.wallets.set(ME, { userId: ME, balance: COIN_BALANCE_MAX - 1100 });
    expect(await credit()).toMatchObject({ outcome: "credited", balance: COIN_BALANCE_MAX });
  });

  it("refunds instead of crediting when the buyer's account is gone", async () => {
    db.purchases[0].userId = null;
    expect(await credit()).toEqual({ outcome: "no_user", paymentIntentId: "pi_1" });
    expect(db.purchases[0].status).toBe("REFUND_PENDING");
    expect(db.wallets.size).toBe(0);
  });

  it("does not credit a purchase a refund already closed", async () => {
    db.purchases[0].status = "REFUNDED";
    expect(await credit()).toEqual({ outcome: "already_done" });
    expect(balance()).toBe(0);
  });
});

describe("finalizeCoinRefund", () => {
  it("turns a REFUND_PENDING purchase into REFUNDED once, and touches nothing else", async () => {
    db.wallets.set(ME, { userId: ME, balance: COIN_BALANCE_MAX });
    await credit();
    expect(db.purchases[0].status).toBe("REFUND_PENDING");
    expect(await finalizeCoinRefund("cp1", NOW)).toBe(true);
    expect(db.purchases[0]).toMatchObject({ status: "REFUNDED", refundedAt: NOW });
    expect(await finalizeCoinRefund("cp1", NOW)).toBe(false);
    db.purchases.push(purchase({ id: "cp2", status: "PAID", stripeSessionId: "cs_2" }));
    expect(await finalizeCoinRefund("cp2", NOW)).toBe(false);
    expect(db.purchases[1].status).toBe("PAID");
  });
});

describe("coinsOwedForRefund", () => {
  it("is everything for a full or unknown refund and proportional (rounded down) for a partial one", () => {
    expect(coinsOwedForRefund(1100, undefined, undefined)).toBe(1100);
    expect(coinsOwedForRefund(1100, 999, 999)).toBe(1100);
    expect(coinsOwedForRefund(1100, 500, 1000)).toBe(550);
    expect(coinsOwedForRefund(1100, 333, 999)).toBe(366);
    expect(coinsOwedForRefund(1100, 0, 999)).toBe(0);
  });
});

describe("reverseCoinPurchase", () => {
  async function paid(extra: Partial<Purchase> = {}) {
    await credit();
    Object.assign(db.purchases[0], extra);
  }
  const refund = (over = {}) => reverseCoinPurchase({ purchaseId: "cp1", kind: "refund", actor: "stripe-webhook", now: NOW, ...over });
  const dispute = (over = {}) => reverseCoinPurchase({ purchaseId: "cp1", kind: "dispute", actor: "stripe-webhook", now: NOW, ...over });

  it("full refund with the coins still there: takes all of them, one CLAWBACK row, status REFUNDED, audited", async () => {
    await paid();
    expect(await refund({ refundedMinor: 999, capturedMinor: 999 })).toMatchObject({ outcome: "applied", clawedBack: 1100, shortfall: 0, status: "REFUNDED", locked: false });
    expect(balance()).toBe(0);
    expect(db.ledger.at(-1)).toMatchObject({ kind: "CLAWBACK", amount: -1100, balanceAfter: 0, idempotencyKey: "coinclaw:cp1:1" });
    expect(db.purchases[0]).toMatchObject({ status: "REFUNDED", clawedBackCoins: 1100, shortfallCoins: 0 });
    expect(db.audit.map((a) => a.action)).toEqual(expect.arrayContaining(["COIN_PURCHASE_REFUNDED", "COIN_CLAWBACK"]));
    expect(db.users.get(ME)!.coinStoreBlocked).toBe(false);
  });

  it("partial clawback: only what the balance holds is taken, never below zero, the rest is the recorded shortfall (no lock on a refund)", async () => {
    await paid();
    db.wallets.get(ME)!.balance = 300; // 800 already spent
    expect(await refund()).toMatchObject({ outcome: "applied", clawedBack: 300, shortfall: 800, locked: false });
    expect(balance()).toBe(0);
    expect(db.purchases[0]).toMatchObject({ clawedBackCoins: 300, shortfallCoins: 800, status: "REFUNDED" });
    expect(db.users.get(ME)!.coinStoreBlocked).toBe(false);
  });

  it("zero balance: no ledger row (a clawback can't be 0), the whole amount is the shortfall", async () => {
    await paid();
    db.wallets.get(ME)!.balance = 0;
    const before = db.ledger.length;
    expect(await refund()).toMatchObject({ clawedBack: 0, shortfall: 1100 });
    expect(db.ledger).toHaveLength(before);
    expect(db.purchases[0]).toMatchObject({ clawedBackCoins: 0, shortfallCoins: 1100 });
    expect(balance()).toBe(0);
  });

  it("is idempotent: the same refund event again changes nothing", async () => {
    await paid();
    await refund({ chargeId: "ch_1" });
    const ledger = db.ledger.length;
    const audit = db.audit.length;
    expect(await refund({ chargeId: "ch_1" })).toMatchObject({ outcome: "no_change" });
    expect(await refund()).toEqual({ outcome: "no_change" });
    expect(db.ledger).toHaveLength(ledger);
    expect(db.audit).toHaveLength(audit);
  });

  it("two refund deliveries at once take the coins once", async () => {
    await paid();
    await Promise.all([refund(), refund(), refund()]);
    expect(db.ledger.filter((l) => l.kind === "CLAWBACK")).toHaveLength(1);
    expect(balance()).toBe(0);
  });

  it("a partial refund takes a proportional share, and the rest of a later full refund", async () => {
    await paid();
    await refund({ refundedMinor: 500, capturedMinor: 1000 });
    expect(db.purchases[0]).toMatchObject({ status: "PAID", clawedBackCoins: 550 });
    expect(balance()).toBe(550);
    await refund({ refundedMinor: 1000, capturedMinor: 1000 });
    expect(db.purchases[0]).toMatchObject({ status: "REFUNDED", clawedBackCoins: 1100 });
    expect(balance()).toBe(0);
    expect(db.ledger.filter((l) => l.kind === "CLAWBACK").map((l) => l.idempotencyKey)).toEqual(["coinclaw:cp1:1", "coinclaw:cp1:2"]);
  });

  it("a refund that arrives BEFORE the credit closes the purchase and the late credit is then refused", async () => {
    expect(await refund()).toEqual({ outcome: "closed_before_credit" });
    expect(db.purchases[0].status).toBe("REFUNDED");
    expect(await credit()).toEqual({ outcome: "already_done" });
    expect(balance()).toBe(0);
    expect(db.ledger).toHaveLength(0);
  });

  it("a PARTIAL refund before the credit asks to be retried later (the credit comes first)", async () => {
    expect(await refund({ refundedMinor: 100, capturedMinor: 999 })).toEqual({ outcome: "retry_later" });
    expect(db.purchases[0].status).toBe("PENDING");
  });

  it("Stripe's refund of a purchase closed by the balance cap takes nothing (it never gave coins) and finishes it as REFUNDED", async () => {
    db.wallets.set(ME, { userId: ME, balance: COIN_BALANCE_MAX });
    await credit();
    expect(db.purchases[0].status).toBe("REFUND_PENDING");
    expect(await refund({ chargeId: "ch_1" })).toEqual({ outcome: "no_change" });
    expect(balance()).toBe(COIN_BALANCE_MAX);
    expect(db.purchases[0]).toMatchObject({ status: "REFUNDED", stripeChargeId: "ch_1" });
    expect(db.ledger).toHaveLength(0);
  });

  it("a dispute on a purchase still waiting for its refund changes nothing", async () => {
    db.wallets.set(ME, { userId: ME, balance: COIN_BALANCE_MAX });
    await credit();
    expect(await dispute()).toEqual({ outcome: "no_change" });
    expect(db.purchases[0].status).toBe("REFUND_PENDING");
  });

  it("a chargeback with spent coins takes what is there, records the shortfall, locks the account and audits it", async () => {
    await paid();
    db.wallets.get(ME)!.balance = 100;
    expect(await dispute({ chargeId: "ch_1" })).toMatchObject({ outcome: "applied", clawedBack: 100, shortfall: 1000, status: "DISPUTED", locked: true });
    expect(db.users.get(ME)!.coinStoreBlocked).toBe(true);
    expect(db.audit.map((a) => a.action)).toEqual(expect.arrayContaining(["COIN_CLAWBACK", "COIN_STORE_LOCKED"]));
    expect(balance()).toBe(0);
    expect(db.purchases[0].stripeChargeId).toBe("ch_1");
  });

  it("a chargeback with every coin still there does not lock the account", async () => {
    await paid();
    expect(await dispute()).toMatchObject({ clawedBack: 1100, shortfall: 0, locked: false });
    expect(db.users.get(ME)!.coinStoreBlocked).toBe(false);
  });

  it("a repeated dispute event neither re-locks nor takes more", async () => {
    await paid();
    db.wallets.get(ME)!.balance = 0;
    await dispute();
    const audit = db.audit.length;
    expect(await dispute()).toEqual({ outcome: "no_change" });
    expect(db.audit).toHaveLength(audit);
    expect(db.purchases[0]).toMatchObject({ shortfallCoins: 1100 });
  });

  it("a dispute on a refunded purchase changes nothing", async () => {
    await paid();
    await refund();
    expect(await dispute()).toEqual({ outcome: "no_change" });
    expect(db.purchases[0].status).toBe("REFUNDED");
  });

  it("a dispute before the credit marks it DISPUTED so the credit never lands", async () => {
    expect(await dispute()).toEqual({ outcome: "closed_before_credit" });
    expect(db.purchases[0].status).toBe("DISPUTED");
    expect(await credit()).toEqual({ outcome: "already_done" });
    expect(balance()).toBe(0);
  });

  it("answers not_found for an unknown purchase", async () => {
    expect(await refund({ purchaseId: "nope" })).toEqual({ outcome: "not_found" });
  });
});

describe("restoreCoinPurchaseAfterDispute / clawbackShortfall / clearCoinStoreLock", () => {
  async function disputed(startBalance: number) {
    await credit();
    db.wallets.get(ME)!.balance = startBalance;
    await reverseCoinPurchase({ purchaseId: "cp1", kind: "dispute", actor: "stripe-webhook", now: NOW });
  }

  it("a won dispute restores the clawed-back coins (a compensating PURCHASE row), makes the purchase PAID and lifts the lock", async () => {
    await disputed(300);
    expect(db.users.get(ME)!.coinStoreBlocked).toBe(true);
    expect(await restoreCoinPurchaseAfterDispute({ purchaseId: "cp1", disputeId: "dp_1", actor: "stripe-webhook", now: NOW })).toEqual({ outcome: "restored", coins: 300, forgone: 0, unlocked: true });
    expect(balance()).toBe(300);
    expect(db.purchases[0]).toMatchObject({ status: "PAID", clawedBackCoins: 0, shortfallCoins: 0 });
    expect(db.ledger.at(-1)).toMatchObject({ kind: "PURCHASE", amount: 300, idempotencyKey: "coinrestore:cp1:dp_1" });
    expect(db.users.get(ME)!.coinStoreBlocked).toBe(false);
    // a repeat is a no-op
    expect(await restoreCoinPurchaseAfterDispute({ purchaseId: "cp1", disputeId: "dp_1", actor: "stripe-webhook", now: NOW })).toEqual({ outcome: "no_change" });
    expect(balance()).toBe(300);
  });

  it("restores only what the DISPUTE took, not the share an earlier partial refund took", async () => {
    await credit();
    await reverseCoinPurchase({ purchaseId: "cp1", kind: "refund", refundedMinor: 500, capturedMinor: 1000, actor: "stripe-webhook", now: NOW });
    expect(balance()).toBe(550);
    await reverseCoinPurchase({ purchaseId: "cp1", kind: "dispute", actor: "stripe-webhook", now: NOW });
    expect(balance()).toBe(0);
    expect(db.purchases[0]).toMatchObject({ clawedBackCoins: 1100, disputeClawedBackCoins: 550, shortfallCoins: 0 });
    expect(await restoreCoinPurchaseAfterDispute({ purchaseId: "cp1", disputeId: "dp_1", actor: "a", now: NOW })).toMatchObject({ outcome: "restored", coins: 550 });
    expect(balance()).toBe(550);
    expect(db.purchases[0]).toMatchObject({ status: "PAID", clawedBackCoins: 550, shortfallCoins: 0, disputeClawedBackCoins: 0 });
  });

  it("clears the dispute's own shortfall on a win but keeps a refund's", async () => {
    await credit();
    db.wallets.get(ME)!.balance = 0;
    await reverseCoinPurchase({ purchaseId: "cp1", kind: "refund", refundedMinor: 500, capturedMinor: 1000, actor: "w", now: NOW }); // 550 owed, all shortfall
    await reverseCoinPurchase({ purchaseId: "cp1", kind: "dispute", actor: "w", now: NOW }); // 550 more, all shortfall
    expect(db.purchases[0]).toMatchObject({ shortfallCoins: 1100, disputeShortfallCoins: 550 });
    await restoreCoinPurchaseAfterDispute({ purchaseId: "cp1", disputeId: "dp_1", actor: "a", now: NOW });
    expect(db.purchases[0]).toMatchObject({ shortfallCoins: 550, disputeShortfallCoins: 0, status: "PAID" });
    expect(balance()).toBe(0);
  });

  it("never restores above the balance cap: what doesn't fit is reported as forgone", async () => {
    await disputed(300);
    db.wallets.get(ME)!.balance = COIN_BALANCE_MAX - 100;
    expect(await restoreCoinPurchaseAfterDispute({ purchaseId: "cp1", disputeId: "dp_1", actor: "a", now: NOW })).toMatchObject({ outcome: "restored", coins: 100, forgone: 200 });
    expect(balance()).toBe(COIN_BALANCE_MAX);
  });

  it("a second dispute cycle on the same purchase restores under its own key (no unique-key clash), and a repeat of the same dispute is a no-op", async () => {
    await credit();
    await reverseCoinPurchase({ purchaseId: "cp1", kind: "dispute", actor: "w", now: NOW });
    await restoreCoinPurchaseAfterDispute({ purchaseId: "cp1", disputeId: "dp_1", actor: "a", now: NOW });
    expect(balance()).toBe(1100);
    expect(await restoreCoinPurchaseAfterDispute({ purchaseId: "cp1", disputeId: "dp_1", actor: "a", now: NOW })).toEqual({ outcome: "no_change" });
    await reverseCoinPurchase({ purchaseId: "cp1", kind: "dispute", actor: "w", now: NOW });
    expect(balance()).toBe(0);
    expect(await restoreCoinPurchaseAfterDispute({ purchaseId: "cp1", disputeId: "dp_2", actor: "a", now: NOW })).toMatchObject({ outcome: "restored", coins: 1100 });
    expect(balance()).toBe(1100);
    expect(db.ledger.filter((l) => l.idempotencyKey.startsWith("coinrestore:")).map((l) => l.idempotencyKey)).toEqual(["coinrestore:cp1:dp_1", "coinrestore:cp1:dp_2"]);
  });

  it("a dispute won on a purchase disputed BEFORE its credit changes nothing by itself; crediting with reopenDisputed then gives the buyer the coins (once)", async () => {
    await reverseCoinPurchase({ purchaseId: "cp1", kind: "dispute", actor: "w", now: NOW });
    expect(db.purchases[0].status).toBe("DISPUTED");
    const needed = await restoreCoinPurchaseAfterDispute({ purchaseId: "cp1", disputeId: "dp_1", actor: "a", now: NOW });
    expect(needed).toEqual({
      outcome: "credit_needed",
      sessionId: "cs_1",
      paymentIntentId: null,
      purchase: { packId: "pack_1100", coins: 1100, bonusCoins: 100, amountMinor: 999, currency: "usd" },
    });
    expect(db.purchases[0].status).toBe("DISPUTED"); // not reopened here
    expect(await credit({ reopenDisputed: true })).toMatchObject({ outcome: "credited", balance: 1100 });
    expect(db.purchases[0]).toMatchObject({ status: "PAID" });
    expect(await credit({ reopenDisputed: true })).toEqual({ outcome: "already_done" });
    expect(balance()).toBe(1100);
    expect(db.ledger).toHaveLength(1);
  });

  it("if the credit throws once, the purchase is still DISPUTED (the reopen rolled back) and the retry credits exactly once", async () => {
    await reverseCoinPurchase({ purchaseId: "cp1", kind: "dispute", actor: "w", now: NOW });
    failNextLedgerCreate = true;
    await expect(credit({ reopenDisputed: true })).rejects.toThrow("database blip");
    expect(db.purchases[0]).toMatchObject({ status: "DISPUTED", paidAt: null });
    expect(balance()).toBe(0);
    expect(db.ledger).toHaveLength(0);
    // Stripe redelivers charge.dispute.closed: the restore asks for the credit again, which now succeeds once.
    expect((await restoreCoinPurchaseAfterDispute({ purchaseId: "cp1", disputeId: "dp_1", actor: "a", now: NOW })).outcome).toBe("credit_needed");
    expect(await credit({ reopenDisputed: true })).toMatchObject({ outcome: "credited" });
    expect(await credit({ reopenDisputed: true })).toEqual({ outcome: "already_done" });
    expect(balance()).toBe(1100);
    expect(db.ledger).toHaveLength(1);
  });

  it("reopening a disputed, uncredited purchase whose credit hits the cap closes it REFUND_PENDING, and a retried dispute event is told to refund", async () => {
    await reverseCoinPurchase({ purchaseId: "cp1", kind: "dispute", actor: "w", now: NOW });
    db.wallets.set(ME, { userId: ME, balance: COIN_BALANCE_MAX });
    expect(await credit({ reopenDisputed: true })).toEqual({ outcome: "cap_exceeded", paymentIntentId: "pi_1" });
    expect(db.purchases[0]).toMatchObject({ status: "REFUND_PENDING", stripePaymentIntentId: "pi_1" });
    expect(await restoreCoinPurchaseAfterDispute({ purchaseId: "cp1", disputeId: "dp_1", actor: "a", now: NOW })).toEqual({ outcome: "refund_pending", paymentIntentId: "pi_1" });
  });

  it("without reopenDisputed a DISPUTED purchase is never credited", async () => {
    await reverseCoinPurchase({ purchaseId: "cp1", kind: "dispute", actor: "w", now: NOW });
    expect(await credit()).toEqual({ outcome: "already_done" });
    expect(balance()).toBe(0);
  });

  it("marks a disputed, uncredited purchase MISMATCH (and nothing else)", async () => {
    await reverseCoinPurchase({ purchaseId: "cp1", kind: "dispute", actor: "w", now: NOW });
    expect(await markDisputedPurchaseMismatch("cp1")).toBe(true);
    expect(db.purchases[0].status).toBe("MISMATCH");
    expect(await markDisputedPurchaseMismatch("cp1")).toBe(false);
  });

  it("a purchase disputed before its credit and LOST is never credited", async () => {
    await reverseCoinPurchase({ purchaseId: "cp1", kind: "dispute", actor: "w", now: NOW });
    expect(await credit()).toEqual({ outcome: "already_done" });
    expect(balance()).toBe(0);
  });

  it("keeps the lock while another of the account's purchases is still disputed", async () => {
    await disputed(0);
    db.purchases.push(purchase({ id: "cp2", status: "DISPUTED", stripeSessionId: "cs_2" }));
    expect((await restoreCoinPurchaseAfterDispute({ purchaseId: "cp1", disputeId: "dp_1", actor: "a", now: NOW })) as { unlocked: boolean }).toMatchObject({ unlocked: false });
    expect(db.users.get(ME)!.coinStoreBlocked).toBe(true);
  });

  describe("a LOST dispute (recordCoinDisputeLost)", () => {
    const lost = (purchaseId = "cp1", disputeId = "dp_1") => recordCoinDisputeLost({ purchaseId, disputeId, actor: "stripe-webhook", now: NOW });
    const winCp1 = () => restoreCoinPurchaseAfterDispute({ purchaseId: "cp1", disputeId: "dp_1", actor: "stripe-webhook", now: NOW });

    it("records only that it is over (refundedAt + an audit row): no coins move, it stays DISPUTED, the lock stays; idempotent", async () => {
      await disputed(100); // 100 clawed back, 1000 shortfall, locked
      const before = { balance: balance(), ledger: db.ledger.length, purchase: { ...db.purchases[0] } };
      expect(await lost()).toEqual({ outcome: "recorded", shortfall: 1000 });
      expect(db.purchases[0]).toEqual({ ...before.purchase, refundedAt: NOW });
      expect(db.purchases[0].status).toBe("DISPUTED");
      expect(balance()).toBe(before.balance);
      expect(db.ledger).toHaveLength(before.ledger);
      expect(db.users.get(ME)!.coinStoreBlocked).toBe(true);
      expect(db.audit.at(-1)).toMatchObject({ action: "COIN_CLAWBACK", targetId: ME });
      expect(String(db.audit.at(-1)!.reason)).toMatch(/dispute dp_1 lost.*1000 coins still owed/);
      const audit = db.audit.length;
      expect(await lost()).toEqual({ outcome: "no_change" });
      expect(db.audit).toHaveLength(audit);
      // never credited afterwards
      expect(await credit()).toEqual({ outcome: "already_done" });
    });

    it("changes nothing on a purchase that isn't DISPUTED, or that doesn't exist", async () => {
      await credit();
      expect(await lost()).toEqual({ outcome: "no_change" });
      expect(db.purchases[0]).toMatchObject({ status: "PAID", refundedAt: null });
      expect(await lost("nope")).toEqual({ outcome: "not_found" });
    });

    it("a lost dispute whose coins were all taken back no longer blocks the automatic unlock when another dispute is won", async () => {
      await disputed(0); // cp1: 1100 shortfall, locked
      db.purchases.push(purchase({ id: "cp2", status: "DISPUTED", stripeSessionId: "cs_2", paidAt: NOW, clawedBackCoins: 1100, disputeClawedBackCoins: 1100 }));
      expect(await lost("cp2", "dp_2")).toEqual({ outcome: "recorded", shortfall: 0 });
      expect(await winCp1()).toMatchObject({ outcome: "restored", unlocked: true });
      expect(db.users.get(ME)!.coinStoreBlocked).toBe(false);
      expect(db.audit.at(-1)).toMatchObject({ action: "COIN_STORE_UNLOCKED" });
      expect(db.purchases[1]).toMatchObject({ status: "DISPUTED", refundedAt: NOW, clawedBackCoins: 1100 }); // the lost one is untouched
    });

    it("a lost dispute whose spent coins are still unrecovered keeps holding the lock (the owner's rule: an admin decides)", async () => {
      await disputed(0);
      db.purchases.push(purchase({ id: "cp2", status: "DISPUTED", stripeSessionId: "cs_2", paidAt: NOW, shortfallCoins: 500, disputeShortfallCoins: 500 }));
      await lost("cp2", "dp_2");
      expect(await winCp1()).toMatchObject({ outcome: "restored", unlocked: false });
      expect(db.users.get(ME)!.coinStoreBlocked).toBe(true);
    });

    it("an open dispute on another purchase still holds the lock whatever its shortfall", async () => {
      await disputed(0);
      db.purchases.push(purchase({ id: "cp2", status: "DISPUTED", stripeSessionId: "cs_2", paidAt: NOW, clawedBackCoins: 1100, disputeClawedBackCoins: 1100 }));
      expect(await winCp1()).toMatchObject({ outcome: "restored", unlocked: false });
      expect(db.users.get(ME)!.coinStoreBlocked).toBe(true);
    });

    it("a late win on a lost dispute still restores, and clears the lost mark", async () => {
      await disputed(300);
      await lost();
      expect(await winCp1()).toEqual({ outcome: "restored", coins: 300, forgone: 0, unlocked: true });
      expect(db.purchases[0]).toMatchObject({ status: "PAID", refundedAt: null });
      expect(balance()).toBe(300);
    });

    it("a late win on a lost dispute of a never-credited purchase credits it once and clears the mark", async () => {
      await reverseCoinPurchase({ purchaseId: "cp1", kind: "dispute", actor: "w", now: NOW });
      await lost();
      expect(db.purchases[0]).toMatchObject({ status: "DISPUTED", refundedAt: NOW, paidAt: null });
      expect((await winCp1()).outcome).toBe("credit_needed");
      expect(await credit({ reopenDisputed: true })).toMatchObject({ outcome: "credited", balance: 1100 });
      expect(db.purchases[0]).toMatchObject({ status: "PAID", refundedAt: null });
    });
  });

  it("only a DISPUTED purchase can be restored", async () => {
    await credit();
    expect(await restoreCoinPurchaseAfterDispute({ purchaseId: "cp1", disputeId: "dp_1", actor: "a", now: NOW })).toEqual({ outcome: "no_change" });
  });

  it("the admin clawback takes what the balance now holds toward the shortfall, never more", async () => {
    await disputed(0);
    db.wallets.get(ME)!.balance = 400;
    expect(await clawbackShortfall({ purchaseId: "cp1", actor: "admin1" })).toEqual({ outcome: "taken", taken: 400, remaining: 700 });
    expect(balance()).toBe(0);
    expect(db.purchases[0]).toMatchObject({ shortfallCoins: 700, clawedBackCoins: 400 });
    expect(await clawbackShortfall({ purchaseId: "cp1", actor: "admin1" })).toEqual({ outcome: "taken", taken: 0, remaining: 700 });
    expect(db.ledger.filter((l) => l.kind === "CLAWBACK").map((l) => l.idempotencyKey)).toEqual(["coinclaw:cp1:1"]);
  });

  it("the admin clawback with nothing owed says so", async () => {
    await credit();
    expect(await clawbackShortfall({ purchaseId: "cp1", actor: "admin1" })).toEqual({ outcome: "nothing_owed" });
  });

  it("clearing a lock works once and is audited", async () => {
    await disputed(0);
    expect(await clearCoinStoreLock({ userId: ME, actor: "admin1" })).toBe(true);
    expect(await clearCoinStoreLock({ userId: ME, actor: "admin1" })).toBe(false);
    expect(db.audit.at(-1)).toMatchObject({ action: "COIN_STORE_UNLOCKED", performedBy: "admin1" });
  });
});
