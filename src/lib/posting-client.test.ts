import { describe, expect, it, vi } from "vitest";
import { formSender, runPosting, submitCreateStory, type PostingStatus } from "@/lib/posting-client";
import type { PostingTransport } from "@/lib/posting-outcome";

const ok: PostingTransport = { kind: "response", status: 200, json: { error: null, storyId: "s1" } };

function harness(script: PostingTransport[], extra: Partial<Parameters<typeof runPosting>[0]> = {}) {
  const sleeps: number[] = [];
  const statuses: (PostingStatus | null)[] = [];
  let i = 0;
  let clock = 0;
  const options = {
    send: async () => script[Math.min(i++, script.length - 1)],
    sleep: async (ms: number) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
    random: () => 0.5,
    waitUntilReady: async () => {},
    onStatus: (s: PostingStatus | null) => statuses.push(s),
    ...extra,
  };
  return { run: () => runPosting(options), sleeps, statuses, sends: () => i };
}

describe("runPosting", () => {
  it("succeeds first try without sleeping", async () => {
    const h = harness([ok]);
    expect(await h.run()).toMatchObject({ ok: true, attempts: 1 });
    expect(h.sleeps).toEqual([]);
  });

  it("silently retries network failures, then succeeds, with growing backoff", async () => {
    const h = harness([{ kind: "network" }, { kind: "timeout" }, { kind: "response", status: 503, json: null }, ok]);
    const result = await h.run();
    expect(result).toMatchObject({ ok: true, attempts: 4 });
    expect(h.sleeps).toHaveLength(3);
    expect(h.sleeps[1]).toBeGreaterThan(h.sleeps[0]);
    expect(h.statuses).toContain("retrying");
    expect(h.statuses[h.statuses.length - 1]).toBeNull();
  });

  it("only says network after every retry ran out on a true rejection", async () => {
    const h = harness([{ kind: "network" }], { maxTries: 3 });
    expect(await h.run()).toMatchObject({ ok: false, code: "network", attempts: 3 });
  });

  it("a 5xx that never recovers is server_error, not network", async () => {
    const h = harness([{ kind: "response", status: 500, json: { error: "server_error" } }], { maxTries: 2 });
    expect(await h.run()).toMatchObject({ ok: false, code: "server_error" });
  });

  it("a refusal is returned at once, never retried", async () => {
    const h = harness([{ kind: "response", status: 200, json: { error: "too_large" } }]);
    expect(await h.run()).toMatchObject({ ok: false, code: "too_large", attempts: 1 });
    expect(h.sends()).toBe(1);
  });

  it("stale deployment and signed out are never retried", async () => {
    expect(await harness([{ kind: "response", status: 404, json: null }]).run()).toMatchObject({ ok: false, code: "stale_deployment", attempts: 1 });
    expect(await harness([{ kind: "response", status: 401, json: null }]).run()).toMatchObject({ ok: false, code: "unauthorized", attempts: 1 });
  });

  it("waits quietly for a limiter and sends the same request again", async () => {
    const h = harness([{ kind: "response", status: 429, json: { error: "rate_limited", retryAfterMs: 4000 } }, ok]);
    expect(await h.run()).toMatchObject({ ok: true, attempts: 2 });
    expect(h.sleeps).toEqual([4000]);
    expect(h.statuses).toContain("waiting");
  });

  it("gives up with rate_limited after the wait budget", async () => {
    const h = harness([{ kind: "response", status: 429, json: { error: "rate_limited", retryAfterMs: 3000 } }], { maxRateWaits: 2 });
    expect(await h.run()).toMatchObject({ ok: false, code: "rate_limited" });
  });

  it("stops scheduling retries past the deadline", async () => {
    const h = harness([{ kind: "network" }], { deadlineMs: 1500, maxTries: 10 });
    const result = await h.run();
    expect(result).toMatchObject({ ok: false, code: "network" });
    expect(result.attempts).toBeLessThan(10);
  });

  it("an aborted signal returns aborted without sending", async () => {
    const controller = new AbortController();
    controller.abort();
    const h = harness([ok], { signal: controller.signal });
    expect(await h.run()).toMatchObject({ ok: false, code: "aborted" });
    expect(h.sends()).toBe(0);
  });
});

describe("formSender", () => {
  it("sends the guard header and parses the JSON answer", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: null }), { status: 200 }));
    const t = await formSender("/api/stories", new FormData(), { fetchImpl: fetchImpl as unknown as typeof fetch })(new AbortController().signal);
    expect(t).toMatchObject({ kind: "response", status: 200, json: { error: null } });
    const init = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)["x-yk-upload"]).toBe("1");
  });

  it("reads Retry-After", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 429, headers: { "Retry-After": "7" } }));
    const t = await formSender("/x", new FormData(), { fetchImpl: fetchImpl as unknown as typeof fetch })(new AbortController().signal);
    expect(t).toMatchObject({ retryAfterMs: 7000 });
  });

  it("a rejected fetch is network; our own timer is timeout; the caller's abort is aborted", async () => {
    const reject = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await formSender("/x", new FormData(), { fetchImpl: reject as unknown as typeof fetch })(new AbortController().signal)).toEqual({ kind: "network" });

    const hang = vi.fn((_u: string, init: RequestInit) => new Promise<Response>((_r, rej) => init.signal!.addEventListener("abort", () => rej(new Error("abort")))));
    expect(await formSender("/x", new FormData(), { tryTimeoutMs: 10, fetchImpl: hang as unknown as typeof fetch })(new AbortController().signal)).toEqual({ kind: "timeout" });

    const outer = new AbortController();
    const p = formSender("/x", new FormData(), { tryTimeoutMs: 5000, fetchImpl: hang as unknown as typeof fetch })(outer.signal);
    outer.abort();
    expect(await p).toEqual({ kind: "aborted" });
  });

  it("a non-JSON body is a response with null json (classified as a retry)", async () => {
    const fetchImpl = vi.fn(async () => new Response("<html>", { status: 200 }));
    const t = await formSender("/x", new FormData(), { fetchImpl: fetchImpl as unknown as typeof fetch })(new AbortController().signal);
    expect(t).toMatchObject({ kind: "response", json: null });
  });
});

describe("submitCreateStory", () => {
  it("posts to /api/stories and resolves ok", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: null, storyId: "s1" }), { status: 200 }));
    const fd = new FormData();
    fd.set("clientRequestId", "req-12345678");
    const r = await submitCreateStory(fd, { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(r).toMatchObject({ ok: true });
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toBe("/api/stories");
  });

  it("repeats with the same FormData (same key) after a dropped connection", async () => {
    let n = 0;
    const bodies: unknown[] = [];
    const fetchImpl = vi.fn(async (_u: string, init: RequestInit) => {
      bodies.push((init.body as FormData).get("clientRequestId"));
      if (n++ === 0) throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify({ error: null }), { status: 200 });
    });
    const fd = new FormData();
    fd.set("clientRequestId", "req-abcdefgh");
    const r = await submitCreateStory(fd, { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: async () => {}, waitUntilReady: async () => {} });
    expect(r).toMatchObject({ ok: true, attempts: 2 });
    expect(bodies).toEqual(["req-abcdefgh", "req-abcdefgh"]);
  });
});
