import { beforeEach, describe, expect, it, vi } from "vitest";

// closeStaleCoinPurchases / closeOwnStaleCoinPurchasesQuietly (src/lib/coin-stale.ts): which stale PENDING purchases are
// closed as FAILED, which are left alone, and that every write is guarded. In-memory purchase table and a fake Stripe
// answer; no database, no Stripe.

type Row = {
  id: string;
  userId: string;
  status: string;
  createdAt: Date;
  stripeSessionId: string | null;
  stripePaymentIntentId: string | null;
};
const rows = new Map<string, Row>();

type Cond = unknown;
function matchValue(value: unknown, cond: Cond): boolean {
  if (cond === null) return value === null;
  if (cond instanceof Date) return value instanceof Date && value.getTime() === cond.getTime();
  if (typeof cond === "object") {
    const c = cond as Record<string, unknown>;
    if ("lt" in c && !(value instanceof Date && value < (c.lt as Date))) return false;
    if ("gte" in c && !(value instanceof Date && value >= (c.gte as Date))) return false;
    if ("not" in c && (c.not === null ? value === null : value === c.not)) return false;
    return true;
  }
  return value === cond;
}
function matches(row: Row, where: Record<string, unknown>): boolean {
  for (const [k, cond] of Object.entries(where)) {
    if (k === "OR") {
      if (!(cond as Record<string, unknown>[]).some((w) => matches(row, w))) return false;
      continue;
    }
    if (!matchValue((row as Record<string, unknown>)[k], cond)) return false;
  }
  return true;
}

const findMany = vi.fn(async (args: { where: Record<string, unknown>; orderBy?: unknown; take: number; select: Record<string, boolean> }) =>
  [...rows.values()]
    .filter((r) => matches(r, args.where))
    .sort((a, b) => +a.createdAt - +b.createdAt || a.id.localeCompare(b.id))
    .slice(0, args.take)
    .map((r) => Object.fromEntries(Object.keys(args.select).map((k) => [k, (r as Record<string, unknown>)[k]]))),
);
const updateMany = vi.fn(async (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
  let count = 0;
  for (const row of rows.values()) {
    if (matches(row, args.where)) {
      Object.assign(row, args.data);
      count++;
    }
  }
  return { count };
});
const expireCoinCheckoutSession = vi.fn<(id: string) => Promise<string>>(async () => "already_expired");
const captureError = vi.fn<(...a: unknown[]) => Promise<void>>(async () => {});
const checkRateLimit = vi.fn<(...a: unknown[]) => Promise<boolean>>(async () => true);

vi.mock("@/lib/prisma", () => ({
  prisma: {
    coinPurchase: {
      findMany: (...a: unknown[]) => (findMany as (...a: unknown[]) => unknown)(...a),
      updateMany: (...a: unknown[]) => (updateMany as (...a: unknown[]) => unknown)(...a),
    },
  },
}));
vi.mock("@/lib/stripe", () => ({ expireCoinCheckoutSession: (id: string) => expireCoinCheckoutSession(id) }));
vi.mock("@/lib/error-tracking", () => ({ captureError: (...a: unknown[]) => captureError(...a) }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: (...a: unknown[]) => checkRateLimit(...a) }));

const { closeStaleCoinPurchases, closeOwnStaleCoinPurchasesQuietly, COIN_STALE_CANDIDATE_WINDOW, COIN_STALE_MAX_LIMIT, COIN_STALE_PAGE_LIMIT } =
  await import("./coin-stale");

/** Deterministic [0, 1) generator (mulberry32) so the random pick is the same on every run. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NOW = new Date("2026-12-11T23:30:00Z");
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(NOW.getTime() - ms);

function add(over: Partial<Row> & { id: string }): Row {
  const row: Row = { userId: "u1", status: "PENDING", createdAt: ago(2 * HOUR), stripeSessionId: `cs_${over.id}`, stripePaymentIntentId: null, ...over };
  rows.set(row.id, row);
  return row;
}
const status = (id: string) => rows.get(id)!.status;

beforeEach(() => {
  rows.clear();
  for (const m of [findMany, updateMany, expireCoinCheckoutSession, captureError, checkRateLimit]) m.mockClear();
  expireCoinCheckoutSession.mockResolvedValue("already_expired");
  checkRateLimit.mockResolvedValue(true);
  vi.spyOn(console, "info").mockImplementation(() => {});
});

describe("closeStaleCoinPurchases", () => {
  it("closes a stale row whose session Stripe says is expired (now or already)", async () => {
    add({ id: "a" });
    add({ id: "b", createdAt: ago(3 * HOUR) });
    expireCoinCheckoutSession.mockImplementation(async (id) => (id === "cs_a" ? "expired" : "already_expired"));
    const r = await closeStaleCoinPurchases({ now: NOW });
    expect(r).toMatchObject({ examined: 2, closed: 2 });
    expect(status("a")).toBe("FAILED");
    expect(status("b")).toBe("FAILED");
    expect(expireCoinCheckoutSession).toHaveBeenCalledWith("cs_a");
  });

  it("closes a stale row with no session id without calling Stripe", async () => {
    add({ id: "a", stripeSessionId: null });
    const r = await closeStaleCoinPurchases({ now: NOW });
    expect(r.closed).toBe(1);
    expect(status("a")).toBe("FAILED");
    expect(expireCoinCheckoutSession).not.toHaveBeenCalled();
  });

  it("NEVER closes a stale row whose session is complete at Stripe, and reports it (ids only)", async () => {
    add({ id: "a" });
    expireCoinCheckoutSession.mockResolvedValue("already_complete");
    const r = await closeStaleCoinPurchases({ now: NOW });
    expect(r).toMatchObject({ examined: 1, closed: 0, leftPaid: 1 });
    expect(status("a")).toBe("PENDING");
    expect(updateMany).not.toHaveBeenCalled();
    expect(captureError).toHaveBeenCalledTimes(1);
    expect(String((captureError.mock.calls[0] as unknown[])[0])).toMatch(/complete at Stripe but still PENDING/);
    expect(captureError.mock.calls[0][1]).toEqual({ where: "closeStaleCoinPurchases", coinPurchaseId: "a" });
    expect(JSON.stringify(captureError.mock.calls)).not.toMatch(/cs_a|u1/);
  });

  it("leaves the row alone when Stripe can't be reached", async () => {
    add({ id: "a" });
    expireCoinCheckoutSession.mockResolvedValue("failed");
    const r = await closeStaleCoinPurchases({ now: NOW });
    expect(r).toMatchObject({ closed: 0, leftUnreachable: 1 });
    expect(status("a")).toBe("PENDING");
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("closes a session Stripe doesn't know (resource_missing) ONLY when the row is older than 24 hours", async () => {
    add({ id: "old", createdAt: ago(DAY + MIN) });
    add({ id: "young", createdAt: ago(DAY - MIN) });
    expireCoinCheckoutSession.mockResolvedValue("not_found");
    const r = await closeStaleCoinPurchases({ now: NOW });
    expect(r).toMatchObject({ examined: 2, closed: 1, leftUnknownTooRecent: 1 });
    expect(status("old")).toBe("FAILED");
    expect(status("young")).toBe("PENDING");
    // The write for it is guarded on the age too.
    const w = updateMany.mock.calls[0][0].where;
    expect(w).toMatchObject({ id: "old", status: "PENDING", stripeSessionId: "cs_old" });
    expect(w.createdAt).toEqual({ lt: new Date(NOW.getTime() - DAY) });
  });

  it("leaves a fresh row (inside the open window) untouched and never asks Stripe about it", async () => {
    add({ id: "fresh", createdAt: ago(64 * MIN) });
    add({ id: "edge", createdAt: ago(65 * MIN) });
    const r = await closeStaleCoinPurchases({ now: NOW });
    expect(r.examined).toBe(0);
    expect(status("fresh")).toBe("PENDING");
    expect(status("edge")).toBe("PENDING");
    expect(expireCoinCheckoutSession).not.toHaveBeenCalled();
  });

  it("leaves a row with a recorded payment intent alone for 30 days (the delayed-payment backstop)", async () => {
    add({ id: "pi", createdAt: ago(29 * DAY), stripePaymentIntentId: "pi_1" });
    const r = await closeStaleCoinPurchases({ now: NOW });
    expect(r.examined).toBe(0);
    expect(status("pi")).toBe("PENDING");
    expect(expireCoinCheckoutSession).not.toHaveBeenCalled();
  });

  it("after 30 days a payment-intent row is asked about like any other, and still never closed if complete", async () => {
    add({ id: "pi", createdAt: ago(31 * DAY), stripePaymentIntentId: "pi_1" });
    expireCoinCheckoutSession.mockResolvedValue("already_complete");
    const r = await closeStaleCoinPurchases({ now: NOW });
    expect(r).toMatchObject({ examined: 1, leftPaid: 1, closed: 0 });
    expect(status("pi")).toBe("PENDING");
  });

  it("never touches rows of any other status", async () => {
    for (const s of ["PAID", "REFUNDED", "DISPUTED", "FAILED", "MISMATCH", "REFUND_PENDING"]) add({ id: s, status: s, createdAt: ago(10 * DAY) });
    const r = await closeStaleCoinPurchases({ now: NOW });
    expect(r.examined).toBe(0);
    for (const s of ["PAID", "REFUNDED", "DISPUTED", "FAILED", "MISMATCH", "REFUND_PENDING"]) expect(status(s)).toBe(s);
    expect(updateMany).not.toHaveBeenCalled();
    expect(expireCoinCheckoutSession).not.toHaveBeenCalled();
  });

  it("with a userId, only that account's rows are read and closed", async () => {
    add({ id: "mine" });
    add({ id: "theirs", userId: "u2" });
    const r = await closeStaleCoinPurchases({ userId: "u1", now: NOW });
    expect(r).toMatchObject({ examined: 1, closed: 1 });
    expect(status("mine")).toBe("FAILED");
    expect(status("theirs")).toBe("PENDING");
    expect(findMany.mock.calls[0][0].where).toMatchObject({ userId: "u1", status: "PENDING" });
  });

  it("respects the limit and caps it; reads a bounded candidate window", async () => {
    for (let i = 0; i < 30; i++) add({ id: `r${String(i).padStart(2, "0")}`, createdAt: ago((40 - i) * HOUR) });
    // random() = 0 keeps the candidates' order (oldest first), so the pick is predictable here.
    const r = await closeStaleCoinPurchases({ now: NOW, limit: 3, random: () => 0 });
    expect(r.examined).toBe(3);
    expect(expireCoinCheckoutSession.mock.calls.map((c) => c[0])).toEqual(["cs_r00", "cs_r01", "cs_r02"]);
    expect(findMany.mock.calls[0][0].take).toBe(COIN_STALE_CANDIDATE_WINDOW);
    expect(findMany.mock.calls[0][0].orderBy).toEqual([{ createdAt: "asc" }, { id: "asc" }]);

    expireCoinCheckoutSession.mockClear();
    const big = await closeStaleCoinPurchases({ now: NOW, limit: 1000 });
    expect(big.examined).toBe(COIN_STALE_MAX_LIMIT);
    expect(expireCoinCheckoutSession).toHaveBeenCalledTimes(COIN_STALE_MAX_LIMIT);
    expect(findMany.mock.calls[1][0].take).toBe(COIN_STALE_CANDIDATE_WINDOW);
  });

  it("defaults to 10 rows per call", async () => {
    for (let i = 0; i < 15; i++) add({ id: `d${String(i).padStart(2, "0")}`, createdAt: ago((40 - i) * HOUR) });
    expireCoinCheckoutSession.mockResolvedValue("failed");
    const r = await closeStaleCoinPurchases({ now: NOW });
    expect(r.examined).toBe(10);
    expect(expireCoinCheckoutSession).toHaveBeenCalledTimes(10);
  });

  it("stuck rows can't starve the batch: with more stuck rows than the limit, a newer closable row is still reached and closed", async () => {
    // 30 old rows the sweep leaves alone on purpose (complete at Stripe, unreachable, unknown but under a day)...
    for (let i = 0; i < 10; i++) add({ id: `paid${i}`, createdAt: ago(20 * HOUR - i * MIN) });
    for (let i = 0; i < 10; i++) add({ id: `down${i}`, createdAt: ago(19 * HOUR - i * MIN) });
    for (let i = 0; i < 10; i++) add({ id: `gone${i}`, createdAt: ago(18 * HOUR - i * MIN) });
    // ...and one newer row that can be closed.
    add({ id: "closable", createdAt: ago(2 * HOUR) });
    expireCoinCheckoutSession.mockImplementation(async (id) =>
      id.startsWith("cs_paid") ? "already_complete" : id.startsWith("cs_down") ? "failed" : id.startsWith("cs_gone") ? "not_found" : "already_expired",
    );

    // Old behaviour (strictly oldest first, here random() = 0) never reaches it, however often it runs.
    for (let pass = 0; pass < 5; pass++) await closeStaleCoinPurchases({ now: NOW, limit: 10, random: () => 0 });
    expect(status("closable")).toBe("PENDING");

    // A seeded random pick reaches it within a few passes, each pass still bounded to `limit` Stripe calls.
    const random = seeded(42);
    let passes = 0;
    while (status("closable") === "PENDING" && passes < 10) {
      expireCoinCheckoutSession.mockClear();
      const r = await closeStaleCoinPurchases({ now: NOW, limit: 10, random });
      expect(r.examined).toBe(10);
      expect(expireCoinCheckoutSession.mock.calls.length).toBeLessThanOrEqual(10);
      passes++;
    }
    expect(status("closable")).toBe("FAILED");
    expect(passes).toBeLessThan(10);
    // The stuck rows are all still PENDING (none closed by mistake).
    for (const id of [...rows.keys()].filter((k) => k !== "closable")) expect(status(id)).toBe("PENDING");
  });

  it("examines each picked row once per call (no duplicates), whatever random() returns", async () => {
    for (let i = 0; i < 12; i++) add({ id: `x${String(i).padStart(2, "0")}`, createdAt: ago((40 - i) * HOUR) });
    expireCoinCheckoutSession.mockResolvedValue("failed");
    for (const random of [() => 0, () => 0.999999, () => 1, () => NaN, seeded(7)]) {
      expireCoinCheckoutSession.mockClear();
      await closeStaleCoinPurchases({ now: NOW, limit: 10, random });
      const ids = expireCoinCheckoutSession.mock.calls.map((c) => c[0]);
      expect(ids).toHaveLength(10);
      expect(new Set(ids).size).toBe(10);
    }
  });

  it("is idempotent: a second run finds nothing more to do", async () => {
    add({ id: "a" });
    add({ id: "b", stripeSessionId: null });
    expect((await closeStaleCoinPurchases({ now: NOW })).closed).toBe(2);
    const calls = expireCoinCheckoutSession.mock.calls.length;
    const again = await closeStaleCoinPurchases({ now: NOW });
    expect(again).toMatchObject({ examined: 0, closed: 0 });
    expect(expireCoinCheckoutSession.mock.calls.length).toBe(calls);
  });

  it("a row changed meanwhile (webhook / cancel / checkout got there first) is not overwritten", async () => {
    add({ id: "a" });
    expireCoinCheckoutSession.mockImplementation(async () => {
      rows.get("a")!.status = "PAID"; // the webhook credited it while Stripe was being asked
      return "already_expired";
    });
    const r = await closeStaleCoinPurchases({ now: NOW });
    expect(r).toMatchObject({ closed: 0, leftChanged: 1 });
    expect(status("a")).toBe("PAID");
  });

  it("a session attached meanwhile to a row read without one is not closed by the no-session write", async () => {
    add({ id: "a", stripeSessionId: null });
    const real = updateMany.getMockImplementation()!;
    updateMany.mockImplementationOnce(async (args) => {
      rows.get("a")!.stripeSessionId = "cs_late";
      return real(args);
    });
    const r = await closeStaleCoinPurchases({ now: NOW });
    expect(r).toMatchObject({ closed: 0, leftChanged: 1 });
    expect(status("a")).toBe("PENDING");
  });

  it("every write is guarded on id + PENDING + the session id read, and only sets FAILED", async () => {
    add({ id: "a" });
    add({ id: "b", stripeSessionId: null });
    await closeStaleCoinPurchases({ now: NOW });
    for (const [args] of updateMany.mock.calls) {
      expect(args.where).toMatchObject({ status: "PENDING" });
      expect(args.where).toHaveProperty("id");
      expect(args.where).toHaveProperty("stripeSessionId");
      expect(args.data).toEqual({ status: "FAILED" });
    }
  });
});

describe("closeOwnStaleCoinPurchasesQuietly (the /coins page path)", () => {
  it("closes only the viewer's own stale rows, a few at most", async () => {
    add({ id: "mine" });
    add({ id: "theirs", userId: "u2" });
    await closeOwnStaleCoinPurchasesQuietly("u1", NOW);
    expect(status("mine")).toBe("FAILED");
    expect(status("theirs")).toBe("PENDING");
    expect(checkRateLimit).toHaveBeenCalledWith("coinStaleSweep", "u1");
    expect(findMany.mock.calls[0][0].take).toBe(COIN_STALE_CANDIDATE_WINDOW);
  });

  it("examines at most COIN_STALE_PAGE_LIMIT rows per visit", async () => {
    for (let i = 0; i < 12; i++) add({ id: `m${String(i).padStart(2, "0")}`, createdAt: ago((40 - i) * HOUR) });
    expireCoinCheckoutSession.mockResolvedValue("failed");
    await closeOwnStaleCoinPurchasesQuietly("u1", NOW);
    expect(expireCoinCheckoutSession).toHaveBeenCalledTimes(COIN_STALE_PAGE_LIMIT);
  });

  it("does nothing when rate limited (no Stripe call amplification)", async () => {
    add({ id: "mine" });
    checkRateLimit.mockResolvedValue(false);
    await closeOwnStaleCoinPurchasesQuietly("u1", NOW);
    expect(findMany).not.toHaveBeenCalled();
    expect(expireCoinCheckoutSession).not.toHaveBeenCalled();
    expect(status("mine")).toBe("PENDING");
  });

  it("never throws: a database error is reported and swallowed", async () => {
    findMany.mockRejectedValueOnce(new Error("db down"));
    await expect(closeOwnStaleCoinPurchasesQuietly("u1", NOW)).resolves.toBeUndefined();
    expect(captureError).toHaveBeenCalledWith(expect.any(Error), { where: "closeOwnStaleCoinPurchasesQuietly", userId: "u1" });
  });
});
