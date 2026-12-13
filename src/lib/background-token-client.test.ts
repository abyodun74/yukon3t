import { describe, expect, it, vi } from "vitest";
import {
  BACKOFF_DEVICE_CHECK_MS,
  MIN_RESERVE_INTERVAL_MS,
  TOKEN_POOL_SIZE,
  TOKEN_PREFER_FRESH_MS,
  TOKEN_USABLE_MARGIN_MS,
  createBackgroundTokens,
  type TokenDeps,
} from "@/lib/background-token-client";

function nativeStore() {
  let value: string | null = null;
  return {
    get: async () => value,
    set: async (v: string) => void (value = v),
    clear: async () => void (value = null),
    raw: () => value,
  };
}

const RESERVED_LIFE = 12 * 3600 * 1000;

function setup(options: { online?: boolean; mint?: "ok" | "fail" | "limited"; store?: boolean } = {}) {
  const clock = { now: 1_000_000 };
  const net = { online: options.online ?? true };
  const requests: { requestIds: string[]; kinds: string[]; reserved: boolean }[] = [];
  const store = nativeStore();
  const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    requests.push(body);
    if (options.mint === "fail") return new Response(JSON.stringify({ error: "device_check" }), { status: 403 });
    if (options.mint === "limited") return new Response(JSON.stringify({ error: "rate_limited", retryAfterMs: 1000 }), { status: 429 });
    const life = body.reserved ? RESERVED_LIFE : 36 * 3600 * 1000;
    return new Response(JSON.stringify({ error: null, token: `ykbg_${requests.length}`, expiresAt: clock.now + life }), { status: 200 });
  });
  const deps: TokenDeps = {
    fetchImpl: fetchImpl as unknown as typeof fetch,
    store: options.store === false ? null : store,
    now: () => clock.now,
    isOnline: () => net.online,
  };
  return { tokens: createBackgroundTokens(deps), clock, net, requests, fetchImpl, store, deps };
}

describe("the background token reservation", () => {
  it("mints one small, reserved batch and hands those keys out one by one", async () => {
    const { tokens, requests } = setup();
    await tokens.ensureReservation("u1");
    expect(requests).toHaveLength(1);
    expect(requests[0].requestIds).toHaveLength(TOKEN_POOL_SIZE);
    expect(TOKEN_POOL_SIZE).toBeLessThanOrEqual(8);
    expect(requests[0].reserved).toBe(true);
    expect(requests[0].kinds.sort()).toEqual(["collab", "muse", "post", "story"]);
    const first = tokens.popReservedId("u1");
    const second = tokens.popReservedId("u1");
    expect(first && second && first !== second).toBe(true);
    expect(requests[0].requestIds).toContain(first);
    await tokens.ensureReservation("u1");
    expect(requests).toHaveLength(1);
  });

  it("keeps tokens only in the native store, and makes none without one", async () => {
    const withStore = setup();
    await withStore.tokens.ensureReservation("u1");
    expect(withStore.store.raw()).toContain("ykbg_1");
    const without = setup({ store: false });
    await without.tokens.ensureReservation("u1");
    expect(without.fetchImpl).not.toHaveBeenCalled();
    expect(without.tokens.popReservedId("u1")).toBeNull();
    expect(await without.tokens.tokenFor("u1", "req-zzzzzzzz", "story")).toBeNull();
  });

  it("reloads the reservation from the native store after a restart", async () => {
    const first = setup();
    await first.tokens.ensureReservation("u1");
    const id = first.tokens.popReservedId("u1") as string;
    await new Promise((r) => setTimeout(r, 0));
    const second = createBackgroundTokens({ ...first.deps });
    await second.init();
    first.net.online = false;
    expect((await second.tokenFor("u1", id, "post"))?.token).toBe("ykbg_1");
  });

  it("hands out nothing for another user or when signed out", async () => {
    const { tokens } = setup();
    await tokens.ensureReservation("u1");
    expect(tokens.popReservedId("u2")).toBeNull();
    expect(tokens.popReservedId(null)).toBeNull();
  });

  it("finds the token that covers a reserved key without a request, even offline", async () => {
    const { tokens, net, requests } = setup();
    await tokens.ensureReservation("u1");
    const id = tokens.popReservedId("u1") as string;
    net.online = false;
    expect((await tokens.tokenFor("u1", id, "post"))?.token).toBe("ykbg_1");
    expect(requests).toHaveLength(1);
  });

  it("mints a per-item token for ONE key and ONE kind (not reserved), and returns null offline or when refused", async () => {
    const online = setup();
    expect((await online.tokens.tokenFor("u1", "req-zzzzzzzz", "story"))?.token).toBe("ykbg_1");
    expect(online.requests[0]).toEqual({ requestIds: ["req-zzzzzzzz"], kinds: ["story"], reserved: false });
    const offline = setup({ online: false });
    expect(await offline.tokens.tokenFor("u1", "req-zzzzzzzz", "story")).toBeNull();
    expect(offline.fetchImpl).not.toHaveBeenCalled();
    expect(await setup({ mint: "fail" }).tokens.tokenFor("u1", "req-zzzzzzzz", "story")).toBeNull();
  });

  it("prefers a fresh per-item token when the reserved one is running low (online)", async () => {
    const { tokens, clock, requests } = setup();
    await tokens.ensureReservation("u1");
    const id = tokens.popReservedId("u1") as string;
    clock.now += RESERVED_LIFE - TOKEN_PREFER_FRESH_MS + 1000;
    const got = await tokens.tokenFor("u1", id, "post");
    expect(got?.token).toBe("ykbg_2");
    expect(requests[1].requestIds).toEqual([id]);
  });

  it("never hands a user another user's token, and drops tokens that are about to expire", async () => {
    const { tokens, clock, net } = setup();
    await tokens.ensureReservation("u1");
    const id = tokens.popReservedId("u1") as string;
    net.online = false;
    expect(await tokens.tokenFor("u2", id, "post")).toBeNull();
    clock.now += RESERVED_LIFE - TOKEN_USABLE_MARGIN_MS + 1000;
    expect(await tokens.tokenFor("u1", id, "post")).toBeNull();
    expect(tokens.popReservedId("u1")).toBeNull();
  });

  it("is single-flight: concurrent top-ups mint once", async () => {
    const { tokens, requests } = setup();
    await Promise.all([tokens.ensureReservation("u1"), tokens.ensureReservation("u1"), tokens.ensureReservation("u1")]);
    expect(requests).toHaveLength(1);
  });

  it("waits a minimum interval and backs off after a device check or limiter refusal", async () => {
    const refused = setup({ mint: "fail" });
    await refused.tokens.ensureReservation("u1");
    await refused.tokens.ensureReservation("u1");
    expect(refused.requests).toHaveLength(1);
    refused.clock.now += MIN_RESERVE_INTERVAL_MS + 1;
    await refused.tokens.ensureReservation("u1");
    expect(refused.requests).toHaveLength(1);
    refused.clock.now += BACKOFF_DEVICE_CHECK_MS;
    await refused.tokens.ensureReservation("u1");
    expect(refused.requests).toHaveLength(2);
    const limited = setup({ mint: "limited" });
    await limited.tokens.ensureReservation("u1");
    limited.clock.now += MIN_RESERVE_INTERVAL_MS + 1;
    await limited.tokens.ensureReservation("u1");
    expect(limited.requests).toHaveLength(1);
  });

  it("tops the reservation up when it runs low, and clear() forgets everything", async () => {
    const { tokens, requests, store, clock } = setup();
    await tokens.ensureReservation("u1");
    for (let i = 0; i < TOKEN_POOL_SIZE - 2; i++) tokens.popReservedId("u1");
    clock.now += MIN_RESERVE_INTERVAL_MS + 1;
    await tokens.ensureReservation("u1");
    expect(requests).toHaveLength(2);
    tokens.clear();
    await new Promise((r) => setTimeout(r, 0));
    expect(store.raw()).toBeNull();
    expect(tokens.popReservedId("u1")).toBeNull();
  });

  it("clear(userId) forgets only that user's tokens (a late clear never wipes the next member's)", async () => {
    const a = setup();
    await a.tokens.ensureReservation("u1");
    a.clock.now += MIN_RESERVE_INTERVAL_MS + 1;
    // a second member's generation, minted just before the previous member's late clear
    await a.tokens.tokenFor("u2", "req-uuuuuuuu", "post");
    a.tokens.clear("u1");
    expect(a.tokens.popReservedId("u1")).toBeNull();
    a.net.online = false;
    expect((await a.tokens.tokenFor("u2", "req-uuuuuuuu", "post"))?.token).toBe("ykbg_2");
  });

  it("never prunes a generation a queued item still needs", async () => {
    const t = setup();
    await t.tokens.init();
    t.tokens.setPinnedIds(["req-pin00001"]);
    await t.tokens.tokenFor("u1", "req-pin00001", "post");
    for (let i = 0; i < 20; i++) {
      t.clock.now += 1;
      await t.tokens.tokenFor("u1", `req-spent${String(i).padStart(3, "0")}`, "post");
    }
    t.net.online = false;
    expect(await t.tokens.tokenFor("u1", "req-pin00001", "post")).not.toBeNull();
  });

  it("does nothing offline and survives a failing native store", async () => {
    const offline = setup({ online: false });
    await offline.tokens.ensureReservation("u1");
    expect(offline.fetchImpl).not.toHaveBeenCalled();
    const broken = createBackgroundTokens({
      fetchImpl: (async () => new Response(JSON.stringify({ error: null, token: "t", expiresAt: 9e15 }))) as unknown as typeof fetch,
      store: {
        get: async () => {
          throw new Error("blocked");
        },
        set: async () => {
          throw new Error("blocked");
        },
        clear: async () => {
          throw new Error("blocked");
        },
      },
      now: () => 1,
      isOnline: () => true,
    });
    await expect(broken.ensureReservation("u1")).resolves.toBeUndefined();
    expect(() => broken.clear()).not.toThrow();
  });
});
