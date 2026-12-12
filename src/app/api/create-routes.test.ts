import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

class FakeAuthError extends Error {}
const createStory = vi.fn();
const createMuse = vi.fn();
const createCollab = vi.fn();
const startMultipartUpload = vi.fn();
const completeMultipartUpload = vi.fn();
const abortMultipartUpload = vi.fn();
const startNativeVideoUpload = vi.fn();
vi.mock("@/app/actions/stories", () => ({ createStory: (fd: FormData) => createStory(fd) }));
vi.mock("@/app/actions/muse", () => ({ createMuse: (fd: FormData) => createMuse(fd) }));
vi.mock("@/lib/collab-create-server", () => ({ createCollab: (fd: FormData) => createCollab(fd) }));
vi.mock("@/app/actions/media", () => ({
  startMultipartUpload: (fd: FormData) => startMultipartUpload(fd),
  completeMultipartUpload: (fd: FormData) => completeMultipartUpload(fd),
  abortMultipartUpload: (fd: FormData) => abortMultipartUpload(fd),
  startNativeVideoUpload: (fd: FormData) => startNativeVideoUpload(fd),
}));
vi.mock("@/lib/auth-guards", () => ({ AuthError: FakeAuthError }));

const routes = {
  stories: { post: (await import("@/app/api/stories/route")).POST, url: "/api/stories", fn: createStory },
  muse: { post: (await import("@/app/api/muse/route")).POST, url: "/api/muse", fn: createMuse },
  collab: { post: (await import("@/app/api/collab/route")).POST, url: "/api/collab", fn: createCollab },
  start: { post: (await import("@/app/api/uploads/multipart/start/route")).POST, url: "/api/uploads/multipart/start", fn: startMultipartUpload },
  complete: { post: (await import("@/app/api/uploads/multipart/complete/route")).POST, url: "/api/uploads/multipart/complete", fn: completeMultipartUpload },
  abort: { post: (await import("@/app/api/uploads/multipart/abort/route")).POST, url: "/api/uploads/multipart/abort", fn: abortMultipartUpload },
  native: { post: (await import("@/app/api/uploads/native-video/route")).POST, url: "/api/uploads/native-video", fn: startNativeVideoUpload },
};

const SAME_ORIGIN = { origin: "https://yukon3t.com", host: "yukon3t.com", "x-yk-upload": "1" };

function request(url: string, headers: Record<string, string>) {
  const fd = new FormData();
  fd.set("clientRequestId", "req-12345678");
  return new NextRequest(`https://yukon3t.com${url}`, { method: "POST", body: fd, headers });
}

beforeEach(() => {
  for (const r of Object.values(routes)) r.fn.mockReset();
});

describe.each(Object.entries(routes))("POST %s route", (_name, route) => {
  it("passes the FormData to the action and returns its answer, no-store", async () => {
    route.fn.mockResolvedValue({ error: null, id: "x" });
    const res = await route.post(request(route.url, SAME_ORIGIN));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ error: null, id: "x" });
    expect((route.fn.mock.calls[0][0] as FormData).get("clientRequestId")).toBe("req-12345678");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("refuses a cross-site or header-less request before the action runs", async () => {
    expect((await route.post(request(route.url, { ...SAME_ORIGIN, origin: "https://evil.example" }))).status).toBe(403);
    expect((await route.post(request(route.url, { origin: "https://yukon3t.com", host: "yukon3t.com" }))).status).toBe(403);
    expect(route.fn).not.toHaveBeenCalled();
  });

  it("maps AuthError to 401 and any other throw to 500 server_error", async () => {
    route.fn.mockRejectedValueOnce(new FakeAuthError("Sign in required."));
    expect((await route.post(request(route.url, SAME_ORIGIN))).status).toBe(401);
    vi.spyOn(console, "error").mockImplementation(() => {});
    route.fn.mockRejectedValueOnce(new Error("db down"));
    const res = await route.post(request(route.url, SAME_ORIGIN));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "server_error" });
  });

  it("answers rate_limited as 429 with Retry-After so the client waits quietly", async () => {
    route.fn.mockResolvedValue({ error: "rate_limited", retryAfterMs: 4200 });
    const res = await route.post(request(route.url, SAME_ORIGIN));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("5");
    expect(await res.json()).toMatchObject({ error: "rate_limited", retryAfterMs: 4200 });
  });
});
