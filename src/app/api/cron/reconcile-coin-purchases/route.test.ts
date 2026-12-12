import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The reconcile-coin-purchases cron route: bearer-authenticated (CRON_SECRET) exactly like its siblings, runs one bounded,
// alert-only check (src/lib/coin-reconcile.ts, tested in coin-reconcile.test.ts) and reports a failed run as a 500.
const reconcilePendingCoinPurchases = vi.fn();
const captureError = vi.fn();
vi.mock("@/lib/coin-reconcile", () => ({
  reconcilePendingCoinPurchases: (...a: unknown[]) => reconcilePendingCoinPurchases(...a),
}));
vi.mock("@/lib/error-tracking", () => ({ captureError: (...a: unknown[]) => captureError(...a) }));

import { GET } from "./route";

const request = (auth?: string) =>
  new Request("https://yukon3t.test/api/cron/reconcile-coin-purchases", auth ? { headers: { authorization: auth } } : {});
const report = {
  skipped: false,
  checked: 3,
  paidUncredited: [{ id: "cp1", ageMinutes: 40 }],
  alerted: 1,
  open: 1,
  expired: 1,
  unpaidComplete: 0,
  notFound: 0,
  failed: 0,
  resolvedMeanwhile: 0,
};

describe("GET /api/cron/reconcile-coin-purchases", () => {
  const original = process.env.CRON_SECRET;
  beforeEach(() => {
    process.env.CRON_SECRET = "s3cret";
    reconcilePendingCoinPurchases.mockReset();
    reconcilePendingCoinPurchases.mockResolvedValue(report);
    captureError.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    if (original === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = original;
  });

  it("is not configured without CRON_SECRET", async () => {
    delete process.env.CRON_SECRET;
    expect((await GET(request("Bearer s3cret"))).status).toBe(503);
    expect(reconcilePendingCoinPurchases).not.toHaveBeenCalled();
  });

  it("refuses a missing or wrong bearer token (401) and checks nothing", async () => {
    expect((await GET(request())).status).toBe(401);
    expect((await GET(request("Bearer nope"))).status).toBe(401);
    expect(reconcilePendingCoinPurchases).not.toHaveBeenCalled();
  });

  it("runs one check with the secret and answers its counts (200)", async () => {
    const res = await GET(request("Bearer s3cret"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ error: null, ...report, paidUncredited: 1 });
    expect(reconcilePendingCoinPurchases).toHaveBeenCalledTimes(1);
    expect(reconcilePendingCoinPurchases).toHaveBeenCalledWith({ now: expect.any(Date) });
  });

  it("answers { skipped: true } when the check is skipped (store off, no key, nothing pending)", async () => {
    for (const reason of ["store_off", "not_configured", "nothing_pending"]) {
      reconcilePendingCoinPurchases.mockResolvedValue({ skipped: true, reason });
      const res = await GET(request("Bearer s3cret"));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ error: null, skipped: true, reason });
    }
  });

  it("reports a failed run as a 500 and to error tracking", async () => {
    reconcilePendingCoinPurchases.mockRejectedValue(new Error("boom"));
    const res = await GET(request("Bearer s3cret"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "failed" });
    expect(captureError).toHaveBeenCalledTimes(1);
  });
});
