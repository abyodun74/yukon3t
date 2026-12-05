import { describe, expect, it, vi } from "vitest";
import { CHAT_MEDIA_REMINT_BEFORE_MS } from "./chat-media-links";
import { createChatMediaLinkResolver, linkStillUsable, remintDelayMs } from "./chat-media-player";

const ID1 = "cmsg1000000000000000000001";
const ID2 = "cmsg2000000000000000000001";

function fakeFetch(answer: (items: { id: string; variant: string }[]) => unknown) {
  return vi.fn(async (_url: string, init?: RequestInit) => {
    const { items } = JSON.parse(String(init?.body));
    return { json: async () => answer(items) } as Response;
  });
}

describe("chat media link resolver (client)", () => {
  it("batches every request of one tick into one same-origin POST with the guard header", async () => {
    let flush: () => void = () => {};
    const fetch = fakeFetch((items) => ({
      ok: true,
      links: items.map((i) => ({ ...i, url: `https://r2/${i.id}`, expiresAt: null })),
    }));
    const r = createChatMediaLinkResolver({ fetch: fetch as never, schedule: (run) => (flush = run) });
    const p1 = r.resolve(ID1, "m");
    const p2 = r.resolve(ID2, "m");
    const p1again = r.resolve(ID1, "m");
    flush();
    expect(await p1).toEqual({ url: `https://r2/${ID1}`, expiresAt: null });
    expect(await p2).toEqual({ url: `https://r2/${ID2}`, expiresAt: null });
    expect(await p1again).toEqual(await p1);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("/api/chat-media/resolve");
    expect(init?.credentials).toBe("same-origin");
    expect((init?.headers as Record<string, string>)["x-yk-chat-media"]).toBe("1");
    expect(JSON.parse(String(init?.body)).items).toHaveLength(2);
  });

  it("splits more than 50 into several calls", async () => {
    let flush: () => void = () => {};
    const fetch = fakeFetch((items) => ({ ok: true, links: items.map((i) => ({ ...i, url: "u", expiresAt: null })) }));
    const r = createChatMediaLinkResolver({ fetch: fetch as never, schedule: (run) => (flush = run) });
    const all = Array.from({ length: 120 }, (_, i) => r.resolve(`cmsg${String(i).padStart(22, "0")}`, "m"));
    flush();
    await Promise.all(all);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("caches a link until the re-mint margin, then asks again; force always asks", async () => {
    let now = 1_000_000;
    const fetch = fakeFetch((items) => ({ ok: true, links: items.map((i) => ({ ...i, url: `u${now}`, expiresAt: now + 2 * 3600_000 })) }));
    const r = createChatMediaLinkResolver({ fetch: fetch as never, now: () => now, schedule: (run) => run() });
    await r.resolve(ID1, "m");
    await r.resolve(ID1, "m");
    expect(fetch).toHaveBeenCalledTimes(1);
    now += 2 * 3600_000 - CHAT_MEDIA_REMINT_BEFORE_MS + 1;
    await r.resolve(ID1, "m");
    expect(fetch).toHaveBeenCalledTimes(2);
    await r.resolve(ID1, "m", { force: true });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("a failed call (network, refusal) gives no link and is not cached", async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ json: async () => ({ ok: false, error: "rate_limited" }) })
      .mockResolvedValueOnce({ json: async () => ({ ok: true, links: [{ id: ID1, variant: "m", url: "ok", expiresAt: null }] }) });
    const r = createChatMediaLinkResolver({ fetch: fetch as never, schedule: (run) => run() });
    expect(await r.resolve(ID1, "m")).toEqual({ url: null, expiresAt: null });
    expect(await r.resolve(ID1, "m")).toEqual({ url: null, expiresAt: null });
    expect(await r.resolve(ID1, "m")).toEqual({ url: "ok", expiresAt: null });
  });

  it("re-mint timing", () => {
    expect(linkStillUsable({ url: "x", expiresAt: null }, 0)).toBe(true);
    expect(linkStillUsable({ url: null, expiresAt: null }, 0)).toBe(false);
    expect(linkStillUsable({ url: "x", expiresAt: CHAT_MEDIA_REMINT_BEFORE_MS }, 0)).toBe(false);
    expect(remintDelayMs({ url: "x", expiresAt: null }, 0)).toBeNull();
    expect(remintDelayMs({ url: "x", expiresAt: 3_600_000 }, 0)).toBe(3_600_000 - CHAT_MEDIA_REMINT_BEFORE_MS);
    expect(remintDelayMs({ url: "x", expiresAt: 1000 }, 0)).toBe(0);
  });
});
