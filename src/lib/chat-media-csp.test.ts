import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The ONE CSP change private chat media needs (CLAUDE.md "Private chat media", design R8): media-src also lists the R2
// API host, because a <video>/<audio> plays a presigned, path-style R2 GET from it. img-src and connect-src are
// unchanged, nothing else was added (no 'wasm-unsafe-eval', no new third party). And /api/chat-media/ skips the page
// rate limit (its own limiters apply).

vi.setConfig({ testTimeout: 30_000 });
const pageLimit = vi.fn(async () => true);
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: (...args: unknown[]) => pageLimit(...(args as [])) }));

const ENV = { R2_ACCOUNT_ID: "acct123", R2_PUBLIC_URL: "https://pub-123.r2.dev" };
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  vi.resetModules();
  pageLimit.mockClear();
  for (const [k, v] of Object.entries(ENV)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
});
afterEach(() => {
  for (const k of Object.keys(ENV)) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

async function csp(url = "https://yukon3t.com/messages/x") {
  const { proxy } = await import("@/proxy");
  const res = await proxy(new NextRequest(url, { headers: { "x-forwarded-for": "203.0.113.9" } }));
  const header = res.headers.get("Content-Security-Policy") ?? "";
  return Object.fromEntries(
    header.split("; ").map((d) => {
      const [name, ...rest] = d.split(" ");
      return [name, rest.join(" ")];
    }),
  ) as Record<string, string>;
}

describe("CSP for private chat media", () => {
  it("media-src adds exactly the R2 API host", async () => {
    const p = await csp();
    expect(p["media-src"]).toBe("'self' blob: https://pub-123.r2.dev https://acct123.r2.cloudflarestorage.com");
  });

  it("img-src and connect-src are unchanged", async () => {
    const p = await csp();
    expect(p["img-src"]).toBe("'self' data: blob: https: https://pub-123.r2.dev");
    expect(p["connect-src"]).toMatch(
      /^'self' https:\/\/\*\.daily\.co https:\/\/\*\.dailywebrtc\.com https:\/\/\*\.dailywebrtc\.net wss: https:\/\/acct123\.r2\.cloudflarestorage\.com https:\/\/pub-123\.r2\.dev/,
    );
  });

  it("nothing else opened up", async () => {
    const proxy = readFileSync("src/proxy.ts", "utf8");
    expect(proxy).not.toMatch(/wasm-unsafe-eval/);
    expect(proxy).not.toMatch(/banuba/i);
    const p = await csp();
    expect(p["script-src"]).not.toContain("wasm-unsafe-eval");
    expect(p["worker-src"]).toBe("'self' blob:");
  });

  it("without R2 configured, media-src stays 'self' blob:", async () => {
    delete process.env.R2_ACCOUNT_ID;
    delete process.env.R2_PUBLIC_URL;
    expect((await csp())["media-src"]).toBe("'self' blob:");
  });

  it("/api/chat-media/ skips the page rate limit; other API routes and /api/chat-media-download don't", async () => {
    const { proxy } = await import("@/proxy");
    const req = (p: string) => new NextRequest(`https://yukon3t.com${p}`, { headers: { "x-forwarded-for": "203.0.113.9" } });
    await proxy(req("/api/chat-media/cmsg0000000000000000000001/m"));
    await proxy(req("/api/chat-media/resolve"));
    expect(pageLimit).not.toHaveBeenCalled();
    await proxy(req("/api/chat-media-download"));
    expect(pageLimit).toHaveBeenCalled();
  });
});
