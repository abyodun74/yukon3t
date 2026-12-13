import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// The bearer path end to end, without a database: the route guard (authorizeUploadRoute / handleCreateRoute), then the
// shared session guard (requireVerifiedUser) with a mocked user row. The rules under test are listed at the top of
// background-bearer.ts.
const SECRET = "test-secret-for-background-bearer-0123456789-abcdef";

vi.mock("@/lib/auth-cookie", () => ({ sessionSecret: () => SECRET }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
let row: Record<string, unknown> | null = null;
vi.mock("@/lib/prisma", () => ({ prisma: { user: { findUnique: async () => row } } }));
let revokedAt: number | null = null;
vi.mock("@upstash/redis", () => ({
  Redis: class {
    async get() {
      return revokedAt;
    }
    async set(_key: string, value: number) {
      revokedAt = value;
    }
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => ({ get: () => "cookie-device" }),
}));

vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.invalid");
vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "x");

import { handleCreateRoute } from "@/lib/create-route-handler";
import { requireVerifiedUser } from "@/lib/auth-guards";
import { getBackgroundBearer, revokeBackgroundTokens } from "@/lib/background-bearer";
import { BG_TOKEN_PREFIX, mintBackgroundToken, type BgCreateKind } from "@/lib/background-upload-token";
import { getDeviceId } from "@/lib/device-id";

const ACTIVE = { id: "u1", status: "ACTIVE", isGuestPreview: false, sessionInvalidatedAt: null, emailVerified: new Date(), phoneVerifiedAt: null };
const ID = "req-aaaaaaaa";

async function token(kinds: BgCreateKind[] = ["story"], ids = [ID], userId = "u1") {
  return mintBackgroundToken({ userId, requestIds: ids, kinds, deviceId: "dev-1" }, SECRET);
}

function post(url: string, headers: Record<string, string>, fields: Record<string, string> = { clientRequestId: ID }) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return new NextRequest(`https://yukon3t.com${url}`, { method: "POST", body: fd, headers: { host: "yukon3t.com", ...headers } });
}

const run = vi.fn();
beforeEach(() => {
  row = { ...ACTIVE };
  revokedAt = null;
  run.mockReset();
  run.mockImplementation(async () => ({ error: null, bearer: getBackgroundBearer()?.userId ?? null }));
});
afterEach(() => vi.useRealTimers());

describe("bearer on a create route", () => {
  it("accepts a good token with NO same-origin header, runs the action as the user of the token, on the device of the token", async () => {
    const t = await token();
    let device: string | null = null;
    run.mockImplementation(async () => {
      const user = await requireVerifiedUser();
      device = await getDeviceId();
      return { error: null, id: user.id };
    });
    const res = await handleCreateRoute(post("/api/stories", { authorization: `Bearer ${t}` }), "api/stories", run);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ error: null, id: "u1" });
    expect(device).toBe("dev-1");
  });

  it("still needs the same-origin guard for a cookie request (no bearer)", async () => {
    const res = await handleCreateRoute(post("/api/stories", {}), "api/stories", run);
    expect(res.status).toBe(403);
    expect(run).not.toHaveBeenCalled();
  });

  it("refuses an expired token (401) and never falls back to the cookie path", async () => {
    const t = await token();
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 37 * 3600 * 1000);
    const headers = { authorization: `Bearer ${t}`, origin: "https://yukon3t.com", "x-yk-upload": "1" };
    const res = await handleCreateRoute(post("/api/stories", headers), "api/stories", run);
    expect(res.status).toBe(401);
    expect(run).not.toHaveBeenCalled();
  });

  it("refuses a tampered or foreign token (401)", async () => {
    const t = await token();
    for (const bad of [t.slice(0, -3) + "zzz", "ykbg_garbage", "abc", BG_TOKEN_PREFIX]) {
      const res = await handleCreateRoute(post("/api/stories", { authorization: `Bearer ${bad}` }), "api/stories", run);
      expect(res.status).toBe(401);
    }
    expect(run).not.toHaveBeenCalled();
  });

  it("refuses a token whose kinds do not cover the route (403)", async () => {
    const t = await token(["story"]);
    expect((await handleCreateRoute(post("/api/muse", { authorization: `Bearer ${t}` }), "api/muse", run)).status).toBe(403);
    expect((await handleCreateRoute(post("/api/collab", { authorization: `Bearer ${t}` }), "api/collab", run)).status).toBe(403);
    expect(run).not.toHaveBeenCalled();
  });

  it("refuses a route that has no bearer scope at all (native-video, anything else)", async () => {
    const t = await token(["story", "muse", "post", "collab"]);
    const res = await handleCreateRoute(post("/api/uploads/native-video", { authorization: `Bearer ${t}` }), "uploads/native-video", run);
    expect(res.status).toBe(403);
    expect(run).not.toHaveBeenCalled();
  });

  it("refuses a create body whose clientRequestId is not one of the token ids (403)", async () => {
    const t = await token();
    const res = await handleCreateRoute(post("/api/stories", { authorization: `Bearer ${t}` }, { clientRequestId: "req-zzzzzzzz" }), "api/stories", run);
    expect(res.status).toBe(403);
    const none = await handleCreateRoute(post("/api/stories", { authorization: `Bearer ${t}` }, {}), "api/stories", run);
    expect(none.status).toBe(403);
    expect(run).not.toHaveBeenCalled();
  });

  it("allows a replay inside its validity (the same request twice)", async () => {
    const t = await token();
    for (let i = 0; i < 2; i++) {
      expect((await handleCreateRoute(post("/api/stories", { authorization: `Bearer ${t}` }), "api/stories", run)).status).toBe(200);
    }
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("limits multipart start to the upload kinds of the token", async () => {
    const t = await token(["story"]);
    const good = post("/api/uploads/multipart/start", { authorization: `Bearer ${t}` }, { kind: "story-video", contentType: "video/mp4", size: "40000000" });
    expect((await handleCreateRoute(good, "uploads/multipart/start", run)).status).toBe(200);
    const bad = post("/api/uploads/multipart/start", { authorization: `Bearer ${t}` }, { kind: "chat-video", contentType: "video/mp4", size: "40000000" });
    expect((await handleCreateRoute(bad, "uploads/multipart/start", run)).status).toBe(403);
  });
});

describe("the shared session guard for a bearer request", () => {
  async function asBearer(kinds: BgCreateKind[] = ["story"]) {
    const t = await token(kinds);
    run.mockImplementation(async () => {
      await requireVerifiedUser();
      return { error: null };
    });
    return handleCreateRoute(post("/api/stories", { authorization: `Bearer ${t}` }), "api/stories", run);
  }

  it("works for an active user", async () => {
    expect((await asBearer()).status).toBe(200);
  });

  it("refuses a user that no longer exists (401)", async () => {
    row = null;
    expect((await asBearer()).status).toBe(401);
  });

  it("refuses a banned, suspended or deleted user (401)", async () => {
    for (const status of ["BANNED", "SUSPENDED", "DELETED"]) {
      row = { ...ACTIVE, status };
      expect((await asBearer()).status).toBe(401);
    }
  });

  it("refuses a token issued before the last session invalidation of the user (password change / reset)", async () => {
    row = { ...ACTIVE, sessionInvalidatedAt: new Date(Date.now() + 60_000) };
    expect((await asBearer()).status).toBe(401);
    row = { ...ACTIVE, sessionInvalidatedAt: new Date(Date.now() - 3600_000) };
    expect((await asBearer()).status).toBe(200);
  });

  it("refuses a token issued before the user signed out", async () => {
    expect((await asBearer()).status).toBe(200);
    await revokeBackgroundTokens("u1");
    expect(revokedAt).not.toBeNull();
    revokedAt = Date.now() + 5000;
    expect((await asBearer()).status).toBe(401);
  });

  it("keeps the verification gate (an unverified account is refused)", async () => {
    row = { ...ACTIVE, emailVerified: null };
    expect((await asBearer()).status).toBe(401);
  });

  it("never treats a guest preview row as a member", async () => {
    row = { ...ACTIVE, isGuestPreview: true };
    expect((await asBearer()).status).toBe(401);
  });
});
