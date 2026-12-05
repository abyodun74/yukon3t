import { beforeEach, describe, expect, it, vi } from "vitest";

// POST /api/chat-media-download: same-origin + custom header, signed-in verified member, a message id only (never a
// URL), and the server half's answer mapped to a status.

class FakeAuthError extends Error {}
let signedIn = true;
const prepare = vi.fn();

vi.mock("@/lib/auth-guards", () => ({
  AuthError: FakeAuthError,
  requireVerifiedUser: async () => {
    if (!signedIn) throw new FakeAuthError("no");
    return { id: "cme00000000001" };
  },
}));
vi.mock("@/lib/chat-media-download-server", () => ({ prepareChatMediaDownload: (...args: unknown[]) => prepare(...args) }));

const { POST } = await import("./route");

function request(body: unknown, headers: Record<string, string> = { "x-yk-download": "1", host: "yukon3t.com", origin: "https://yukon3t.com" }) {
  return new Request("https://yukon3t.com/api/chat-media-download", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }) as unknown as Parameters<typeof POST>[0];
}

beforeEach(() => {
  signedIn = true;
  prepare.mockReset();
  prepare.mockResolvedValue({ ok: true, url: "https://r2/x", fileName: "yukon3t-photo-x.jpg", kind: "photo" });
});

describe("POST /api/chat-media-download", () => {
  it("answers a member's photo with the link and no-store", async () => {
    const res = await POST(request({ messageId: "cmessage000001" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(await res.json()).toMatchObject({ ok: true, kind: "photo" });
    expect(prepare).toHaveBeenCalledWith("cme00000000001", "cmessage000001");
  });

  it("refuses a cross-site request or one without the custom header, before anything else", async () => {
    expect((await POST(request({ messageId: "cmessage000001" }, { host: "yukon3t.com" }))).status).toBe(403);
    expect(
      (await POST(request({ messageId: "cmessage000001" }, { "x-yk-download": "1", host: "yukon3t.com", origin: "https://evil.example" }))).status,
    ).toBe(403);
    expect(prepare).not.toHaveBeenCalled();
  });

  it("refuses a signed-out visitor", async () => {
    signedIn = false;
    expect((await POST(request({ messageId: "cmessage000001" }))).status).toBe(401);
    expect(prepare).not.toHaveBeenCalled();
  });

  it("takes only a message id: no URL, no junk", async () => {
    for (const body of [{ url: "https://evil.example/a.jpg" }, { messageId: "../x" }, { messageId: "https://evil.example" }, "not json"]) {
      expect((await POST(request(body))).status, JSON.stringify(body)).toBe(400);
    }
    expect(prepare).not.toHaveBeenCalled();
  });

  it("maps refusals to statuses, view-once included", async () => {
    for (const [error, status] of [
      ["view_once", 403],
      ["not_saveable", 403],
      ["hidden_locked", 403],
      ["unavailable", 404],
      ["rate_limited", 429],
      ["not_configured", 503],
    ] as const) {
      prepare.mockResolvedValueOnce({ ok: false, error });
      const res = await POST(request({ messageId: "cmessage000001" }));
      expect(res.status, error).toBe(status);
      const json = await res.json();
      expect(json).toEqual({ ok: false, error });
    }
  });

  it("fails closed on an error", async () => {
    prepare.mockRejectedValueOnce(new Error("db down"));
    const res = await POST(request({ messageId: "cmessage000001" }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ ok: false, error: "server_error" });
  });
});
