import { beforeEach, describe, expect, it, vi } from "vitest";

// Concurrency proof for the coin store's duplicate-purchase guard: the REAL startCoinCheckout / cancelCoinPurchase
// (src/app/actions/coin-store.ts), reserveCoinPurchase (src/lib/coin-checkout.ts) and cancelOpenCoinPurchase
// (src/lib/coin-cancel.ts), fired at the same moment against an in-memory database that models the parts of Postgres the
// guard relies on:
// - `pg_advisory_xact_lock(hashtext(key))` is a real mutex keyed by the lock key: `$executeRaw` waits until no other
//   transaction holds that key, and the key is released only when the transaction callback ends (commit or rollback),
//   as Postgres releases a transaction-level advisory lock at the end of the transaction;
// - READ COMMITTED visibility: a row created inside a transaction is invisible to everyone else until it commits;
//   statements outside a transaction commit on their own;
// - every database and Stripe call yields to the event loop a seeded-random number of times, so the calls interleave
//   differently on every seed.
// Stripe is a fake with real session state (open / expired / complete, idempotent per purchase). No database, no Stripe.
//
// What this proves: the guard's LOGIC serialises simultaneous taps correctly GIVEN Postgres's advisory-lock and
// READ COMMITTED semantics. It does not test Postgres itself. The control case runs the same calls with the lock turned
// into a no-op and shows the race then happens, so the test can tell the difference.

type Row = {
  id: string;
  userId: string | null;
  packId: string;
  coins: number;
  bonusCoins: number;
  amountMinor: number;
  currency: string;
  provider: string;
  status: string;
  stripeSessionId: string | null;
  stripePaymentIntentId: string | null;
  createdAt: Date;
};
type Session = { id: string; purchaseId: string; status: "open" | "expired" | "complete"; createdSeq: number; expiredSeq: number | null };

let rows: Row[] = [];
let sessions = new Map<string, Session>();
let seq = 0;
let lockEnabled = true;
let rng: () => number = Math.random;
const lockKeys: string[] = [];

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Yields 0..6 times (microtasks, sometimes a macrotask via setImmediate), decided by the seeded generator. */
async function jitter() {
  const n = Math.floor(rng() * 7);
  for (let i = 0; i < n; i++) {
    if (rng() < 0.2) await new Promise((r) => setImmediate(r));
    else await Promise.resolve();
  }
}

// --- the keyed mutex behind pg_advisory_xact_lock ---
const tails = new Map<string, Promise<void>>();
async function acquire(key: string): Promise<() => void> {
  const prev = tails.get(key) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((r) => (release = r));
  const tail = prev.then(() => mine);
  tails.set(key, tail);
  await prev;
  return () => {
    release();
    if (tails.get(key) === tail) tails.delete(key);
  };
}

// --- a tiny Prisma `where` evaluator (only what these code paths use) ---
function matches(row: Row, where: Record<string, unknown>): boolean {
  for (const [k, v] of Object.entries(where)) {
    if (k === "OR") {
      if (!(v as Record<string, unknown>[]).some((w) => matches(row, w))) return false;
      continue;
    }
    const value = (row as unknown as Record<string, unknown>)[k] ?? null;
    if (v !== null && typeof v === "object" && !(v instanceof Date)) {
      const f = v as { gte?: Date; not?: unknown; in?: unknown[] };
      if (f.gte !== undefined && !(value instanceof Date && value >= f.gte)) return false;
      if ("not" in f && value === f.not) return false;
      if (f.in !== undefined && !f.in.includes(value)) return false;
      continue;
    }
    if (value !== v) return false;
  }
  return true;
}
const pick = (row: Row, select?: Record<string, boolean>) =>
  select ? Object.fromEntries(Object.keys(select).filter((k) => select[k]).map((k) => [k, (row as unknown as Record<string, unknown>)[k]])) : { ...row };

function committedAnd(local: Row[]) {
  return [...rows, ...local];
}

const prisma = {
  coinPurchase: {
    // Autocommit statements (coin-cancel.ts and the action's session attach / close).
    findUnique: async ({ where, select }: { where: { id: string }; select?: Record<string, boolean> }) => {
      await jitter();
      const row = rows.find((r) => r.id === where.id);
      return row ? pick(row, select) : null;
    },
    findMany: async ({ where, select, take }: { where: Record<string, unknown>; select?: Record<string, boolean>; take?: number }) => {
      await jitter();
      return rows
        .filter((r) => matches(r, where))
        .sort((a, b) => +b.createdAt - +a.createdAt)
        .slice(0, take ?? Infinity)
        .map((r) => pick(r, select));
    },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      await jitter();
      // One statement: evaluated and applied atomically (a row-level write in Postgres).
      const hit = rows.filter((r) => matches(r, where));
      for (const r of hit) Object.assign(r, data);
      return { count: hit.length };
    },
  },
  $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
    const local: Row[] = [];
    const held: Array<() => void> = [];
    const tx = {
      $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
        await jitter();
        if (strings.join("?").includes("pg_advisory_xact_lock")) {
          const key = String(values[0]);
          lockKeys.push(key);
          if (lockEnabled) held.push(await acquire(key));
        }
        return 1;
      },
      coinPurchase: {
        findFirst: async ({ where, select }: { where: Record<string, unknown>; select?: Record<string, boolean> }) => {
          await jitter();
          const hit = committedAnd(local)
            .filter((r) => matches(r, where))
            .sort((a, b) => +b.createdAt - +a.createdAt)[0];
          return hit ? pick(hit, select) : null;
        },
        count: async ({ where }: { where: Record<string, unknown> }) => {
          await jitter();
          return committedAnd(local).filter((r) => matches(r, where)).length;
        },
        aggregate: async ({ where }: { where: Record<string, unknown> }) => {
          await jitter();
          const sum = committedAnd(local)
            .filter((r) => matches(r, where))
            .reduce((s, r) => s + r.amountMinor, 0);
          return { _sum: { amountMinor: sum } };
        },
        create: async ({ data, select }: { data: Omit<Row, "id" | "createdAt" | "stripeSessionId" | "stripePaymentIntentId">; select?: Record<string, boolean> }) => {
          await jitter();
          const row: Row = { ...data, id: `cp_${++seq}`, createdAt: new Date(), stripeSessionId: null, stripePaymentIntentId: null };
          local.push(row);
          return pick(row, select);
        },
      },
      coinWallet: {
        findUnique: async () => {
          await jitter();
          return { balance: 0 };
        },
      },
    };
    try {
      const result = await fn(tx);
      rows.push(...local); // commit: now visible to everyone
      return result;
    } finally {
      // The transaction ended (commit or rollback): Postgres releases its xact advisory locks here.
      for (const release of held) release();
    }
  },
};

// --- Stripe fake with session state ---
const createCoinCheckoutSession = vi.fn(async ({ purchaseId }: { purchaseId: string }) => {
  await jitter();
  // Idempotent per purchase, like the real call's idempotency key.
  let s = [...sessions.values()].find((x) => x.purchaseId === purchaseId);
  if (!s) {
    s = { id: `cs_${++seq}`, purchaseId, status: "open", createdSeq: ++seq, expiredSeq: null };
    sessions.set(s.id, s);
  }
  await jitter();
  return { url: `https://checkout.stripe.test/${s.id}`, sessionId: s.id };
});
const expireCoinCheckoutSession = vi.fn(async (id: string) => {
  await jitter();
  const s = sessions.get(id);
  if (!s) return "failed";
  if (s.status === "complete") return "already_complete";
  if (s.status === "expired") return "already_expired";
  s.status = "expired";
  s.expiredSeq = ++seq;
  await jitter();
  return "expired";
});

const captureError = vi.fn(async () => {});

vi.mock("@/lib/prisma", () => ({ prisma }));
vi.mock("next/headers", () => ({ headers: async () => ({ get: (k: string) => (k === "user-agent" ? "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36" : null) }) }));
vi.mock("@/lib/auth-guards", () => ({
  AuthError: class AuthError extends Error {},
  requireUser: async () => {
    await jitter();
    return {
      id: "u1",
      email: "buyer@example.test",
      isAdmin: true,
      isGuestPreview: false,
      isAppReviewDemo: false,
      status: "ACTIVE",
      emailVerified: new Date("2026-01-01"),
      birthDate: new Date("1990-01-01"),
      createdAt: new Date("2026-01-01"),
      coinStoreBlocked: false,
    };
  },
}));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: async () => {
    await jitter();
    return true;
  },
}));
vi.mock("@/lib/error-tracking", () => ({ captureError: (...a: unknown[]) => (captureError as (...x: unknown[]) => Promise<void>)(...a) }));
vi.mock("@/lib/stripe", () => ({
  isPaymentsConfigured: () => true,
  isStripeTaxEnabled: () => false,
  createCoinCheckoutSession: (a: { purchaseId: string }) => createCoinCheckoutSession(a),
  expireCoinCheckoutSession: (id: string) => expireCoinCheckoutSession(id),
}));

const { startCoinCheckout, cancelCoinPurchase } = await import("@/app/actions/coin-store");
const { reserveCoinPurchase } = await import("@/lib/coin-checkout");
const { coinPackById } = await import("@/lib/coin-packs");

const SEEDS = Array.from({ length: 60 }, (_, i) => i + 1);
const pack = coinPackById("pack_500")!;

function seedOpenPurchase(id = "cp_old", sessionId = "cs_old") {
  rows.push({
    id,
    userId: "u1",
    packId: "pack_1100",
    coins: 1100,
    bonusCoins: 100,
    amountMinor: 999,
    currency: "usd",
    provider: "STRIPE",
    status: "PENDING",
    stripeSessionId: sessionId,
    stripePaymentIntentId: null,
    createdAt: new Date(Date.now() - 5 * 60 * 1000),
  });
  sessions.set(sessionId, { id: sessionId, purchaseId: id, status: "open", createdSeq: ++seq, expiredSeq: null });
}

/** The money invariant: at most one Checkout anyone could still pay, and if there is one, its purchase is PENDING and attached to it. */
function expectAtMostOnePayableCheckout() {
  const payable = [...sessions.values()].filter((s) => s.status === "open");
  expect(payable.length).toBeLessThanOrEqual(1);
  for (const s of payable) {
    const row = rows.find((r) => r.id === s.purchaseId);
    expect(row?.status).toBe("PENDING");
    expect(row?.stripeSessionId).toBe(s.id);
  }
  const pending = rows.filter((r) => r.userId === "u1" && r.status === "PENDING");
  expect(pending.length).toBeLessThanOrEqual(1);
  return { payable, pending };
}

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv("COIN_STORE", "admin");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://yukon3t.example");
  rows = [];
  sessions = new Map();
  seq = 0;
  lockEnabled = true;
  lockKeys.length = 0;
  tails.clear();
  rng = Math.random;
  createCoinCheckoutSession.mockClear();
  expireCoinCheckoutSession.mockClear();
  captureError.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

function reset(seed: number) {
  rows = [];
  sessions = new Map();
  seq = 0;
  tails.clear();
  lockKeys.length = 0;
  rng = mulberry32(seed);
  createCoinCheckoutSession.mockClear();
  expireCoinCheckoutSession.mockClear();
}

describe("N simultaneous taps on a pack (no open purchase yet)", () => {
  it.each([2, 5, 10])("%i concurrent startCoinCheckout calls: exactly one reservation and one Checkout; every other tap gets `pending` for it", async (n) => {
    for (const seed of SEEDS) {
      reset(seed);
      const results = await Promise.all(Array.from({ length: n }, () => startCoinCheckout("pack_500")));
      const urls = results.filter((r) => "url" in r);
      const pendings = results.filter((r) => "pending" in r) as Array<{ pending: { id: string } }>;
      expect(urls, `seed ${seed}`).toHaveLength(1);
      expect(pendings, `seed ${seed}`).toHaveLength(n - 1);
      expect(rows, `seed ${seed}`).toHaveLength(1);
      expect(createCoinCheckoutSession).toHaveBeenCalledTimes(1);
      for (const p of pendings) expect(p.pending.id).toBe(rows[0].id);
      const { payable } = expectAtMostOnePayableCheckout();
      expect(payable).toHaveLength(1);
      expect(urls[0]).toEqual({ url: `https://checkout.stripe.test/${payable[0].id}` });
      expect(new Set(lockKeys)).toEqual(new Set(["coin-checkout:u1"]));
    }
  });

  it("10 concurrent reserveCoinPurchase calls: one `reserved`, nine `open_purchase` naming it", async () => {
    for (const seed of SEEDS) {
      reset(seed);
      const now = new Date();
      const results = await Promise.all(Array.from({ length: 10 }, () => reserveCoinPurchase("u1", pack, now)));
      const reserved = results.filter((r) => r.outcome === "reserved") as Array<{ purchaseId: string }>;
      expect(reserved, `seed ${seed}`).toHaveLength(1);
      expect(results.filter((r) => r.outcome === "open_purchase").map((r) => (r as { purchase: { id: string } }).purchase.id)).toEqual(
        Array(9).fill(reserved[0].purchaseId),
      );
      expect(rows).toHaveLength(1);
    }
  });

  it("the lock is per account: two accounts reserving at once are not held up by each other", async () => {
    for (const seed of SEEDS.slice(0, 10)) {
      reset(seed);
      const now = new Date();
      const [a, b] = await Promise.all([reserveCoinPurchase("u1", pack, now), reserveCoinPurchase("u2", pack, now)]);
      expect(a.outcome).toBe("reserved");
      expect(b.outcome).toBe("reserved");
      expect(new Set(lockKeys)).toEqual(new Set(["coin-checkout:u1", "coin-checkout:u2"]));
    }
  });

  it("CONTROL: with the advisory lock turned into a no-op, the same taps DO open more than one purchase (so the test can see the race)", async () => {
    lockEnabled = false;
    let raced = 0;
    for (const seed of SEEDS) {
      reset(seed);
      lockEnabled = false;
      await Promise.all(Array.from({ length: 5 }, () => startCoinCheckout("pack_500")));
      if (rows.length > 1) raced++;
    }
    expect(raced).toBeGreaterThan(0);
  });
});

describe("confirmed replace racing itself and cancel", () => {
  it("two concurrent confirmed-replace calls: the old Checkout is expired before any new one exists, and at most one payable Checkout remains", async () => {
    const shapes = new Set<string>();
    for (const seed of SEEDS) {
      reset(seed);
      seedOpenPurchase();
      const results = await Promise.all([startCoinCheckout("pack_500", { replace: true }), startCoinCheckout("pack_500", { replace: true })]);
      shapes.add(results.map((r) => ("url" in r ? "url" : "pending" in r ? "pending" : r.error)).join("+"));
      const old = sessions.get("cs_old")!;
      expect(old.status, `seed ${seed}`).toBe("expired");
      expect(rows.find((r) => r.id === "cp_old")?.status).toBe("FAILED");
      for (const s of sessions.values()) if (s.id !== "cs_old") expect(s.createdSeq, `seed ${seed}`).toBeGreaterThan(old.expiredSeq!);
      const { payable } = expectAtMostOnePayableCheckout();
      expect(payable, `seed ${seed}`).toHaveLength(1);
      // The tap that still holds the live Checkout got its URL; the other one got `pending`, `failed` (its new purchase
      // was closed by the other tap before its Checkout was attached, and that Checkout was expired) or a URL that the
      // later tap then expired. Never two payable Checkouts.
      expect(results.some((r) => "url" in r && r.url.endsWith(payable[0].id)), `seed ${seed}`).toBe(true);
      for (const r of results) expect("url" in r || "pending" in r || ("error" in r && r.error === "failed")).toBe(true);
    }
    // The seeds really did interleave the two taps differently (not one fixed order every time).
    expect(shapes.size).toBeGreaterThan(1);
  });

  it("four concurrent confirmed-replace calls keep the same invariant", async () => {
    for (const seed of SEEDS) {
      reset(seed);
      seedOpenPurchase();
      await Promise.all(Array.from({ length: 4 }, () => startCoinCheckout("pack_500", { replace: true })));
      expect(sessions.get("cs_old")!.status).toBe("expired");
      expectAtMostOnePayableCheckout();
    }
  });

  it("cancel racing a replace: the old purchase is closed only after Stripe expired it, the cancel succeeds, and one new payable Checkout remains", async () => {
    for (const seed of SEEDS) {
      reset(seed);
      seedOpenPurchase();
      const [cancelled, replaced] = await Promise.all([cancelCoinPurchase("cp_old"), startCoinCheckout("pack_500", { replace: true })]);
      expect(cancelled, `seed ${seed}`).toEqual({ cancelled: true });
      expect(replaced, `seed ${seed}`).toHaveProperty("url");
      const old = sessions.get("cs_old")!;
      expect(old.status).toBe("expired");
      expect(rows.find((r) => r.id === "cp_old")?.status).toBe("FAILED");
      for (const s of sessions.values()) if (s.id !== "cs_old") expect(s.createdSeq).toBeGreaterThan(old.expiredSeq!);
      const { payable } = expectAtMostOnePayableCheckout();
      expect(payable).toHaveLength(1);
      expect((replaced as { url: string }).url).toBe(`https://checkout.stripe.test/${payable[0].id}`);
    }
  });

  it("a replace racing the buyer finishing the old Checkout (complete at Stripe) starts nothing new", async () => {
    for (const seed of SEEDS.slice(0, 20)) {
      reset(seed);
      seedOpenPurchase();
      sessions.get("cs_old")!.status = "complete";
      const results = await Promise.all([startCoinCheckout("pack_500", { replace: true }), startCoinCheckout("pack_500", { replace: true })]);
      for (const r of results) expect(r).toEqual({ error: "previous_paid" });
      expect(createCoinCheckoutSession).not.toHaveBeenCalled();
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe("PENDING");
    }
  });
});
