import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// What an upload says when it fails: each cause has its own code (the old client said "network" for nearly all of them,
// which the composers word as "Couldn't reach the server").

vi.mock("@/app/actions/media", () => ({
  discardUploads: vi.fn(async () => ({ error: null })),
  requestPrivateAvatarUpload: vi.fn(),
}));
vi.mock("@/app/actions/view-once", () => ({ requestViewOnceUpload: vi.fn() }));

import { uploadFileDirect } from "@/lib/upload-client";

const presignOk = () =>
  new Response(
    JSON.stringify({
      error: null,
      items: [{ error: null, uploadUrl: "https://r2.example/put", publicUrl: "https://media.example/k.webm", key: "message-audio/u/k.webm", headers: {} }],
    }),
    { status: 200 },
  );

function audio() {
  return new File([new Uint8Array(2048)], "a.webm", { type: "audio/webm" });
}

async function run(handler: (url: string) => Response | Promise<Response>, online = true) {
  vi.stubGlobal("navigator", { onLine: online });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => handler(String(url))),
  );
  const promise = uploadFileDirect(audio(), "message-audio");
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  return promise;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("upload failure codes", () => {
  it("storage answering 403 is storage_rejected, not network", async () => {
    const result = await run((url) => (url.includes("/api/uploads/presign") ? presignOk() : new Response("denied", { status: 403 })));
    expect(result).toMatchObject({ ok: false, error: "storage_rejected" });
  });

  it("storage answering 503 on every try is storage_unavailable", async () => {
    const result = await run((url) => (url.includes("/api/uploads/presign") ? presignOk() : new Response("down", { status: 503 })));
    expect(result).toMatchObject({ ok: false, error: "storage_unavailable" });
  });

  it("a rejected PUT while the browser is online is network; offline is offline", async () => {
    const reject = (url: string) => {
      if (url.includes("/api/uploads/presign")) return presignOk();
      throw new TypeError("Failed to fetch");
    };
    expect(await run(reject, true)).toMatchObject({ ok: false, error: "network" });
    expect(await run(reject, false)).toMatchObject({ ok: false, error: "offline" });
  });

  it("a presign route that keeps answering 500 is presign_failed", async () => {
    const result = await run(() => new Response("{}", { status: 500 }));
    expect(result).toMatchObject({ ok: false, error: "presign_failed" });
  });

  it("a presign route that is not on this server (404) is stale_deployment", async () => {
    const result = await run(() => new Response("", { status: 404 }));
    expect(result).toMatchObject({ ok: false, error: "stale_deployment" });
  });

  it("signed out at presign is unauthorized", async () => {
    const result = await run(() => new Response("{}", { status: 401 }));
    expect(result).toMatchObject({ ok: false, error: "unauthorized" });
  });
});

describe("403 and aborting a limiter wait", () => {
  it("a 403 from the presign route (same-origin guard) is forbidden, not unauthorized", async () => {
    const result = await run(() => new Response("{}", { status: 403 }));
    expect(result).toMatchObject({ ok: false, error: "forbidden" });
  });

  it("abortableSleep ends at once on abort and clears its timer", async () => {
    const { abortableSleep } = await import("@/lib/upload-client");
    const controller = new AbortController();
    const waiting = abortableSleep(60_000, controller.signal);
    controller.abort();
    expect(await waiting).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("an already-aborted signal does not wait at all", async () => {
    const { abortableSleep } = await import("@/lib/upload-client");
    const controller = new AbortController();
    controller.abort();
    expect(await abortableSleep(60_000, controller.signal)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a waited-out sleep resolves true", async () => {
    const { abortableSleep } = await import("@/lib/upload-client");
    const p = abortableSleep(1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await p).toBe(true);
  });
});
